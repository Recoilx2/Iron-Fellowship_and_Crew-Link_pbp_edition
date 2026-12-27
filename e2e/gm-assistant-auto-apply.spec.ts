import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  resolveEnvFile,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "../src/api-calls/testing/fakeAssistantUpstream";
import {
  detectComposeProject,
  readEnvFile,
  recreateFunctionsContainer,
  waitForFunctionsReady,
  type ComposeTarget,
} from "../src/api-calls/testing/liveFunctions";

/**
 * GM assistant auto-apply (#412, spec #251): with the GM's approval mode
 * set to auto-apply on the options screen, a proposed NPC appears in the
 * campaign's world without a click and its card reads "Applied
 * automatically" — on the stream, and again after a reload. A draft is
 * never applied for the GM: with auto-apply on it still sits as a pending
 * card until the GM sends it to the composer, and nothing is posted. An
 * auto proposal the reply saved while the panel was closed applies when
 * the panel next opens.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other gm-assistant specs): the spec points the stack's
 * functions container at it over host.docker.internal, then restores the
 * pristine config, so the run never touches a real provider. Nothing here
 * may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4036);
const TEST_API_KEY = "sk-e2e-gm-assistant-auto-apply-key-001";
const stamp = Date.now();
const campaignName = `E2E Assistant Auto Apply ${stamp}`;
const pendingCampaignName = `E2E Assistant Auto Apply Pending ${stamp}`;
const npcName = `E2E Auto Elder ${stamp}`;
const npcVoice = `E2E auto voice ${stamp} speaks in short, clipped sentences`;
const pendingNpcName = `E2E Pending Auto Elder ${stamp}`;
const draftText = `E2E auto draft ${stamp} what do you make of the keeper's offer`;

test.describe("gm assistant auto-apply", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let pendingCampaignId: string;
  let worldId: string;
  /** The campaign's OOC channel: not the starting IC channel that opens first. */
  let oocChannel: { id: string; name: string };

  test.beforeAll(async () => {
    config = stackConfig();
    functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the panel starts from the pristine stack"
      );
    }
    gm = await createPerson(config, "e2e-assistant-auto-apply-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    pendingCampaignId = await createCampaignAs(gm, pendingCampaignName, "co-op");

    // The world both campaigns link, which an auto-applied NPC is
    // created in through the GM's own session.
    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Assistant Auto Apply world",
      owner_ids: [gm.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    for (const id of [campaignId, pendingCampaignId]) {
      const { error: linkError } = await gm.client
        .from("campaigns")
        .update({ world_id: worldId })
        .eq("id", id);
      if (linkError) {
        throw new Error(`e2e: could not link world: ${linkError.message}`);
      }
    }

    const { data: channels, error: channelsError } = await gm.client
      .from("chat_channels")
      .select("id,name,kind")
      .eq("campaign_id", campaignId);
    if (channelsError) {
      throw new Error(`e2e: could not read channels: ${channelsError.message}`);
    }
    const ooc = (channels ?? []).find(
      (row) => (row as { kind: string }).kind === "OOC"
    ) as { id: string; name: string } | undefined;
    if (!ooc) {
      throw new Error("e2e: the campaign has no OOC channel to draft for");
    }
    oocChannel = ooc;

    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
    });
    await waitForFunctionsReady(functionsBase);
    configured = true;
  });

  test.afterAll(async () => {
    try {
      if (target && configured) {
        recreateFunctionsContainer(target, {});
        await waitForFunctionsReady(functionsBase).catch(() => undefined);
      }
    } finally {
      await fake?.close().catch(() => undefined);
      fake = null;
      for (const id of [campaignId, pendingCampaignId]) {
        if (id) {
          await deleteCampaignAsAdmin(config, id).catch(() => undefined);
        }
      }
      if (worldId) {
        await gm.client
          .from("worlds")
          .delete()
          .eq("id", worldId)
          .then(() => undefined, () => undefined);
      }
      await Promise.all(
        people.map((person) =>
          deletePerson(config, person.userId).catch(() => undefined)
        )
      );
      people = [];
    }
  });

  /** Opens the assistant panel on a campaign. */
  async function openAssistant(page: Page, id: string) {
    await signInAs(page, config, gm, campaignUrl(id));
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
  }

  /** Sets the GM's approval mode to auto-apply on the options screen. */
  async function enableAutoApply(page: Page, id: string) {
    await openAssistant(page, id);
    await page.getByRole("tab", { name: "Options" }).click();
    await page.getByRole("radio", { name: "Auto-apply" }).click();
    // Wait until the mode lands on the GM's own settings row, so the
    // reply that follows is marked by a server that can read it.
    await expect
      .poll(
        async () => {
          const { data, error } = await gm.client
            .from("assistant_settings")
            .select("approval_mode")
            .eq("campaign_id", id);
          if (error) throw error;
          return ((data ?? [])[0] as { approval_mode?: string } | undefined)
            ?.approval_mode;
        },
        { timeout: 15_000 }
      )
      .toBe("auto-apply");
    // Back to the panel's own Chat tab (not the campaign screen's).
    await page
      .getByTestId("assistant-dock")
      .getByRole("tab", { name: "Chat" })
      .click();
  }

  /** Sends one message to the assistant. */
  async function sendToAssistant(page: Page, message: string) {
    await page.getByPlaceholder(/Ask the assistant/).fill(message);
    await page.getByRole("button", { name: "Send to assistant" }).click();
  }

  /** The saved proposals on one campaign's conversations, as the GM reads them. */
  async function savedProposals(id: string) {
    const { data: conversations, error: conversationsError } =
      await gm.client
        .from("assistant_conversations")
        .select("id")
        .eq("campaign_id", id);
    if (conversationsError) {
      throw new Error(
        `e2e: could not read conversations: ${conversationsError.message}`
      );
    }
    const conversationIds = (conversations ?? []).map(
      (row) => (row as { id: string }).id
    );
    if (conversationIds.length === 0) {
      return [];
    }
    const { data: messages, error: messagesError } = await gm.client
      .from("assistant_messages")
      .select("id")
      .in("conversation_id", conversationIds);
    if (messagesError) {
      throw new Error(`e2e: could not read messages: ${messagesError.message}`);
    }
    const messageIds = (messages ?? []).map((row) => (row as { id: string }).id);
    if (messageIds.length === 0) {
      return [];
    }
    const { data, error } = await gm.client
      .from("assistant_proposals")
      .select("kind,state,problem,proposal,applied_automatically")
      .in("message_id", messageIds);
    if (error) {
      throw new Error(`e2e: could not read proposals: ${error.message}`);
    }
    return (data ?? []) as Array<{
      kind: string;
      state: string;
      problem: string | null;
      proposal: unknown;
      applied_automatically: boolean;
    }>;
  }

  async function worldNpcCount(name: string): Promise<number> {
    const { data, error } = await gm.client
      .from("world_npcs")
      .select("id")
      .eq("world_id", worldId)
      .eq("name", name);
    if (error) {
      throw new Error(`e2e: could not read world NPCs: ${error.message}`);
    }
    return data?.length ?? 0;
  }

  /** True when any of the campaign's channels holds a post carrying `text`. */
  async function anyChannelPostCarries(id: string, text: string): Promise<boolean> {
    const { data: channels, error: channelsError } = await gm.client
      .from("chat_channels")
      .select("id")
      .eq("campaign_id", id);
    expect(channelsError).toBeNull();
    const ids = ((channels ?? []) as Array<{ id: string }>).map(
      (channel) => channel.id
    );
    expect(ids.length).toBeGreaterThan(0);
    const { data: posts, error: postsError } = await gm.client
      .from("chat_posts")
      .select("text")
      .in("channel_id", ids);
    expect(postsError).toBeNull();
    return ((posts ?? []) as Array<{ text: string | null }>).some((post) =>
      (post.text ?? "").includes(text)
    );
  }

  test("with auto-apply on, a proposed NPC lands without a click and the card says Applied automatically; the draft only reaches the composer", async ({
    page,
  }) => {
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The stand-in proposes one NPC and drafts one post in a single reply.
    fake.chunks = ["Here is the news from the gate."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_campaign_item",
        arguments: { kind: "npc", name: npcName, voice: npcVoice },
      },
      {
        index: 1,
        name: "draft_channel_post",
        arguments: { channel: oocChannel.name, text: draftText },
      },
    ];

    await enableAutoApply(page, campaignId);
    await page.getByRole("button", { name: "New conversation" }).click();
    await sendToAssistant(page, "propose an NPC and draft a post");

    // The NPC card appears applied, and nobody clicked Apply: the card
    // says so, and there is no Apply button to click.
    const npcCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: npcName });
    await expect(npcCard).toBeVisible();
    await expect(npcCard).toContainText("Applied automatically");
    await expect(
      npcCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);

    // The NPC is in the campaign's world, with its voice, and the row is
    // saved applied with the applied-automatically flag.
    await expect
      .poll(() => worldNpcCount(npcName), { timeout: 30_000 })
      .toBe(1);
    const { data: npcRows, error: npcError } = await gm.client
      .from("world_npcs")
      .select("voice")
      .eq("world_id", worldId)
      .eq("name", npcName);
    if (npcError) {
      throw new Error(`e2e: could not read the world NPC: ${npcError.message}`);
    }
    expect((npcRows ?? []).map((row) => (row as { voice: string }).voice)).toEqual(
      [npcVoice]
    );
    await expect
      .poll(
        async () =>
          (await savedProposals(campaignId)).filter(
            (row) =>
              row.state === "applied" &&
              row.applied_automatically === true &&
              JSON.stringify(row.proposal).includes(npcName)
          ).length,
        { timeout: 30_000 }
      )
      .toBe(1);

    // The draft is not applied by the assistant, even on auto-apply: it
    // waits for the GM, unsent.
    const draftCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: draftText });
    await expect(draftCard).toBeVisible();
    await expect(
      draftCard.getByRole("button", { name: "Send draft to composer" })
    ).toBeVisible();
    // Its saved row carries no auto mark: the server never marked it.
    const draftRows = (await savedProposals(campaignId)).filter((row) =>
      JSON.stringify(row.proposal).includes(draftText)
    );
    expect(draftRows).toHaveLength(1);
    expect(
      (draftRows[0].proposal as Record<string, unknown>).auto
    ).toBeUndefined();
    expect(await anyChannelPostCarries(campaignId, draftText)).toBe(false);

    // The draft lands only in the composer: the OOC channel opens and
    // holds the text, and nothing is posted.
    await draftCard
      .getByRole("button", { name: "Send draft to composer" })
      .click();
    const composer = page.getByRole("textbox", {
      name: `Post in # ${oocChannel.name}`,
    });
    await expect(composer).toHaveValue(draftText);
    expect(await anyChannelPostCarries(campaignId, draftText)).toBe(false);

    // After a reload the NPC card still reads Applied automatically, with
    // no buttons, and the world still holds the one NPC.
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    const reloadedNpcCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: npcName });
    await expect(reloadedNpcCard).toContainText("Applied automatically");
    await expect(
      reloadedNpcCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);
    expect(await worldNpcCount(npcName)).toBe(1);
  });

  test("an auto proposal left pending applies when the panel next opens", async ({
    page,
  }) => {
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The reply that carried this proposal was saved while the panel was
    // closed mid-reply, so the browser never saw its event: the row is
    // what a reload finds. It is written exactly as the server writes one
    // under auto-apply — pending, marked auto in its payload. The ids are
    // generated here, so no insert needs a RETURNING clause.
    const conversationId = crypto.randomUUID();
    const { error: conversationError } = await gm.client
      .from("assistant_conversations")
      .insert({
        id: conversationId,
        campaign_id: pendingCampaignId,
        owner_id: gm.userId,
        title: "Left pending",
      });
    if (conversationError) {
      throw new Error(
        `e2e: could not create conversation: ${conversationError.message}`
      );
    }
    const replyId = crypto.randomUUID();
    const { error: replyError } = await gm.client
      .from("assistant_messages")
      .insert({
        id: replyId,
        conversation_id: conversationId,
        role: "assistant",
        content: "Proposed 1 change",
      });
    if (replyError) {
      throw new Error(`e2e: could not save reply: ${replyError.message}`);
    }
    const { error: proposalError } = await gm.client
      .from("assistant_proposals")
      .insert({
        message_id: replyId,
        kind: "npc",
        proposal: {
          kind: "npc",
          name: pendingNpcName,
          voice: "A voice the GM never clicked for.",
          auto: true,
        },
        state: "pending",
      });
    if (proposalError) {
      throw new Error(
        `e2e: could not save the pending auto proposal: ${proposalError.message}`
      );
    }
    // Nothing is in the world yet: the browser has not opened the panel.
    expect(await worldNpcCount(pendingNpcName)).toBe(0);

    // Opening the assistant panel applies it, without a click.
    await openAssistant(page, pendingCampaignId);
    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: pendingNpcName });
    await expect(card).toBeVisible();
    await expect(card).toContainText("Applied automatically");
    await expect
      .poll(() => worldNpcCount(pendingNpcName), { timeout: 30_000 })
      .toBe(1);
    await expect
      .poll(
        async () =>
          (await savedProposals(pendingCampaignId)).filter(
            (row) =>
              row.state === "applied" &&
              row.applied_automatically === true &&
              JSON.stringify(row.proposal).includes(pendingNpcName)
          ).length,
        { timeout: 30_000 }
      )
      .toBe(1);
  });
});
