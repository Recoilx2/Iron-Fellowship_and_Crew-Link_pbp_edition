/**
 * Server tests for the GM assistant's story reading (ticket #868,
 * spec #708): where #404 read the world's plot steps, the story tool
 * reads the campaign world's chapters and scenes in story order —
 * each scene with its title, stakes, intent, status, outcome and
 * outcome note — with the GM's own token, so the GM-only row rules
 * on `world_chapters` and `world_scenes` decide who sees them.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response
 * out) with the PostgREST reads and the stand-in model going through
 * one injected fetch, through the shared harness in testHarness.ts.
 * The fake database answers PostgREST filters over its rows, so a
 * read that forgot the world filter, or grouped scenes under the
 * wrong chapter, would fail here. What this catches: chapters and
 * scenes in story order with status, outcome and note reaching the
 * model, no plot-step tool offered, every story read carrying the
 * GM's JWT and naming this campaign's world, and a player caller
 * getting nothing. What it misses (covered by the live tests and
 * #819's): real row-level security itself and the real upstream.
 */
import { describe, expect, it } from "vitest";

import { createGmAssistantHandler } from "./handler";
import {
  CAMPAIGN_A,
  CONVERSATION_ID,
  GM_ID,
  WORLD_A,
  baseEnv,
  makeFake as makeHarnessFake,
  runChat,
  toolResultsOf,
  type Row,
  type ScriptedReply,
} from "./testHarness";
import { mintRs256 } from "./testTokens";

const WORLD_B = "44444444-4444-4444-8444-bbbbbbbbbbbb";
const CAMPAIGN_B = "22222222-2222-4222-8222-bbbbbbbbbbbb";
const PLAYER_ID = "55555555-5555-4555-8555-555555555555";
const CHAPTER_ARRIVAL = "66666666-6666-4666-8666-aaaaaaaaaaaa";
const CHAPTER_WINTER = "66666666-6666-4666-8666-bbbbbbbbbbbb";
const CHAPTER_OTHER = "66666666-6666-4666-8666-cccccccccccc";

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" },
      { id: CAMPAIGN_B, world_id: WORLD_B, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_A, user_id: PLAYER_ID, role: "player" },
      { campaign_id: CAMPAIGN_B, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_npcs: [],
    world_npc_gm_details: [],
    world_locations: [],
    world_lore: [],
    world_notes: [],
    world_note_contents: [],
    campaign_notes: [],
    campaign_note_contents: [],
    // Stored out of story order on purpose: the tool must return
    // chapters and scenes in sort_order, not in storage order.
    world_chapters: [
      {
        id: CHAPTER_WINTER,
        world_id: WORLD_A,
        title: "The Winter Court",
        summary: "The court gathers under ice.",
        sort_order: 1,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: CHAPTER_ARRIVAL,
        world_id: WORLD_A,
        title: "Arrival",
        summary: "The party reaches the firth.",
        sort_order: 0,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: CHAPTER_OTHER,
        world_id: WORLD_B,
        title: "The other world's chapter",
        summary: "Nothing to do with this campaign.",
        sort_order: 0,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
    ],
    world_scenes: [
      {
        id: "s-abbey",
        world_id: WORLD_A,
        chapter_id: CHAPTER_ARRIVAL,
        title: "The abbey",
        stakes: "The toll bell, or the abbey burns.",
        intent: "Force the abbot to ring it.",
        status: "done",
        outcome: "lose",
        outcome_note: "They lost the bell to the tide.",
        sort_order: 1,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "s-harbour",
        world_id: WORLD_A,
        chapter_id: CHAPTER_ARRIVAL,
        title: "The harbour at dusk",
        stakes: "The last ferry leaves at dark.",
        intent: "Get the party across before night.",
        status: "in_play",
        outcome: "none",
        outcome_note: "",
        sort_order: 0,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "s-oath",
        world_id: WORLD_A,
        chapter_id: CHAPTER_WINTER,
        title: "The frozen oath",
        stakes: "The court's patience.",
        intent: "Swear nothing you cannot keep.",
        status: "upcoming",
        outcome: "none",
        outcome_note: "",
        sort_order: 0,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "s-other",
        world_id: WORLD_B,
        chapter_id: CHAPTER_OTHER,
        title: "The other world's scene",
        stakes: "Nothing here.",
        intent: "Nothing here.",
        status: "upcoming",
        outcome: "none",
        outcome_note: "",
        sort_order: 0,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
    ],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
    assistant_settings: [],
    assistant_messages: [],
    chat_posts: [],
    chat_rolls: [],
  };
}

function makeFake(replies: ScriptedReply[]) {
  return makeHarnessFake({ tables: defaultTables(), replies });
}

describe("gm assistant story reading (#868)", () => {
  it("chapters and scenes reach the model in story order with status, outcome and note", async () => {
    const fake = makeFake([
      { toolCalls: [{ id: "c1", name: "get_story", arguments: "{}" }] },
      { chunks: ["Here is where the story stands."] },
    ]);
    const { authorization } = await runChat(fake, "Where does the story stand?");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    // The story tool is offered, and no plot-step tool is.
    const offered = (modelCalls[0].tools ?? []).map((tool) => tool.function.name);
    expect(offered).toContain("get_story");
    expect(offered).not.toContain("list_plot_steps");

    const result = toolResultsOf(modelCalls[1]).join("\n");
    // Chapters in story order, scenes in story order within them:
    // Arrival first (harbour in play, then the abbey done and lost),
    // then The Winter Court with its upcoming scene.
    const arrival = result.indexOf("Arrival");
    const harbour = result.indexOf("The harbour at dusk");
    const abbey = result.indexOf("The abbey");
    const winter = result.indexOf("The Winter Court");
    const oath = result.indexOf("The frozen oath");
    expect(arrival).toBeGreaterThanOrEqual(0);
    expect(harbour).toBeGreaterThan(arrival);
    expect(abbey).toBeGreaterThan(harbour);
    expect(winter).toBeGreaterThan(abbey);
    expect(oath).toBeGreaterThan(winter);
    // Each scene's stakes, intent, status and outcome reach the model.
    expect(result).toContain("The last ferry leaves at dark.");
    expect(result).toContain("Get the party across before night.");
    expect(result).toContain('"status":"in_play"');
    expect(result).toContain('"status":"done"');
    expect(result).toContain('"status":"upcoming"');
    expect(result).toContain('"outcome":"lose"');
    expect(result).toContain('"outcome":"none"');
    // The done scene's outcome note reaches the model.
    expect(result).toContain("They lost the bell to the tide.");
    // Nothing from the other world.
    expect(result).not.toContain("The other world's chapter");
    expect(result).not.toContain("The other world's scene");

    // Both story reads carried the GM's JWT and named this campaign's
    // world, so the GM-only row rules decide.
    for (const table of ["world_chapters", "world_scenes"]) {
      const read = fake.calls.find((call) => call.url.includes(`/rest/v1/${table}?`));
      expect(read).toBeDefined();
      expect(read?.authorization).toBe(authorization);
      expect(new URL(read?.url ?? "http://x").searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
    }
  });

  it("reads with the GM's token and a player's token gets nothing", async () => {
    // The GM's story read carries the GM's own token (asserted in the
    // test above). For a player caller the same read carries the
    // player's token instead, and the GM-only row rules answer with
    // nothing: this wrapper stands in for that rule over the fake
    // database, which by itself answers every caller alike. The
    // model then receives an empty story — no chapter or scene.
    const playerToken = mintRs256({
      role: "authenticated",
      sub: PLAYER_ID,
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const fake = makeFake([
      { toolCalls: [{ id: "c1", name: "get_story", arguments: "{}" }] },
      { chunks: ["I have no story to read."] },
    ]);
    const rlsFetch: typeof fake.fetchImpl = async (input, init = {}) => {
      const res = await fake.fetchImpl(input, init);
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const authorization = new Headers(init.headers).get("authorization");
      const storyRead =
        url.includes("/rest/v1/world_chapters?") || url.includes("/rest/v1/world_scenes?");
      if (storyRead && authorization === `Bearer ${playerToken}`) {
        return Response.json([]);
      }
      return res;
    };
    const handle = createGmAssistantHandler(baseEnv(), rlsFetch);
    const res = await handle(
      new Request("http://x/gm-assistant/chat", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${playerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          conversationId: CONVERSATION_ID,
          message: "Where does the story stand?",
        }),
      }),
    );
    expect(res.status).toBe(200);
    await res.text();

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const result = toolResultsOf(modelCalls[1]).join("\n");
    expect(result).not.toContain("Arrival");
    expect(result).not.toContain("The harbour at dusk");
    expect(result).not.toContain("The abbey");
    expect(result).toContain('"count":0');
    // The story reads carried the player's token, which is why the
    // row rules answered with nothing.
    for (const table of ["world_chapters", "world_scenes"]) {
      const read = fake.calls.find((call) => call.url.includes(`/rest/v1/${table}?`));
      expect(read).toBeDefined();
      expect(read?.authorization).toBe(`Bearer ${playerToken}`);
    }
  });
});
