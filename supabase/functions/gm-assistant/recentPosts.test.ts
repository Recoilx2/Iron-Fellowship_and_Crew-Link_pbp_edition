/**
 * Server tests for the GM assistant reading a channel's recent posts
 * (ticket #406, spec #251): the model reads what players have said lately
 * in a channel the GM can read, so it can suggest ways to nudge them into
 * the story, pairing those posts with the world's next plot steps.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch, through the shared harness in testHarness.ts (the one
 * copy; this file keeps only its own tables, channels, posts and ids).
 * The fake database answers PostgREST filters (`eq`, `in`, ...) and
 * `order`/`limit` over its rows, so a read that forgot the campaign check
 * or the cap would return another campaign's posts, the wrong posts or
 * all of them, and fail here. What this catches: the tool offered with
 * its nudge guidance, the newest posts reaching the model oldest first
 * and capped, who spoke each one, GM-only posts included for the GM, a
 * channel of another campaign reading as nothing, and the caller's JWT on
 * every read. What it misses (covered by the live tests): real row-level
 * security (a GM-only row reaching a player, or a direct message the GM
 * is not in) and the real upstream.
 */
import { describe, expect, it } from "vitest";

import {
  API_KEY,
  CAMPAIGN_A,
  CONVERSATION_ID,
  GM_ID,
  WORLD_A,
  makeFake as makeHarnessFake,
  runChat,
  toolResultsOf,
  type ModelCall,
  type Recorded,
  type Row,
  type ScriptedReply,
} from "./testHarness";

const CAMPAIGN_B = "22222222-2222-4222-8222-bbbbbbbbbbbb";
const CHANNEL_IC_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHANNEL_OOC_A = "aaaaaaaa-aaaa-4aaa-8aaa-bbbbbbbbbbbb";
const CHANNEL_B = "aaaaaaaa-aaaa-4aaa-8aaa-cccccccccccc";
const PLAYER_ONE = "dddddddd-dddd-4ddd-8ddd-111111111111";
const PLAYER_TWO = "dddddddd-dddd-4ddd-8ddd-222222222222";
const KIRA_ID = "eeeeeeee-eeee-4eee-8eee-aaaaaaaaaaaa";
const TOL_ID = "ffffffff-ffff-4fff-8fff-aaaaaaaaaaaa";
const NPC_TOL = "13131313-1313-4313-8313-aaaaaaaaaaaa";

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" },
      { id: CAMPAIGN_B, world_id: WORLD_A, ruleset_id: "classic" },
    ],
    // Reading down: the GM runs both campaigns; the roster order numbers
    // the players, so PLAYER_ONE is "Player 1".
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: CAMPAIGN_A, user_id: PLAYER_ONE, role: "player" },
      { campaign_id: CAMPAIGN_A, user_id: PLAYER_TWO, role: "player" },
      { campaign_id: CAMPAIGN_B, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    characters: [{ id: KIRA_ID, name: "Kira Vance", campaign_id: CAMPAIGN_A, owner_id: PLAYER_ONE }],
    world_npcs: [{ id: NPC_TOL, world_id: WORLD_A, name: "Tollen the ferryman" }],
    chat_channels: [
      {
        id: CHANNEL_IC_A,
        campaign_id: CAMPAIGN_A,
        name: "In character",
        kind: "IC",
        archived: false,
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: CHANNEL_OOC_A,
        campaign_id: CAMPAIGN_A,
        name: "Out of character",
        kind: "OOC",
        archived: false,
        created_at: "2026-12-01T00:00:01Z",
      },
      {
        id: CHANNEL_B,
        campaign_id: CAMPAIGN_B,
        name: "In character",
        kind: "IC",
        archived: false,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    // Stored oldest first, as the database holds them; the tool reads them
    // newest first and hands them back oldest first.
    chat_posts: [
      {
        id: "p1",
        channel_id: CHANNEL_IC_A,
        author_id: PLAYER_ONE,
        speaker_character_id: KIRA_ID,
        speaker_npc_id: null,
        text: "Kira rows towards the bell.",
        created_at: "2026-12-02T00:00:01Z",
        gms_only: false,
      },
      {
        id: "p2",
        channel_id: CHANNEL_IC_A,
        author_id: GM_ID,
        speaker_character_id: null,
        speaker_npc_id: null,
        text: "The fog lifts off the firth.",
        created_at: "2026-12-02T00:00:02Z",
        gms_only: false,
      },
      {
        id: "p3",
        channel_id: CHANNEL_IC_A,
        author_id: GM_ID,
        speaker_character_id: null,
        speaker_npc_id: NPC_TOL,
        text: "Tollen asks what she is paying with.",
        created_at: "2026-12-02T00:00:03Z",
        gms_only: false,
      },
      {
        id: "p4",
        channel_id: CHANNEL_IC_A,
        author_id: PLAYER_TWO,
        speaker_character_id: null,
        speaker_npc_id: null,
        text: "Brb, putting the kettle on.",
        created_at: "2026-12-02T00:00:04Z",
        gms_only: false,
      },
      {
        id: "p5",
        channel_id: CHANNEL_IC_A,
        author_id: GM_ID,
        speaker_character_id: null,
        speaker_npc_id: null,
        text: "Secret: the bell is a trap.",
        created_at: "2026-12-02T00:00:05Z",
        gms_only: true,
      },
      {
        id: "p6",
        channel_id: CHANNEL_B,
        author_id: GM_ID,
        speaker_character_id: null,
        speaker_npc_id: null,
        text: "The other campaign's private plan.",
        created_at: "2026-12-02T00:00:06Z",
        gms_only: false,
      },
    ],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
    assistant_settings: [],
    assistant_messages: [],
  };
}

function makeFake(options: { tables?: Record<string, Row[]>; replies: ScriptedReply[] }) {
  return makeHarnessFake({ tables: options.tables ?? defaultTables(), replies: options.replies });
}

/** Runs one recent-posts call through the tool loop and returns its result. */
async function recentPostsResult(argumentsObject: Record<string, unknown>): Promise<{
  parsed: Record<string, unknown>;
  text: string;
  modelCalls: ModelCall[];
  calls: Recorded[];
  authorization: string | null;
}> {
  const fake = makeFake({
    replies: [
      {
        toolCalls: [
          { id: "c1", name: "get_recent_posts", arguments: JSON.stringify(argumentsObject) },
        ],
      },
      { chunks: ["ok"] },
    ],
  });
  const { authorization } = await runChat(fake, "What are the players up to?");
  const modelCalls = fake.modelCalls();
  const text = toolResultsOf(modelCalls[1])[0];
  return {
    parsed: JSON.parse(text) as Record<string, unknown>,
    text,
    modelCalls,
    calls: fake.calls,
    authorization,
  };
}

function channelReads(calls: Recorded[]): Recorded[] {
  return calls.filter((call) => /\/rest\/v1\/chat_channels\?/.test(call.url));
}

function postReads(calls: Recorded[]): Recorded[] {
  return calls.filter((call) => /\/rest\/v1\/chat_posts\?/.test(call.url));
}

describe("gm assistant recent posts (#406)", () => {
  it("offers the recent-posts tool with nudges built from posts and plot steps", async () => {
    const fake = makeFake({ replies: [{ chunks: ["Hello"] }] });
    await runChat(fake, "What should happen next?");

    const [request] = fake.modelCalls();
    const tool = (request.tools ?? []).find((entry) => entry.function.name === "get_recent_posts");
    expect(tool).toBeDefined();
    const description = tool?.function.description.toLowerCase() ?? "";
    // The guidance the model needs: read recent posts, pair them with the
    // next plot steps, and suggest nudges -- never decide for the players.
    expect(description).toContain("recent");
    expect(description).toContain("plot steps");
    expect(description).toContain("nudge");
    expect(description).toContain("never decide for the players");
  });

  it("returns the channel's latest posts oldest first, with who spoke, capped", async () => {
    const { parsed, calls, authorization } = await recentPostsResult({
      channelId: CHANNEL_IC_A,
      count: 3,
    });

    // The newest three, handed to the model oldest first.
    const posts = parsed.posts as Array<{ speaker: string; text: string }>;
    expect(posts.map((post) => post.text)).toEqual([
      "Tollen asks what she is paying with.",
      "Brb, putting the kettle on.",
      "Secret: the bell is a trap.",
    ]);
    expect(parsed.count).toBe(3);

    // Who spoke: the character voice, the NPC voice with the GM mark, and
    // the neutral labels -- never an account name.
    expect(posts[0].speaker).toBe("Tollen the ferryman (GM)");
    expect(posts[1].speaker).toBe("Player 2");
    expect(posts[2].speaker).toBe("GM");
    expect(posts[0]).not.toHaveProperty("author_id");

    // The read is newest first with the cap, and the tool reverses it.
    const [read] = postReads(calls);
    const url = new URL(read.url);
    expect(url.searchParams.get("channel_id")).toBe(`eq.${CHANNEL_IC_A}`);
    expect(url.searchParams.get("order")).toBe("created_at.desc");
    expect(url.searchParams.get("limit")).toBe("3");
    // The GM's own token, never the server key.
    for (const call of [...channelReads(calls), ...postReads(calls)]) {
      expect(call.authorization).toBe(authorization);
      expect(call.apikey).toBe("anon-key");
      expect(call.authorization).not.toContain(API_KEY);
    }
  });

  it("includes GM-only posts for the GM and skips posts with nothing to read", async () => {
    const tables = defaultTables();
    // A deleted post keeps its row with the text cleared (#27): the model
    // never sees an empty line for it.
    tables.chat_posts = [
      ...tables.chat_posts,
      {
        id: "p7",
        channel_id: CHANNEL_IC_A,
        author_id: PLAYER_ONE,
        speaker_character_id: KIRA_ID,
        speaker_npc_id: null,
        text: "",
        created_at: "2026-12-02T00:00:07Z",
        gms_only: false,
      },
    ];
    const fake = makeFake({
      tables,
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "get_recent_posts",
              arguments: JSON.stringify({ channelId: CHANNEL_IC_A, count: 10 }),
            },
          ],
        },
        { chunks: ["ok"] },
      ],
    });
    await runChat(fake, "What are the players up to?");

    const parsed = JSON.parse(toolResultsOf(fake.modelCalls()[1])[0]) as {
      count: number;
      posts: Array<{ text: string; gmOnly?: boolean }>;
    };
    const gmOnly = parsed.posts.find((post) => post.text === "Secret: the bell is a trap.");
    expect(gmOnly?.gmOnly).toBe(true);
    expect(parsed.posts.every((post) => post.text.trim().length > 0)).toBe(true);
    expect(parsed.posts).toHaveLength(5);
    expect(parsed.count).toBe(5);
  });

  it("caps the count at its maximum", async () => {
    const { calls } = await recentPostsResult({ channelId: CHANNEL_IC_A, count: 500 });
    const [read] = postReads(calls);
    expect(new URL(read.url).searchParams.get("limit")).toBe("50");
  });

  it("returns nothing for a channel of another campaign, and reads no posts", async () => {
    const { parsed, text, calls } = await recentPostsResult({ channelId: CHANNEL_B });

    expect(parsed.found).toBe(false);
    expect(text).not.toContain("private plan");
    expect(text.toLowerCase()).toContain("no channel of this campaign");
    // Another campaign's channel is refused before any post is read.
    expect(postReads(calls)).toHaveLength(0);
  });

  it("lists this campaign's channels when no channel id is given", async () => {
    const { parsed, text } = await recentPostsResult({});

    const channels = parsed.channels as Array<{ id: string; name: string; kind: string }>;
    expect(channels.map((channel) => channel.id)).toEqual([CHANNEL_IC_A, CHANNEL_OOC_A]);
    expect(channels.map((channel) => channel.name)).toEqual(["In character", "Out of character"]);
    // The other campaign's channel never appears.
    expect(text).not.toContain(CHANNEL_B);
  });

  it("answers a channel id that is not a uuid with an error result", async () => {
    const { parsed } = await recentPostsResult({ channelId: "the tavern" });
    expect(String(parsed.error)).toContain("channelId");
  });
});
