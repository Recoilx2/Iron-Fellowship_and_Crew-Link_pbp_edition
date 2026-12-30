/**
 * Live tests for the GM assistant server function (ticket #129).
 *
 * Seam: the deployed Edge Runtime function through the gateway against a
 * real stack copy, with a fake OpenAI-compatible server standing in for the
 * model. What this catches: the Deno wiring, the gateway rewrite, real
 * row-level security, CORS, abort propagation and the configured-vs-blank
 * endpoint. The fake server runs on the host; the functions container
 * reaches it over `host.docker.internal` and is recreated with the test
 * endpoint exactly once, then restored to its pristine config.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { GmAssistantEnv } from "../../../supabase/functions/gm-assistant/handler";
import {
  OUTLINE_PROPOSAL_BEGIN,
  OUTLINE_PROPOSAL_END,
} from "../../../supabase/functions/gm-assistant/handler";

// Pulls the edge-function handler into the repo type-check (it ships outside
// src, so nothing else covers it); erased at runtime.
const handlerEnvType: GmAssistantEnv | null = null;
void handlerEnvType;

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { updateCampaignWorld } from "api-calls/campaign/updateCampaignWorld";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { ASSISTANT_MESSAGES_TABLE } from "api-calls/assistant/_getRef";
import { createConversation } from "api-calls/assistant/createConversation";
import { saveAssistantSettings } from "api-calls/assistant/assistantSettings";
import { uploadAssistantImage } from "api-calls/assistant/assistantImages";
import { approximateTokensForChars } from "api-calls/assistant/gmAssistantClient";
import { createWorld } from "api-calls/world/createWorld";
import { createLore } from "api-calls/world/lore/createLore";
import { getWorldItemNoteIds } from "api-calls/world/worldNotes";
import { getOrCreateCampaignOutline } from "api-calls/notes/campaignOutline";
import { addNote } from "api-calls/notes/addNote";
import { createPost } from "api-calls/chat/createPost";
import { getOrCreateDirectChannel } from "api-calls/chat/getOrCreateDirectChannel";
import {
  FAKE_CHAT_MODEL,
  FAKE_OTHER_MODEL,
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "api-calls/testing/fakeAssistantUpstream";
import {
  callFunction,
  detectComposeProject,
  readEnvFile,
  recreateFunctionsContainer,
  sseContents,
  waitForFunctionsReady,
  type ComposeTarget,
  type FunctionCallResult,
} from "api-calls/testing/liveFunctions";
import {
  createPerson,
  deletePerson,
  liveStackConfig,
  personToken,
  randomCampaignId,
  waitFor,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import { createHmac } from "node:crypto";

const config = liveStackConfig();
const FAKE_PORT = Number(process.env.LIVE_FAKE_LLM_PORT ?? 4010);
// Distinctive on purpose: every response the function sends is scanned for
// this value to prove the key never leaks.
const TEST_API_KEY = "sk-live-test-gm-assistant-key-001";
const ALLOW_LIST = `${FAKE_CHAT_MODEL},${FAKE_OTHER_MODEL}`;

async function signInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

/** A real (if tiny) PNG to upload for the vision-model case (#414). */
function png(name = "map.png"): File {
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
    type: "image/png",
  });
}

describe.skipIf(!config)("gm assistant server function", () => {
  const cfg = config as LiveStackConfig;
  let functionsBase = "";
  let people: LivePerson[] = [];
  let fake: FakeAssistantUpstream | null = null;
  let target: ComposeTarget | null = null;
  let siteUrl = "";
  let configured = false;
  const seen: FunctionCallResult[] = [];

  async function call(path: string, options: Parameters<typeof callFunction>[2] = {}) {
    const result = await callFunction(functionsBase, path, {
      ...options,
      origin: options.origin ?? siteUrl,
    });
    seen.push(result);
    return result;
  }

  async function ensureConfigured(): Promise<void> {
    if (configured || !fake || !target) return;
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: ALLOW_LIST,
      // One allowed model marked as taking images (#382), so the models
      // route's image-capable mark (#411) is proven through the real
      // Deno wiring, not only in the handler unit tests.
      GM_ASSISTANT_IMAGE_MODELS: FAKE_OTHER_MODEL,
      // The prompt names the campaign's ruleset from the catalogue
      // (ticket #292), and the stack configures the functions server
      // with no site-wide system setting at all (ticket #295).
    });
    await waitForFunctionsReady(functionsBase);
    configured = true;
  }

  beforeAll(async () => {
    functionsBase = `${cfg.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile =
      process.env.LIVE_ENV_FILE ??
      (() => {
        throw new Error("LIVE_ENV_FILE is not set (run through supabase/tests/live.sh)");
      })();
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "live: GM_ASSISTANT_ENDPOINT must be blank in the env file so the not-set-up test runs against a pristine stack",
      );
    }
    siteUrl = process.env.LIVE_SITE_URL || vars.SITE_URL || "";
    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
  }, 60000);

  afterAll(async () => {
    try {
      if (target && configured) {
        recreateFunctionsContainer(target, {});
        await waitForFunctionsReady(functionsBase);
      }
    } finally {
      await fake?.close().catch(() => undefined);
      fake = null;
      await signOut().catch(() => {});
      await Promise.all(
        people.map((person) => deletePerson(cfg, person.userId).catch(() => {})),
      );
      people = [];
    }
  }, 180000);

  async function setUpCampaign(rulesetId?: string): Promise<{
    gm: LivePerson;
    player: LivePerson;
    outsider: LivePerson;
    campaignId: string;
  }> {
    const gm = await createPerson(cfg, "gm");
    const player = await createPerson(cfg, "player");
    const outsider = await createPerson(cfg, "outsider");
    people.push(gm, player, outsider);
    await signInAs(gm);
    const campaignId = await createCampaign({
      uid: gm.userId,
      campaignName: "Assisted quest",
      campaignType: CampaignType.Coop,
      rulesetId,
    });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { gm, player, outsider, campaignId };
  }

  async function readMessagesAs(person: LivePerson, conversationId: string) {
    const { data, error } = await person.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .select("role,content,stopped_partway")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []) as Array<{ role: string; content: string; stopped_partway: boolean }>;
  }

  it("reports not set up with no endpoint", { timeout: 60000 }, async () => {
    const { gm, campaignId } = await setUpCampaign();
    const token = await personToken(gm);
    const models = await call(`/gm-assistant/models?campaignId=${campaignId}`, { token });
    expect(models.status).toBe(503);
    expect(JSON.parse(models.text)).toMatchObject({ code: "NOT_SET_UP" });
  });

  it("streams a reply and saves both messages", { timeout: 180000 }, async () => {
    await ensureConfigured();
    const { gm, campaignId } = await setUpCampaign();
    await signInAs(gm);
    const conversationId = await createConversation({ campaignId, title: "Story planning" });
    await signOut();
    const token = await personToken(gm);

    const chat = await call("/gm-assistant/chat", {
      token,
      body: { conversationId, message: "What happens next?" },
    });
    expect(chat.status).toBe(200);
    expect(chat.headers.get("content-type")).toContain("text/event-stream");
    expect(chat.headers.get("access-control-allow-origin")).toBe(siteUrl);
    expect(sseContents(chat.text)).toEqual(["Hello ", "traveller"]);

    await waitFor(async () => {
      const rows = await readMessagesAs(gm, conversationId);
      return rows.length === 2 ? rows : null;
    });
    expect(await readMessagesAs(gm, conversationId)).toEqual([
      { role: "user", content: "What happens next?", stopped_partway: false },
      { role: "assistant", content: "Hello traveller", stopped_partway: false },
    ]);

    // The fake saw the server-side request: the default model, the caller's
    // JWT nowhere near it, and the system prompt naming the campaign's
    // ruleset (created without a pick, so `classic`, whose catalogue name
    // is Ironsworn) with drafting-only instructions.
    const received = fake?.receivedChats.at(-1);
    expect(received?.authorization).toBe(`Bearer ${TEST_API_KEY}`);
    const body = received?.body as {
      model?: string;
      messages?: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe(FAKE_CHAT_MODEL);
    expect(body.messages?.[0]?.role).toBe("system");
    expect(body.messages?.[0]?.content).toContain("Ironsworn");
    expect(body.messages?.[0]?.content.toLowerCase()).toContain("draft");
    expect(body.messages?.at(-1)).toMatchObject({
      role: "user",
      content: "What happens next?",
    });
  });

  it("a read tool returns only this campaign's rows live (#1238)", { timeout: 180000 }, async () => {
    await ensureConfigured();
    const { gm, campaignId } = await setUpCampaign();

    // Two campaigns the same GM runs, each with a note whose title
    // carries the searched words. The GM owns both, so the access
    // rules alone would let the foreign row through: only the read
    // tool's campaign filter keeps it out of the tool result.
    const ownTitle = "Zephyr Lanterns own note";
    const foreignTitle = "Zephyr Lanterns foreign note";
    await signInAs(gm);
    const foreignCampaignId = await createCampaign({
      uid: gm.userId,
      campaignName: "Another searched quest",
      campaignType: CampaignType.Coop,
    });
    const ownNoteId = await addNote({ campaignId, order: 0 });
    const foreignNoteId = await addNote({
      campaignId: foreignCampaignId,
      order: 0,
    });
    for (const [noteId, title] of [
      [ownNoteId, ownTitle],
      [foreignNoteId, foreignTitle],
    ] as const) {
      const { data: updated, error } = await getSupabaseClient()
        .from("campaign_notes")
        .update({ title })
        .eq("id", noteId)
        .select("id");
      expect(error).toBeNull();
      expect(updated ?? []).toHaveLength(1);
    }
    const conversationId = await createConversation({
      campaignId,
      title: "Search check",
    });
    await signOut();
    const token = await personToken(gm);

    // The fake model calls the search_campaign read tool on its
    // first step, then answers in text on the second. The tool
    // result the server sends back is the second request's tool
    // message, read off what the fake received.
    const chatsBefore = fake?.receivedChats.length ?? 0;
    try {
      if (!fake) throw new Error("fake upstream missing");
      fake.steps = [
        {
          chunks: [],
          toolCalls: [
            {
              id: "call-search",
              name: "search_campaign",
              arguments: { kind: "note", query: "Zephyr Lanterns" },
            },
          ],
        },
        { chunks: ["Here is what I found."], toolCalls: [] },
      ];
      const chat = await call("/gm-assistant/chat", {
        token,
        body: {
          conversationId,
          message: "Search my notes for Zephyr Lanterns",
        },
      });
      expect(chat.status).toBe(200);
      expect(sseContents(chat.text)).toEqual(["Here is what I found."]);
    } finally {
      if (fake) fake.steps = [];
    }

    const toolChats = (fake?.receivedChats ?? []).slice(chatsBefore);
    expect(toolChats).toHaveLength(2);
    const secondBody = toolChats[1]?.body as {
      messages?: Array<{ role?: string; content?: unknown }>;
    };
    const toolResults = (secondBody.messages ?? [])
      .filter((message) => message.role === "tool")
      .map((message) =>
        typeof message.content === "string"
          ? message.content
          : JSON.stringify(message.content)
      )
      .join("\n");
    expect(toolResults).toContain(ownTitle);
    expect(toolResults).not.toContain(foreignTitle);
    expect(toolResults).not.toContain(foreignNoteId);
    expect(toolResults).toContain(ownNoteId);
  });

  it("sends an image message to the GM's chosen vision model, and asks for one when none is set", { timeout: 180000 }, async () => {
    // Live proof of the settings read this adds (#414): the deployed
    // function reads `vision_model` off the GM's own row through PostgREST
    // with the caller's JWT, routes the turn to that model, and refuses with
    // nothing sent upstream once the pick is cleared.
    await ensureConfigured();
    const { gm, campaignId } = await setUpCampaign();
    await signInAs(gm);
    const conversationId = await createConversation({ campaignId, title: "Map talk" });
    const imagePath = await uploadAssistantImage(gm.userId, conversationId, png());
    await saveAssistantSettings({
      campaignId,
      model: null,
      context: {
        includeOutline: false,
        lore: [],
        npcs: [],
        locations: [],
        notes: [],
        channels: [],
      },
      approvalMode: "explicit",
      visionModel: FAKE_OTHER_MODEL,
    });
    await signOut();
    const token = await personToken(gm);

    const chatsBefore = fake?.receivedChats.length ?? 0;
    const chat = await call("/gm-assistant/chat", {
      token,
      body: { conversationId, message: "What is on this map?", imagePaths: [imagePath] },
    });
    expect(chat.status).toBe(200);
    // The fake answers a request carrying an image by saying it can see it.
    expect(sseContents(chat.text)).toEqual(["I can see the image you sent."]);

    const received = fake?.receivedChats.at(-1);
    expect(received?.authorization).toBe(`Bearer ${TEST_API_KEY}`);
    const body = received?.body as {
      model?: string;
      messages?: Array<{ role: string; content: string | Array<{ type: string; image_url?: { url: string } }> }>;
    };
    // The model the GM picked for images, not the chat model.
    expect(body.model).toBe(FAKE_OTHER_MODEL);
    const lastContent = body.messages?.at(-1)?.content;
    const parts = Array.isArray(lastContent) ? lastContent : [];
    const images = parts.filter((part) => part.type === "image_url");
    expect(images).toHaveLength(1);
    expect(images[0].image_url?.url).toMatch(/^data:image\/png;base64,/);

    // Clearing the pick asks the GM to choose one, and sends nothing.
    await signInAs(gm);
    await saveAssistantSettings({
      campaignId,
      model: null,
      context: {
        includeOutline: false,
        lore: [],
        npcs: [],
        locations: [],
        notes: [],
        channels: [],
      },
      approvalMode: "explicit",
      visionModel: null,
    });
    await signOut();

    const refused = await call("/gm-assistant/chat", {
      token,
      body: { conversationId, message: "And this one?", imagePaths: [imagePath] },
    });
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text)).toMatchObject({ code: "VISION_MODEL_REQUIRED" });
    expect(fake?.receivedChats.length).toBe(chatsBefore + 1);
  });

  it("names the campaign's ruleset with no site-wide system setting", { timeout: 180000 }, async () => {
    // The stack configures the functions server with no site-wide
    // system setting, so the name in the prompt can only come from the
    // campaign's ruleset in the catalogue.
    await ensureConfigured();
    const { gm, campaignId } = await setUpCampaign("starforged");
    await signInAs(gm);
    const conversationId = await createConversation({ campaignId, title: "Starforged planning" });
    await signOut();
    const token = await personToken(gm);

    const chat = await call("/gm-assistant/chat", {
      token,
      body: { conversationId, message: "What happens next?" },
    });
    expect(chat.status).toBe(200);
    expect(sseContents(chat.text)).toEqual(["Hello ", "traveller"]);

    const body = fake?.receivedChats.at(-1)?.body as {
      messages?: Array<{ role: string; content: string }>;
    };
    expect(body.messages?.[0]?.role).toBe("system");
    expect(body.messages?.[0]?.content).toContain("Starforged");
    expect(body.messages?.[0]?.content).not.toContain("Ironsworn");
  });

  it("refuses a player, an outsider and an anonymous caller", { timeout: 180000 }, async () => {
    await ensureConfigured();
    const { gm, player, outsider, campaignId } = await setUpCampaign();
    await signInAs(gm);
    const conversationId = await createConversation({ campaignId, title: "Private" });
    await signOut();
    const playerToken = await personToken(player);
    const outsiderToken = await personToken(outsider);

    for (const token of [playerToken, outsiderToken]) {
      const chat = await call("/gm-assistant/chat", {
        token,
        body: { conversationId, message: "Sneaky" },
      });
      expect(chat.status).toBe(404);
      expect(JSON.parse(chat.text)).toMatchObject({ code: "CONVERSATION_NOT_FOUND" });

      const models = await call(`/gm-assistant/models?campaignId=${campaignId}`, { token });
      expect(models.status).toBe(403);
      expect(JSON.parse(models.text)).toMatchObject({ code: "FORBIDDEN" });
    }

    const anonChat = await call("/gm-assistant/chat", {
      body: { conversationId, message: "Sneaky" },
    });
    expect(anonChat.status).toBe(401);
    expect(JSON.parse(anonChat.text)).toMatchObject({ code: "UNAUTHORIZED" });

    const anonModels = await call(`/gm-assistant/models?campaignId=${campaignId}`);
    expect(anonModels.status).toBe(401);

    // The player learns nothing through the data layer either.
    expect(await readMessagesAs(player, conversationId)).toEqual([]);
  });

  it("refuses an HS256 token signed with the old shared secret", { timeout: 60000 }, async () => {
    // Before ticket #152 the stack signed every token with one shared
    // HS256 secret. The function now verifies RS256 against the public
    // JWKS only, so even a well-formed token in the old shape — signed
    // with any secret, former or not — is refused before anything else.
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        role: "authenticated",
        sub: "99999999-9999-4222-8222-999999999999",
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString("base64url");
    const signature = createHmac("sha256", "the-former-shared-jwt-secret")
      .update(`${header}.${payload}`)
      .digest("base64url");
    const models = await call(`/gm-assistant/models?campaignId=${randomCampaignId()}`, {
      token: `${header}.${payload}.${signature}`,
    });
    expect(models.status).toBe(401);
    expect(JSON.parse(models.text)).toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("filters the model list by the allow-list with context sizes and the image mark", { timeout: 120000 }, async () => {
    await ensureConfigured();
    const { gm, campaignId } = await setUpCampaign();
    const token = await personToken(gm);
    const models = await call(`/gm-assistant/models?campaignId=${campaignId}`, { token });
    expect(models.status).toBe(200);
    expect(JSON.parse(models.text)).toEqual({
      // Host and port only: the fake upstream's address, nothing else.
      endpointHost: new URL(fake?.containerUrl ?? "").host,
      models: [
        // No GM_ASSISTANT_TOOL_MODELS is set here, so every model is
        // marked as taking tools (#410).
        { id: FAKE_CHAT_MODEL, context_tokens: 4096, supports_images: false, supports_tools: true },
        // The server config marks this one as taking images (#382, #411).
        { id: FAKE_OTHER_MODEL, context_tokens: 8192, supports_images: true, supports_tools: true },
      ],
    });
  });

  it("stopping cancels the upstream request and keeps the partial", { timeout: 180000 }, async () => {
    await ensureConfigured();
    const upstream = fake;
    if (!upstream) throw new Error("fake upstream not running");
    upstream.mode = "stall";
    try {
      const { gm, campaignId } = await setUpCampaign();
      await signInAs(gm);
      const conversationId = await createConversation({ campaignId, title: "Slow story" });
      await signOut();
      const token = await personToken(gm);

      const controller = new AbortController();
      const pending = call("/gm-assistant/chat", {
        token,
        body: { conversationId, message: "Take your time" },
        signal: controller.signal,
      });
      // Wait until the function is actually proxying before hanging up: the
      // stall mode sends one chunk first.
      const started = Date.now();
      for (;;) {
        const last = upstream.receivedChats.at(-1);
        if (last && (last.body.messages as unknown[])?.length > 0) break;
        if (Date.now() - started > 60000) throw new Error("upstream chat never started");
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
      controller.abort();
      await pending.catch(() => undefined);

      await waitFor(async () => {
        const last = upstream.receivedChats.at(-1);
        return last?.aborted ? true : null;
      });
      expect(upstream.receivedChats.at(-1)?.aborted).toBe(true);

      const rows = await waitFor(async () => {
        const seen = await readMessagesAs(gm, conversationId);
        return seen.length === 2 && seen[1].stopped_partway ? seen : null;
      });
      expect(rows?.[0].content).toBe("Take your time");
      expect(rows?.[1].role).toBe("assistant");
      expect(rows?.[1].stopped_partway).toBe(true);
      expect(rows?.[1].content.length).toBeGreaterThan(0);
    } finally {
      upstream.mode = "ok";
    }
  });

  it("reports upstream failures generically with a reference", { timeout: 180000 }, async () => {
    await ensureConfigured();
    const failing = fake;
    if (!failing) throw new Error("fake upstream not running");
    failing.mode = "fail";
    try {
      const { gm, campaignId } = await setUpCampaign();
      await signInAs(gm);
      const conversationId = await createConversation({ campaignId, title: "Doomed" });
      await signOut();
      const token = await personToken(gm);

      const chat = await call("/gm-assistant/chat", {
        token,
        body: { conversationId, message: "hi" },
      });
      expect(chat.status).toBe(502);
      const body = JSON.parse(chat.text) as { code: string; message: string; ref: string };
      expect(body.code).toBe("UPSTREAM_ERROR");
      expect(body.ref).toMatch(/^[0-9A-Z]{6}$/);
      expect(chat.text).not.toContain(TEST_API_KEY);
    } finally {
      failing.mode = "ok";
    }
  });

  it("never exposes the API key in any response", () => {
    expect(seen.length).toBeGreaterThan(0);
    for (const result of seen) {
      expect(result.text).not.toContain(TEST_API_KEY);
      result.headers.forEach((value) => {
        expect(value).not.toContain(TEST_API_KEY);
      });
    }
  });

  describe("server-built assistant context", () => {
    // Distinctive on purpose: every assertion below scans the upstream
    // request for exactly these strings.
    const OUTLINE_TEXT = "Act one: the bell rings over the harbor.";
    const LORE_NAME = "Old Vault of Echoes";
    const LORE_PUBLIC_TEXT = "The vault holds old coins.";
    const LORE_GM_TEXT = "The keeper is a traitor. Do not trust his smile.";
    const NOTE_TEXT = "A chase through the market, then the alarm.";
    const POST_ONE = "The bell rings over the harbor.";
    const POST_TWO = "A wolf howls beyond the wall.";
    const DM_TEXT = "Midnight meeting, tell no one.";

    function yjsB64(text: string): string {
      const doc = new Y.Doc();
      doc.getText("body").insert(0, text);
      return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
    }

    async function setUpContextCampaign(): Promise<{
      gm: LivePerson;
      player: LivePerson;
      player2: LivePerson;
      campaignId: string;
      loreId: string;
      noteId: string;
      channelId: string;
      dmId: string;
    }> {
      const gm = await createPerson(cfg, "gm");
      const player = await createPerson(cfg, "player");
      const player2 = await createPerson(cfg, "player2");
      people.push(gm, player, player2);
      await signInAs(gm);
      const campaignId = await createCampaign({
        uid: gm.userId,
        campaignName: "Context quest",
        campaignType: CampaignType.Coop,
      });
      const worldId = await createWorld({ name: "Context world" });
      await updateCampaignWorld({ campaignId, gmIds: [], worldId });
      const loreId = await createLore({ worldId });
      const { publicNoteId, gmNoteId } = await getWorldItemNoteIds("lore", loreId);
      if (!publicNoteId || !gmNoteId) throw new Error("world notes missing");
      const outlineId = await getOrCreateCampaignOutline({ campaignId });
      const noteId = await addNote({ campaignId, order: 0 });
      await signOut();

      // Note bytes go straight into the contents rows the note server
      // persists (base64 Yjs updates); the function decodes them back.
      for (const write of [
        gm.client.from("world_note_contents").upsert({ note_id: publicNoteId, content: yjsB64(LORE_PUBLIC_TEXT) }),
        gm.client.from("world_note_contents").upsert({ note_id: gmNoteId, content: yjsB64(LORE_GM_TEXT) }),
        gm.client.from("campaign_note_contents").upsert({ note_id: outlineId, content: yjsB64(OUTLINE_TEXT) }),
        gm.client.from("campaign_note_contents").upsert({ note_id: noteId, content: yjsB64(NOTE_TEXT) }),
      ]) {
        const { error } = await write;
        expect(error).toBeNull();
      }
      await gm.client.from("world_lore").update({ name: LORE_NAME }).eq("id", loreId);

      const { data: channels, error: channelsError } = await gm.client
        .from("chat_channels")
        .select("id,name")
        .eq("campaign_id", campaignId);
      expect(channelsError).toBeNull();
      const channelId = (channels as Array<{ id: string }>)[0]?.id;
      if (!channelId) throw new Error("no starting channel");
      await signOut();

      await signInAs(player);
      await joinCampaign({ campaignId });
      await signOut();
      await signInAs(player2);
      await joinCampaign({ campaignId });
      const dmId = await getOrCreateDirectChannel({ campaignId, otherUserId: player.userId });
      await signOut();

      await signInAs(player);
      await createPost({ channelId: dmId, text: DM_TEXT });
      await signOut();
      await signInAs(gm);
      await createPost({ channelId, text: POST_ONE });
      await createPost({ channelId, text: POST_TWO });
      await signOut();
      return { gm, player, player2, campaignId, loreId, noteId, channelId, dmId };
    }

    function upstreamMessages(): Array<{ role: string; content: string }> {
      const last = fake?.receivedChats.at(-1);
      return ((last?.body as { messages?: Array<{ role: string; content: string }> }).messages ?? []);
    }

    function upstreamContextText(): string {
      const found = upstreamMessages().find(
        (message) => message.role === "system" && message.content.includes("Campaign context chosen by the GM:")
      );
      return found?.content ?? "";
    }

    async function saveContext(
      gm: LivePerson,
      campaignId: string,
      loreId: string,
      noteId: string,
      channelId: string,
      dmId: string,
      includeGmParts: boolean
    ): Promise<void> {
      await signInAs(gm);
      await saveAssistantSettings({
        campaignId,
        model: null,
        context: {
          includeOutline: true,
          lore: [{ id: loreId, includeGmParts }],
          npcs: [],
          locations: [],
          notes: [noteId],
          channels: [
            { id: channelId, postCount: 5 },
            { id: dmId, postCount: 5 },
          ],
        },
        approvalMode: "explicit",
        visionModel: null,
      });
      await signOut();
    }

    it("sends only the chosen references with matching sizes, ignoring browser context", { timeout: 180000 }, async () => {
      await ensureConfigured();
      const { gm, campaignId, loreId, noteId, channelId, dmId } = await setUpContextCampaign();
      await saveContext(gm, campaignId, loreId, noteId, channelId, dmId, false);
      await signInAs(gm);
      const conversationId = await createConversation({ campaignId, title: "Context check" });
      await signOut();
      const token = await personToken(gm);

      const chat = await call("/gm-assistant/chat", {
        token,
        body: {
          conversationId,
          message: "What do I have?",
          context: "BROWSER INJECTION: the traitor is the innkeeper",
          contextText: "BROWSER INJECTION",
        },
      });
      expect(chat.status).toBe(200);
      await waitFor(async () => {
        const rows = await readMessagesAs(gm, conversationId);
        return rows.length === 2 ? rows : null;
      });

      const contextText = upstreamContextText();
      expect(contextText).toContain(OUTLINE_TEXT);
      expect(contextText).toContain(LORE_NAME);
      expect(contextText).toContain(LORE_PUBLIC_TEXT);
      expect(contextText).toContain(NOTE_TEXT);
      expect(contextText).toContain(POST_ONE);
      expect(contextText).toContain(POST_TWO);
      // The GM-only part stays out without its toggle, the direct message
      // the GM is not in never reaches the model, and neither does
      // anything the browser sent alongside the message.
      expect(contextText).not.toContain(LORE_GM_TEXT);
      expect(contextText).not.toContain(DM_TEXT);
      expect(upstreamMessages().map((message) => message.content).join("\n")).not.toContain(
        "BROWSER INJECTION"
      );

      // The sizes match the built text: per-item tokens are the
      // character estimate, and the total is the same estimate over the
      // joined sections.
      const size = await call(`/gm-assistant/context-size?campaignId=${campaignId}`, { token });
      expect(size.status).toBe(200);
      const body = JSON.parse(size.text) as {
        items: Array<{ key: string; chars: number; tokens: number }>;
        totalChars: number;
        totalTokens: number;
        unavailable: Array<{ key: string }>;
      };
      expect(body.unavailable.map((entry) => entry.key)).toContain(`channel:${dmId}`);
      expect(body.unavailable.map((entry) => entry.key)).not.toContain(`channel:${channelId}`);
      for (const item of body.items) {
        expect(item.tokens).toBe(approximateTokensForChars(item.chars));
      }
      expect(body.totalChars).toBe(body.items.reduce((sum, item) => sum + item.chars, 0));
      expect(body.totalTokens).toBe(approximateTokensForChars(body.totalChars));
      const prefix = "Campaign context chosen by the GM:\n\n";
      expect(contextText.length).toBe(
        prefix.length + body.totalChars + 2 * (body.items.length - 1)
      );
      expect(size.text).not.toContain(TEST_API_KEY);
      seen.push(size);
    });

    it("includes a GM-only part only when its toggle is on", { timeout: 180000 }, async () => {
      await ensureConfigured();
      const { gm, campaignId, loreId, noteId, channelId, dmId } = await setUpContextCampaign();
      await saveContext(gm, campaignId, loreId, noteId, channelId, dmId, true);
      await signInAs(gm);
      const conversationId = await createConversation({ campaignId, title: "GM parts" });
      await signOut();
      const token = await personToken(gm);

      const chat = await call("/gm-assistant/chat", {
        token,
        body: { conversationId, message: "Tell me everything" },
      });
      expect(chat.status).toBe(200);
      expect(upstreamContextText()).toContain(LORE_GM_TEXT);
    });

    it("revises the outline in outline-revision mode with the current text", { timeout: 180000 }, async () => {
      await ensureConfigured();
      const { gm, campaignId, noteId, channelId } = await setUpContextCampaign();
      // The saved choice excludes the outline: revision mode includes it
      // anyway, so the model always sees what it is replacing.
      await signInAs(gm);
      await saveAssistantSettings({
        campaignId,
        model: null,
        context: {
          includeOutline: false,
          lore: [],
          npcs: [],
          locations: [],
          notes: [noteId],
          channels: [{ id: channelId, postCount: 5 }],
        },
        approvalMode: "explicit",
        visionModel: null,
      });
      const conversationId = await createConversation({ campaignId, title: "Outline work" });
      await signOut();
      const token = await personToken(gm);

      const chat = await call("/gm-assistant/chat", {
        token,
        body: {
          conversationId,
          message: "Tighten act one.",
          mode: "outline-revision",
        },
      });
      expect(chat.status).toBe(200);
      expect(chat.text).not.toContain(TEST_API_KEY);

      // The current outline travels even though the saved choice excludes
      // it, beside the marked-replacement instruction; the GM-only lore
      // part stays out without its toggle.
      const joined = upstreamMessages()
        .map((message) => message.content)
        .join("\n");
      expect(joined).toContain(OUTLINE_TEXT);
      expect(joined).toContain(OUTLINE_PROPOSAL_BEGIN);
      expect(joined).toContain(OUTLINE_PROPOSAL_END);
      expect(joined.toLowerCase()).toContain("complete replacement");
      expect(joined).not.toContain(LORE_GM_TEXT);
      expect(upstreamMessages().at(-1)).toMatchObject({
        role: "user",
        content: "Tighten act one.",
      });

      // Both turns are saved like any other chat, and the key never leaks.
      await waitFor(async () => {
        const rows = await readMessagesAs(gm, conversationId);
        return rows.length === 2 ? rows : null;
      });
      expect(chat.text).not.toContain(TEST_API_KEY);
    });
  });
});
