/**
 * Server tests for the GM assistant's plot steps and random tables
 * (ticket #404, spec #251): the model reads the campaign world's plot
 * steps itself, in order with their done flags, reads a random table's
 * rows and ranges, and rolls the table's die for prep — the roll
 * reaching only the model, never posted to chat.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch, through the shared harness in testHarness.ts (the one
 * copy; this file keeps only its own tables and item ids). The fake
 * database answers PostgREST filters over its rows, so a read that
 * forgot the world filter would return another world's rows and fail
 * here. What this catches: the steps in order with done flags, the
 * table's rows and ranges, a seeded roll landing on the matching row,
 * the GM seeing tables not shared with players, scoping to this
 * campaign's world, and that a roll writes no chat post. What it
 * misses (covered by the live tests): real row-level security and the
 * real upstream.
 */
import { describe, expect, it, vi } from "vitest";

import {
  CAMPAIGN_A,
  CONVERSATION_ID,
  GM_ID,
  WORLD_A,
  makeFake as makeHarnessFake,
  runChat,
  toolResultsOf,
  type Row,
  type ScriptedReply,
} from "./testHarness";

const WORLD_B = "44444444-4444-4444-8444-bbbbbbbbbbbb";
const TABLE_A = "99999999-9999-4999-8999-aaaaaaaaaaaa";
const TABLE_B = "99999999-9999-4999-8999-bbbbbbbbbbbb";
const TABLE_GAP = "99999999-9999-4999-8999-cccccccccccc";
const TABLE_D100 = "99999999-9999-4999-8999-dddddddddddd";
const TABLE_BAD = "99999999-9999-4999-8999-eeeeeeeeeeee";

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [
      { id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" },
      { id: "22222222-2222-4222-8222-bbbbbbbbbbbb", world_id: WORLD_B, ruleset_id: "classic" },
    ],
    campaign_members: [
      { campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" },
      { campaign_id: "22222222-2222-4222-8222-bbbbbbbbbbbb", user_id: GM_ID, role: "gm" },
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
    // Stored out of order on purpose: the tool must return them in
    // sort_order, not in storage order.
    world_plot_steps: [
      {
        id: "p2",
        world_id: WORLD_A,
        title: "Mira's debt comes due",
        summary: "The harbourmaster calls in her marker.",
        details: "GM only: she plans to pay with the bell.",
        sort_order: 1,
        done: false,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "p0",
        world_id: WORLD_A,
        title: "The ferry frays",
        summary: "Rope and tempers shorten.",
        details: "GM only: the fraying is sabotage.",
        sort_order: 0,
        done: true,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "p1",
        world_id: WORLD_A,
        title: "The drowned bell rings",
        summary: "Every boat answers it.",
        details: "GM only: it is not the bell.",
        sort_order: 2,
        done: false,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "p-other",
        world_id: WORLD_B,
        title: "The other world's step",
        summary: "Nothing to do with this campaign.",
        details: "GM only: other world.",
        sort_order: 0,
        done: false,
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
    ],
    world_random_tables: [
      {
        id: TABLE_A,
        world_id: WORLD_A,
        name: "Firth encounters",
        // Not shared with players: the GM must still see and roll it.
        shared_with_players: false,
        die_size: 6,
        rows: [
          { low: 1, high: 2, result: "A gull steals the bait" },
          { low: 3, high: 4, result: "A rival ferry appears" },
          { low: 5, high: 6, result: "The fog lifts" },
        ],
        created_at: "2027-01-01T00:00:00Z",
        updated_at: "2027-01-01T00:00:00Z",
      },
      {
        id: TABLE_B,
        world_id: WORLD_B,
        name: "The other world's table",
        shared_with_players: true,
        die_size: 6,
        rows: [{ low: 1, high: 6, result: "Nothing here" }],
        created_at: "2027-01-02T00:00:00Z",
        updated_at: "2027-01-02T00:00:00Z",
      },
      {
        // A gap at 3: the shared range check refuses this table.
        id: TABLE_GAP,
        world_id: WORLD_A,
        name: "Broken omens",
        shared_with_players: true,
        die_size: 6,
        rows: [
          { low: 1, high: 2, result: "A small omen" },
          { low: 4, high: 6, result: "A great omen" },
        ],
        created_at: "2027-01-03T00:00:00Z",
        updated_at: "2027-01-03T00:00:00Z",
      },
      {
        // No die size set: the default d100.
        id: TABLE_D100,
        world_id: WORLD_A,
        name: "Wide omens",
        shared_with_players: true,
        die_size: null,
        rows: [
          { low: 1, high: 50, result: "A small omen" },
          { low: 51, high: 100, result: "A great omen" },
        ],
        created_at: "2027-01-04T00:00:00Z",
        updated_at: "2027-01-04T00:00:00Z",
      },
      {
        // Misshapen rows (a string low): the shared row guard refuses them.
        id: TABLE_BAD,
        world_id: WORLD_A,
        name: "Misshapen omens",
        shared_with_players: true,
        die_size: 6,
        rows: [{ low: "1", high: 6, result: "Not a number" }],
        created_at: "2027-01-05T00:00:00Z",
        updated_at: "2027-01-05T00:00:00Z",
      },
    ],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
    assistant_settings: [],
    assistant_messages: [],
    chat_posts: [],
    chat_rolls: [],
  };
}

function makeFake(options: { tables?: Record<string, Row[]>; replies: ScriptedReply[] }) {
  return makeHarnessFake({ tables: options.tables ?? defaultTables(), replies: options.replies });
}

describe("gm assistant plot steps and random tables", () => {
  it("plot steps reach the model in order with done flags", async () => {
    const fake = makeFake({
      replies: [
        { toolCalls: [{ id: "c1", name: "list_plot_steps", arguments: "{}" }] },
        { chunks: ["Here is where the story stands."] },
      ],
    });
    const { authorization } = await runChat(fake, "Where does the story stand?");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const result = toolResultsOf(modelCalls[1]).join("\n");
    // In sort_order, not storage order, each with its done flag and
    // GM-only details.
    const first = result.indexOf("The ferry frays");
    const second = result.indexOf("Mira's debt comes due");
    const third = result.indexOf("The drowned bell rings");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    expect(result).toContain('"done":true');
    expect(result).toContain('"done":false');
    expect(result).toContain("GM only: the fraying is sabotage.");
    // Nothing from the other world.
    expect(result).not.toContain("The other world's step");

    // The read carried the GM's JWT and named this campaign's world.
    const read = fake.calls.find((call) => call.url.includes("/rest/v1/world_plot_steps?"));
    expect(read).toBeDefined();
    expect(read?.authorization).toBe(authorization);
    expect(new URL(read?.url ?? "http://x").searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
  });

  it("a random table's rows and ranges reach the model, and the GM sees tables not shared with players", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "get_random_table", arguments: "{}" },
            { id: "c2", name: "get_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
            { id: "c3", name: "get_random_table", arguments: JSON.stringify({ id: TABLE_B }) },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    const { authorization } = await runChat(fake, "What could happen on the firth?");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const results = toolResultsOf(modelCalls[1]);
    expect(results).toHaveLength(3);
    const [list, own, other] = results;
    // The list names this world's tables, including one not shared with
    // players (the shared filter is a player-only rule), and never the
    // other world's.
    expect(list).toContain("Firth encounters");
    expect(list).toContain(TABLE_A);
    expect(list).not.toContain("The other world's table");
    // The get returns the table's rows and ranges.
    expect(own).toContain("Firth encounters");
    expect(own).toContain("A gull steals the bait");
    expect(own).toContain("A rival ferry appears");
    expect(own).toContain("The fog lifts");
    expect(own).toContain('"low":1');
    expect(own).toContain('"high":2');
    expect(own).toContain('"die_size":6');
    // The other world's table id reads as not found.
    expect(other.toLowerCase()).toContain("not found");
    expect(other).not.toContain("Nothing here");

    // Every random-table read named this campaign's world and carried
    // the GM's JWT.
    const reads = fake.calls.filter((call) => call.url.includes("/rest/v1/world_random_tables?"));
    expect(reads.length).toBeGreaterThanOrEqual(3);
    for (const call of reads) {
      expect(call.authorization).toBe(authorization);
      expect(new URL(call.url).searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
    }
  });

  it("a seeded roll returns the matching row", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
            ],
          },
          { chunks: ["The firth answers."] },
        ],
      });
      const { authorization } = await runChat(fake, "Roll on the firth encounters table");

      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      // 0.5 on a d6 rolls 4, which lands on the 3-4 row.
      expect(result).toContain('"roll":4');
      expect(result).toContain('"die":6');
      expect(result).toContain("A rival ferry appears");
      expect(result).toContain("Firth encounters");
      expect(result).toContain('"low":3');
      expect(result).toContain('"high":4');

      // The roll's read named this campaign's world and carried the GM's JWT.
      const read = fake.calls.find((call) => call.url.includes("/rest/v1/world_random_tables?"));
      expect(read?.authorization).toBe(authorization);
      expect(new URL(read?.url ?? "http://x").searchParams.get("world_id")).toBe(`eq.${WORLD_A}`);
    } finally {
      random.mockRestore();
    }
  });

  it("a roll writes no chat post", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.99);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
            ],
          },
          { chunks: ["Rolled."] },
        ],
      });
      await runChat(fake, "Roll for an encounter");

      // The roll happened (0.99 on a d6 rolls 6, the 5-6 row) ...
      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      expect(result).toContain('"roll":6');
      expect(result).toContain("The fog lifts");
      // ... and nothing was posted to the campaign's chat.
      const chatWrites = fake.calls.filter(
        (call) =>
          call.method === "POST" &&
          (call.url.includes("/rest/v1/chat_posts") || call.url.includes("/rest/v1/chat_rolls")),
      );
      expect(chatWrites).toEqual([]);
    } finally {
      random.mockRestore();
    }
  });

  it("answers bad arguments and another world's table id with an error result and keeps going", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "list_plot_steps", arguments: "{not json" },
            { id: "c2", name: "get_random_table", arguments: JSON.stringify({ id: "not-a-uuid" }) },
            { id: "c3", name: "roll_random_table", arguments: JSON.stringify({}) },
            { id: "c4", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_B }) },
          ],
        },
        { chunks: ["Sorry."] },
      ],
    });
    const { text } = await runChat(fake, "Roll things");
    expect(text).toBe("Sorry.");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const results = toolResultsOf(modelCalls[1]);
    expect(results).toHaveLength(4);
    // Malformed arguments, a bad id and a missing id answer with an
    // error result and the loop keeps going.
    for (const result of results.slice(0, 3)) expect(result.toLowerCase()).toContain("error");
    // The other world's table reads as not found, none of its rows.
    expect(results[3].toLowerCase()).toContain("not found");
    expect(results[3]).not.toContain("Nothing here");
  });

  it("refuses to roll a table whose ranges have a gap, naming the problem", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_GAP }) },
            ],
          },
          { chunks: ["Cannot roll that."] },
        ],
      });
      await runChat(fake, "Roll on the broken omens");

      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      expect(result.toLowerCase()).toContain("error");
      expect(result).toContain("Gap in ranges");
      expect(result).not.toContain('"roll"');
    } finally {
      random.mockRestore();
    }
  });

  it("rolls the default d100 when the table sets no die size", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.75);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_D100 }) },
            ],
          },
          { chunks: ["The omens answer."] },
        ],
      });
      await runChat(fake, "Roll on the wide omens");

      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      // 0.75 on the default d100 rolls 76, inside the 51-100 row.
      expect(result).toContain('"die":100');
      expect(result).toContain('"roll":76');
      expect(result).toContain("A great omen");
    } finally {
      random.mockRestore();
    }
  });

  it("refuses to roll a table whose rows are misshapen", async () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const fake = makeFake({
        replies: [
          {
            toolCalls: [
              { id: "c1", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_BAD }) },
            ],
          },
          { chunks: ["Cannot roll that."] },
        ],
      });
      await runChat(fake, "Roll on the misshapen omens");

      const modelCalls = fake.modelCalls();
      expect(modelCalls).toHaveLength(2);
      const result = toolResultsOf(modelCalls[1]).join("\n");
      expect(result.toLowerCase()).toContain("error");
      expect(result).toContain("not shaped like random table rows");
      expect(result).not.toContain('"roll"');
    } finally {
      random.mockRestore();
    }
  });

  it("answers all three tools with 'no world linked' for a campaign with no world", async () => {
    const tables = defaultTables();
    tables.campaigns = [
      { id: CAMPAIGN_A, world_id: null, ruleset_id: "classic" },
      tables.campaigns[1],
    ];
    const fake = makeFake({
      tables,
      replies: [
        {
          toolCalls: [
            { id: "c1", name: "list_plot_steps", arguments: "{}" },
            { id: "c2", name: "get_random_table", arguments: "{}" },
            { id: "c3", name: "roll_random_table", arguments: JSON.stringify({ id: TABLE_A }) },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    await runChat(fake, "What is happening?");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    const results = toolResultsOf(modelCalls[1]);
    expect(results).toHaveLength(3);
    for (const result of results) expect(result.toLowerCase()).toContain("no world linked");
    // No world table was queried at all.
    expect(
      fake.calls.some(
        (call) =>
          call.url.includes("/rest/v1/world_plot_steps?") ||
          call.url.includes("/rest/v1/world_random_tables?"),
      ),
    ).toBe(false);
  });
});
