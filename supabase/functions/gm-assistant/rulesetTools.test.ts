/**
 * Server tests for the GM assistant's ruleset lookup tools (ticket #405,
 * spec #251): the model searches the campaign's ruleset moves and oracle
 * tables by name, reads one move's text or one oracle table's rows, and
 * rolls an oracle table for prep — for the GM's eyes only, never posted
 * to chat. The content comes from the campaign's ruleset (decision
 * #416): built-in rulesets are fetched from the (faked) web container,
 * user rulesets are read from the catalogue table.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads, the web-container fetches and the stand-in
 * model going through one injected fetch, through the shared harness in
 * testHarness.ts (the one copy; this file keeps only its own tables,
 * ruleset fixtures and item ids). The fake web container answers the
 * built-in ruleset JSON path, so a fetch that went anywhere else would
 * fail here. What this catches: the move search and get returning the
 * move from a built-in ruleset, a user ruleset's content read from the
 * catalogue table, an oracle table's rows reaching the model, a seeded
 * roll landing on the matching row, and that a roll writes no chat post.
 * What it misses (covered by the live tests): real row-level security
 * and the real upstream.
 */
import { describe, expect, it, vi } from "vitest";

import {
  CAMPAIGN_A,
  CONVERSATION_ID,
  GM_ID,
  WORLD_A,
  makeFake as makeHarnessFake,
  toolResultsOf,
  type Recorded,
  type Row,
  type ScriptedReply,
} from "./testHarness";
import { createGmAssistantHandler } from "./handler";
import { chatRequest, replyText, baseEnv } from "./testHarness";

// -- Fixtures -----------------------------------------------------------------

/** A minimal built-in ruleset package: one move category with one move, one oracle collection with one table. */
const BUILTIN_RULESET_JSON = {
  _id: "classic",
  type: "ruleset",
  datasworn_version: "0.3.0",
  title: "Ironsworn",
  moves: {
    "move_category:classic/core": {
      _id: "move_category:classic/core",
      name: "Core Moves",
      type: "move_category",
      contents: {
        "move:classic/core/face_danger": {
          _id: "move:classic/core/face_danger",
          name: "Face Danger",
          text: "When you attempt something risky or react to an imminent threat, roll +edge.",
          type: "move",
          roll_type: "action_roll",
        },
      },
      collections: {},
    },
  },
  oracles: {
    "oracle_collection:classic/core": {
      _id: "oracle_collection:classic/core",
      name: "Core Oracles",
      type: "oracle_collection",
      oracle_type: "tables",
      contents: {
        "oracle_rollable:classic/core/action": {
          _id: "oracle_rollable:classic/core/action",
          name: "Action",
          type: "oracle_rollable",
          oracle_type: "table_text",
          dice: "1d100",
          rows: [
            { roll: { min: 1, max: 50 }, text: "Wither and fade" },
            { roll: { min: 51, max: 100 }, text: "Thrive and prosper" },
          ],
          column_labels: { roll: "Roll", text: "Result" },
        },
      },
      collections: {},
    },
  },
  assets: {},
};

/** A user ruleset's content as stored in the catalogue table's content column. */
const USER_RULESET_CONTENT = {
  _id: "user-ruleset-1",
  type: "ruleset",
  datasworn_version: "0.3.0",
  title: "My Homebrew",
  moves: {
    "move_category:homebrew/core": {
      _id: "move_category:homebrew/core",
      name: "Homebrew Moves",
      type: "move_category",
      contents: {
        "move:homebrew/core/custom_move": {
          _id: "move:homebrew/core/custom_move",
          name: "Custom Move",
          text: "When you do the custom thing, roll +heart.",
          type: "move",
          roll_type: "action_roll",
        },
      },
      collections: {},
    },
  },
  oracles: {
    "oracle_collection:homebrew/core": {
      _id: "oracle_collection:homebrew/core",
      name: "Homebrew Oracles",
      type: "oracle_collection",
      oracle_type: "tables",
      contents: {
        "oracle_rollable:homebrew/core/custom_oracle": {
          _id: "oracle_rollable:homebrew/core/custom_oracle",
          name: "Custom Oracle",
          type: "oracle_rollable",
          oracle_type: "table_text",
          dice: "1d6",
          rows: [
            { roll: { min: 1, max: 3 }, text: "Small outcome" },
            { roll: { min: 4, max: 6 }, text: "Big outcome" },
          ],
          column_labels: { roll: "Roll", text: "Result" },
        },
      },
      collections: {},
    },
  },
  assets: {},
};

const USER_RULESET_ID = "99999999-9999-4999-8999-aaaaaaaaaaaa";
const MOUNTED_RULESET_ID = "frontier";

/** A config-file (mounted) ruleset package, served from the web container. */
const MOUNTED_RULESET_JSON = {
  _id: "frontier",
  type: "ruleset",
  datasworn_version: "0.3.0",
  title: "Frontier",
  moves: {
    "move_category:frontier/core": {
      _id: "move_category:frontier/core",
      name: "Frontier Moves",
      type: "move_category",
      contents: {
        "move:frontier/core/survey": {
          _id: "move:frontier/core/survey",
          name: "Survey the Expanse",
          text: "When you chart unknown space, roll +wits.",
          type: "move",
          roll_type: "action_roll",
        },
      },
      collections: {},
    },
  },
  oracles: {
    "oracle_collection:frontier/core": {
      _id: "oracle_collection:frontier/core",
      name: "Frontier Oracles",
      type: "oracle_collection",
      oracle_type: "tables",
      contents: {
        "oracle_rollable:frontier/core/discovery": {
          _id: "oracle_rollable:frontier/core/discovery",
          name: "Discovery",
          type: "oracle_rollable",
          oracle_type: "table_text",
          dice: "1d100",
          rows: [
            { roll: { min: 1, max: 50 }, text: "Empty void" },
            { roll: { min: 51, max: 100 }, text: "Rich world" },
          ],
          column_labels: { roll: "Roll", text: "Result" },
        },
      },
      collections: {},
    },
  },
  assets: {},
};

/** The manifest the web container serves for config-file rulesets. */
const MOUNTED_MANIFEST_JSON = {
  version: 1,
  ruleset: {
    id: MOUNTED_RULESET_ID,
    path: "/config/rulesets/frontier.json",
    name: "Frontier",
    type: "ruleset",
  },
  expansions: [],
};

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
    ],
    rulesets: [
      { id: "classic", name: "Ironsworn", source: "builtin", content: null },
      {
        id: USER_RULESET_ID,
        name: "My Homebrew",
        source: "user",
        content: USER_RULESET_CONTENT,
      },
      {
        id: MOUNTED_RULESET_ID,
        name: "Frontier",
        source: "mounted",
        content: null,
      },
    ],
    world_npcs: [],
    world_npc_gm_details: [],
    world_locations: [],
    world_lore: [],
    world_notes: [],
    world_note_contents: [],
    campaign_notes: [],
    campaign_note_contents: [],
    world_plot_steps: [],
    world_random_tables: [],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
    assistant_settings: [],
    assistant_messages: [],
  };
}

/**
 * Builds a fake fetch that answers the web container's built-in ruleset
 * path and delegates everything else (PostgREST, the model) to the
 * shared harness fake.
 */
function makeFake(options: {
  tables?: Record<string, Row[]>;
  replies: ScriptedReply[];
  webContainerUrl?: string;
  builtinRulesetJson?: unknown;
  mountedManifestJson?: unknown;
}) {
  const harness = makeHarnessFake({
    tables: options.tables ?? defaultTables(),
    replies: options.replies,
  });
  const webBase = (options.webContainerUrl ?? "http://site:80").replace(/\/+$/, "");
  const builtinJson = options.builtinRulesetJson ?? BUILTIN_RULESET_JSON;
  const mountedManifestJson =
    options.mountedManifestJson ?? MOUNTED_MANIFEST_JSON;
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.startsWith(webBase)) {
      harness.calls.push({
        url,
        method: (init?.method ?? "GET").toUpperCase(),
        authorization: null,
        apikey: null,
        body: undefined,
      });
      if (url === `${webBase}/builtin-rulesets/classic.json`) {
        return Response.json(builtinJson);
      }
      if (url === `${webBase}/builtin-rulesets/starforged.json`) {
        return Response.json(builtinJson);
      }
      if (url === `${webBase}/config/rulesets/manifest.json`) {
        return Response.json(mountedManifestJson);
      }
      if (url === `${webBase}/config/rulesets/frontier.json`) {
        return Response.json(MOUNTED_RULESET_JSON);
      }
      return new Response("not found", { status: 404 });
    }
    return harness.fetchImpl(input, init);
  };
  return {
    fetchImpl,
    calls: harness.calls,
    modelCalls: harness.modelCalls,
  };
}

/** Runs a chat turn with the web container URL set in the env. */
async function runChatWithWeb(
  fake: ReturnType<typeof makeFake>,
  message: string,
  webContainerUrl = "http://site:80",
): Promise<{ authorization: string | null; text: string }> {
  const env = { ...baseEnv(), webContainerUrl };
  const handle = createGmAssistantHandler(env, fake.fetchImpl);
  const request = chatRequest(message);
  const authorization = request.headers.get("Authorization");
  const res = await handle(request);
  expect(res.status).toBe(200);
  return { authorization, text: replyText(await res.text()) };
}

function savedAssistantReplies(calls: Recorded[]): unknown[] {
  return calls
    .filter(
      (call) =>
        call.url.includes("assistant_messages") &&
        call.method === "POST" &&
        (call.body as { role?: string }).role === "assistant",
    )
    .map((call) => call.body);
}

function chatPosts(calls: Recorded[]): Recorded[] {
  return calls.filter(
    (call) =>
      call.url.includes("/rest/v1/") &&
      (call.url.includes("chat_posts") || call.url.includes("posts")) &&
      call.method === "POST",
  );
}

// -- Tests --------------------------------------------------------------------

describe("gm assistant ruleset tools (#405)", () => {
  it("lists the ruleset tools beside the other read tools", async () => {
    const fake = makeFake({ replies: [{ chunks: ["Hello"] }] });
    await runChatWithWeb(fake, "What moves do I have?");

    const [request] = fake.modelCalls();
    const names = (request.tools ?? []).map((tool) => tool.function.name);
    expect(names).toContain("search_ruleset");
    expect(names).toContain("get_ruleset_move");
    expect(names).toContain("get_ruleset_oracle");
    expect(names).toContain("roll_ruleset_oracle");
  });

  it("searches and gets a move from a built-in ruleset fetched from the web container", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "search_ruleset",
              arguments: JSON.stringify({ query: "face" }),
            },
          ],
        },
        {
          toolCalls: [
            {
              id: "c2",
              name: "get_ruleset_move",
              arguments: JSON.stringify({ id: "move:classic/core/face_danger" }),
            },
          ],
        },
        { chunks: ["Face Danger is a core move."] },
      ],
    });
    const { text } = await runChatWithWeb(fake, "Tell me about Face Danger");

    expect(text).toBe("Face Danger is a core move.");
    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(3);

    // The search result reaches the second model call.
    const searchResult = toolResultsOf(modelCalls[1]).join("\n");
    expect(searchResult).toContain("Face Danger");
    expect(searchResult).toContain("move:classic/core/face_danger");

    // The get result reaches the third: the move's full text.
    const getResult = toolResultsOf(modelCalls[2]).join("\n");
    expect(getResult).toContain("Face Danger");
    expect(getResult).toContain("roll +edge");

    // The built-in ruleset was fetched from the web container.
    const webFetches = fake.calls.filter((call) =>
      call.url.includes("/builtin-rulesets/"),
    );
    expect(webFetches.length).toBeGreaterThan(0);
    expect(webFetches[0].url).toContain("/builtin-rulesets/classic.json");
  });

  it("reads a user ruleset's content from the catalogue table", async () => {
    const tables = defaultTables();
    tables.campaigns = [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: USER_RULESET_ID },
    ];
    const fake = makeFake({
      tables,
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "search_ruleset",
              arguments: JSON.stringify({ query: "custom" }),
            },
          ],
        },
        {
          toolCalls: [
            {
              id: "c2",
              name: "get_ruleset_move",
              arguments: JSON.stringify({ id: "move:homebrew/core/custom_move" }),
            },
          ],
        },
        { chunks: ["Custom Move is your homebrew move."] },
      ],
    });
    const { text } = await runChatWithWeb(fake, "Tell me about my custom move");

    expect(text).toBe("Custom Move is your homebrew move.");
    const modelCalls = fake.modelCalls();

    // The search found the user ruleset's move.
    const searchResult = toolResultsOf(modelCalls[1]).join("\n");
    expect(searchResult).toContain("Custom Move");

    // The get returned the user ruleset's move text.
    const getResult = toolResultsOf(modelCalls[2]).join("\n");
    expect(getResult).toContain("roll +heart");

    // No web container fetch was needed: the content came from the table.
    const webFetches = fake.calls.filter((call) =>
      call.url.includes("/builtin-rulesets/"),
    );
    expect(webFetches).toHaveLength(0);

    // The catalogue table was read for the ruleset row.
    const rulesetReads = fake.calls.filter(
      (call) =>
        call.url.includes("/rest/v1/rulesets") && call.method === "GET",
    );
    expect(rulesetReads.length).toBeGreaterThan(0);
  });

  it("reads a config-file (mounted) ruleset from the web container via its manifest", async () => {
    const tables = defaultTables();
    tables.campaigns = [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: MOUNTED_RULESET_ID },
    ];
    const fake = makeFake({
      tables,
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "search_ruleset",
              arguments: JSON.stringify({ query: "survey" }),
            },
          ],
        },
        {
          toolCalls: [
            {
              id: "c2",
              name: "get_ruleset_move",
              arguments: JSON.stringify({ id: "move:frontier/core/survey" }),
            },
          ],
        },
        { chunks: ["Survey the Expanse is a Frontier move."] },
      ],
    });
    const { text } = await runChatWithWeb(fake, "Tell me about Survey");

    expect(text).toBe("Survey the Expanse is a Frontier move.");
    const modelCalls = fake.modelCalls();

    // The search found the mounted ruleset's move.
    const searchResult = toolResultsOf(modelCalls[1]).join("\n");
    expect(searchResult).toContain("Survey the Expanse");

    // The get returned the mounted ruleset's move text.
    const getResult = toolResultsOf(modelCalls[2]).join("\n");
    expect(getResult).toContain("roll +wits");

    // The manifest and the package were fetched from the web container.
    const webFetches = fake.calls.filter((call) =>
      call.url.includes("/config/rulesets/"),
    );
    expect(webFetches.length).toBeGreaterThanOrEqual(2);
    const urls = webFetches.map((call) => call.url);
    expect(urls.some((url) => url.includes("manifest.json"))).toBe(true);
    expect(urls.some((url) => url.includes("frontier.json"))).toBe(true);
  });

  it("gets an oracle table's rows and rolls it, posting nothing to chat", async () => {
    // Seed Math.random so the roll lands on a known row.
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.25);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              {
                id: "c1",
                name: "get_ruleset_oracle",
                arguments: JSON.stringify({
                  id: "oracle_rollable:classic/core/action",
                }),
              },
            ],
          },
          {
            toolCalls: [
              {
                id: "c2",
                name: "roll_ruleset_oracle",
                arguments: JSON.stringify({
                  id: "oracle_rollable:classic/core/action",
                }),
              },
            ],
          },
          { chunks: ["The oracle says: Wither and fade."] },
        ],
      });
      const { text } = await runChatWithWeb(fake, "Roll on the Action oracle");

      expect(text).toBe("The oracle says: Wither and fade.");
      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(3);

      // The get result carries the table's rows and ranges.
      const getResult = toolResultsOf(modelCalls[1]).join("\n");
      expect(getResult).toContain("Action");
      expect(getResult).toContain("Wither and fade");
      expect(getResult).toContain("Thrive and prosper");

      // The roll result carries the number and the matching row.
      // Math.random() = 0.25, die = 100, so roll = floor(0.25 * 100) + 1 = 26.
      // Row 1-50 covers 26, so the result is "Wither and fade".
      const rollResult = toolResultsOf(modelCalls[2]).join("\n");
      expect(rollResult).toContain("26");
      expect(rollResult).toContain("Wither and fade");

      // No chat post was written.
      expect(chatPosts(fake.calls)).toHaveLength(0);

      // Only the reply was saved to assistant_messages, not a chat post.
      const replies = savedAssistantReplies(fake.calls);
      expect(replies).toHaveLength(1);
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("answers with an error when the ruleset content cannot be loaded", async () => {
    // A campaign whose ruleset row is missing: the content cannot load.
    const tables = defaultTables();
    tables.rulesets = [];
    const fake = makeFake({
      tables,
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "search_ruleset",
              arguments: JSON.stringify({ query: "face" }),
            },
          ],
        },
        { chunks: ["Sorry, I could not look that up."] },
      ],
    });
    const { text } = await runChatWithWeb(fake, "What moves?");

    expect(text).toBe("Sorry, I could not look that up.");
    const result = toolResultsOf(fake.modelCalls()[1]).join("\n");
    expect(result.toLowerCase()).toContain("error");
    expect(result).toContain("ruleset");
  });

  it("answers bad tool arguments with an error result and keeps going", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "search_ruleset", arguments: "{not json" },
            {
              id: "c2",
              name: "get_ruleset_move",
              arguments: JSON.stringify({ id: "" }),
            },
            {
              id: "c3",
              name: "get_ruleset_move",
              arguments: JSON.stringify({ id: "nonexistent" }),
            },
          ],
        },
        { chunks: ["Sorry."] },
      ],
    });
    const { text } = await runChatWithWeb(fake, "Find things");
    expect(text).toBe("Sorry.");
    const results = toolResultsOf(fake.modelCalls()[1]);
    expect(results).toHaveLength(3);
    // Bad JSON and empty id are errors; an unknown id is "not found".
    expect(results[0].toLowerCase()).toContain("error");
    expect(results[1].toLowerCase()).toContain("error");
    expect(results[2].toLowerCase()).toContain("not found");
  });

  it("refuses a mounted manifest path that traverses out of the mount without fetching it (#1237)", async () => {
    const tables = defaultTables();
    tables.campaigns = [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: MOUNTED_RULESET_ID },
    ];
    const fake = makeFake({
      tables,
      mountedManifestJson: {
        version: 1,
        ruleset: {
          id: MOUNTED_RULESET_ID,
          path: "/config/rulesets/../x",
          name: "Frontier",
          type: "ruleset",
        },
        expansions: [],
      },
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "search_ruleset",
              arguments: JSON.stringify({ query: "survey" }),
            },
          ],
        },
        { chunks: ["Sorry, I could not look that up."] },
      ],
    });
    const { text } = await runChatWithWeb(fake, "Tell me about Survey");

    expect(text).toBe("Sorry, I could not look that up.");
    const result = toolResultsOf(fake.modelCalls()[1]).join("\n");
    expect(result.toLowerCase()).toContain("error");
    expect(result).toContain("ruleset");

    // The traversing path was refused at the check: only the manifest
    // itself was ever fetched, nothing outside the mount.
    const webFetches = fake.calls
      .filter((call) => call.url.includes("/config/rulesets/"))
      .map((call) => call.url);
    expect(webFetches).toEqual([
      "http://site:80/config/rulesets/manifest.json",
    ]);
  });
});
