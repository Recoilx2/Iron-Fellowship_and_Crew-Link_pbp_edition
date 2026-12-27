/**
 * Server tests for NPC voice in the GM assistant (ticket #403, spec
 * #251): the voice the GM recorded on a world NPC (ticket #360) reaches
 * the stand-in model wherever the assistant meets that NPC — a fetched
 * NPC's voice rides the get tool's result into the next model call, a
 * pinned NPC's voice is a line in the context sent to the model — and
 * the get tool's own description tells the model to write that NPC's
 * lines in that voice. An NPC with no voice sends no voice line
 * anywhere, empty or otherwise.
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out)
 * with the PostgREST reads and the stand-in model going through one
 * injected fetch, via the shared harness in testHarness.ts (this file
 * keeps its own tables and item ids), as in readTools.test.ts. The fake
 * database answers PostgREST filters over its rows, so a read that forgot the campaign or
 * world filter would return another campaign's rows and fail here. What
 * this catches: the voice text in the next model call, the voice line in
 * the pinned context message, the description guidance, and that a
 * voiceless NPC adds no empty line. What it misses (covered by the live
 * tests): real row-level security and the real upstream.
 */
import * as Y from "yjs";
import { describe, expect, it } from "vitest";

import {
  CAMPAIGN_A,
  CONVERSATION_ID,
  GM_ID,
  WORLD_A,
  makeFake as makeHarnessFake,
  runChat,
  toolResultsOf,
  type ModelCall,
  type Row,
  type ScriptedReply,
} from "./testHarness";

const NPC_VOICED = "55555555-5555-4555-8555-aaaaaaaaaaaa";
const NPC_PLAIN = "55555555-5555-4555-8555-cccccccccccc";
const VOICE_TEXT = "Speaks softly, ends every sentence with a question.";

function yjsB64(text: string): string {
  const doc = new Y.Doc();
  doc.getText("default").insert(0, text);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}

function defaultTables(): Record<string, Row[]> {
  return {
    campaigns: [{ id: CAMPAIGN_A, world_id: WORLD_A, ruleset_id: "classic" }],
    campaign_members: [{ campaign_id: CAMPAIGN_A, user_id: GM_ID, role: "gm" }],
    rulesets: [{ id: "classic", name: "Ironsworn" }],
    world_npcs: [
      {
        id: NPC_VOICED,
        world_id: WORLD_A,
        name: "Mira Vale",
        pronouns: "she/her",
        species: "human",
        voice: VOICE_TEXT,
        rank: null,
        callsign: null,
      },
      {
        id: NPC_PLAIN,
        world_id: WORLD_A,
        name: "Brokk Stonehand",
        pronouns: "he/him",
        species: null,
        voice: null,
        rank: null,
        callsign: null,
      },
    ],
    world_npc_gm_details: [],
    world_locations: [],
    world_lore: [],
    world_notes: [
      { id: "n-voiced", world_id: WORLD_A, npc_id: NPC_VOICED, gm_only: false },
      { id: "n-plain", world_id: WORLD_A, npc_id: NPC_PLAIN, gm_only: false },
    ],
    world_note_contents: [
      { note_id: "n-voiced", content: yjsB64("She ferries travellers across the firth.") },
      { note_id: "n-plain", content: yjsB64("Deaf as a post.") },
    ],
    campaign_notes: [],
    campaign_note_contents: [],
    assistant_conversations: [{ id: CONVERSATION_ID, campaign_id: CAMPAIGN_A }],
    assistant_settings: [],
    assistant_messages: [],
  };
}

function makeFake(options: { tables?: Record<string, Row[]>; replies: ScriptedReply[] }) {
  return makeHarnessFake({ tables: options.tables ?? defaultTables(), replies: options.replies });
}

function pinnedContextOf(modelCall: ModelCall): string {
  const pinned = modelCall.messages.find((message) =>
    message.content.startsWith("Campaign context chosen by the GM"),
  );
  return pinned?.content ?? "";
}

function tablesPinning(npcId: string): Record<string, Row[]> {
  const tables = defaultTables();
  tables.assistant_settings = [
    {
      campaign_id: CAMPAIGN_A,
      gm_id: GM_ID,
      model: null,
      context: {
        includeOutline: false,
        lore: [],
        npcs: [{ id: npcId, includeGmParts: false }],
        locations: [],
        notes: [],
        channels: [],
      },
    },
  ];
  return tables;
}

describe("gm assistant NPC voice", () => {
  it("a fetched NPC's voice reaches the next model call", async () => {
    const fake = makeFake({
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "get_campaign_item",
              arguments: JSON.stringify({ kind: "npc", id: NPC_VOICED }),
            },
          ],
        },
        { chunks: ["Mira Vale is a ferrywoman."] },
      ],
    });
    await runChat(fake, "Tell me about Mira");

    const modelCalls = fake.modelCalls();
    expect(modelCalls).toHaveLength(2);
    // The get result, carrying the NPC's recorded voice, is in the next
    // model call's messages.
    const results = toolResultsOf(modelCalls[1]).join("\n");
    expect(results).toContain("Mira Vale");
    expect(results).toContain(VOICE_TEXT);
  });

  it("a pinned NPC's voice is in the context sent to the model", async () => {
    const fake = makeFake({
      tables: tablesPinning(NPC_VOICED),
      replies: [{ chunks: ["ok"] }],
    });
    await runChat(fake, "What does Mira want?");

    const [request] = fake.modelCalls();
    const pinned = pinnedContextOf(request);
    expect(pinned).toContain("NPC: Mira Vale");
    expect(pinned).toContain(`Voice: ${VOICE_TEXT}`);
    expect(pinned).toContain("She ferries travellers across the firth.");
  });

  it("an NPC without a voice sends no voice line", async () => {
    // Pinned: the NPC's section is there (its note text proves it), but
    // no voice line, empty or otherwise.
    const pinnedFake = makeFake({
      tables: tablesPinning(NPC_PLAIN),
      replies: [{ chunks: ["ok"] }],
    });
    await runChat(pinnedFake, "What does Brokk want?");

    const pinned = pinnedContextOf(pinnedFake.modelCalls()[0]);
    expect(pinned).toContain("NPC: Brokk Stonehand");
    expect(pinned).toContain("Deaf as a post.");
    expect(pinned).not.toMatch(/voice/i);

    // Fetched: the get result names the NPC and carries no voice.
    const fetchedFake = makeFake({
      replies: [
        {
          toolCalls: [
            {
              id: "c1",
              name: "get_campaign_item",
              arguments: JSON.stringify({ kind: "npc", id: NPC_PLAIN }),
            },
          ],
        },
        { chunks: ["done"] },
      ],
    });
    await runChat(fetchedFake, "Tell me about Brokk");

    const results = toolResultsOf(fetchedFake.modelCalls()[1]).join("\n");
    expect(results).toContain("Brokk Stonehand");
    expect(results).not.toMatch(/voice/i);
  });

  it("the get tool's description tells the model to write an NPC's lines in its voice", async () => {
    const fake = makeFake({ replies: [{ chunks: ["Hello"] }] });
    await runChat(fake, "Who is Mira?");

    const [request] = fake.modelCalls();
    const getTool = (request.tools ?? []).find(
      (tool) => tool.function.name === "get_campaign_item",
    );
    expect(getTool).toBeDefined();
    expect(getTool?.function.description).toMatch(/voice/i);
    expect(getTool?.function.description).toMatch(/write/i);
  });
});
