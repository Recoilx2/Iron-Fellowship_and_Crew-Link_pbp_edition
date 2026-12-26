/**
 * Unit test for the fake assistant upstream's scripted tool calls
 * (ticket #319).
 *
 * Seam: the fake's HTTP boundary (POST /chat/completions in, streamed
 * SSE out), the same boundary the browser tests' stand-in model
 * scripts through. What this catches: a scripted tool call arrives as
 * OpenAI `tool_calls` deltas — name and id first, arguments fragmented
 * across deltas — so the builder server tests and browser tests can
 * feed one reply mixing text and tool calls. What it misses: a real
 * provider's exact fragmentation (the server gathers any pieces).
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "./fakeAssistantUpstream";

const FAKE_PORT = 4399;

let fake: FakeAssistantUpstream | null = null;

afterEach(async () => {
  await fake?.close();
  fake = null;
});

async function postChat(
  messages: Array<Record<string, unknown>> = [
    { role: "user", content: "Add a move" },
  ]
): Promise<Array<Record<string, unknown>>> {
  const port = new URL(fake!.containerUrl).port;
  const res = await fetch(`http://127.0.0.1:${port}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "live-chat-model",
      messages,
      stream: true,
    }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((payload) => payload !== "[DONE]")
    .map((payload) => JSON.parse(payload) as Record<string, unknown>);
}

interface ToolCallPiece {
  index?: unknown;
  id?: unknown;
  function?: { name?: unknown; arguments?: unknown };
}

function toolCallPieces(
  events: Array<Record<string, unknown>>,
): ToolCallPiece[] {
  const pieces: ToolCallPiece[] = [];
  for (const event of events) {
    const choices = event.choices as
      | Array<{ delta?: { tool_calls?: ToolCallPiece[] } }>
      | undefined;
    for (const piece of choices?.[0]?.delta?.tool_calls ?? []) {
      pieces.push(piece);
    }
  }
  return pieces;
}

describe("fake assistant upstream scripted tool calls (#319)", () => {
  it("sends a scripted tool call as tool_calls deltas after the text chunks", async () => {
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    const change = {
      kind: "move",
      operation: "add",
      targetId: "move:invented/combat/sneak",
      parentId: "move_category:invented/combat",
      object: {
        _id: "move:invented/combat/sneak",
        type: "move",
        name: "Sneak",
        text: "Avoid it.",
      },
    };
    fake.chunks = ["Adding a move."];
    fake.toolCalls = [{ arguments: change }];

    const events = await postChat();
    const first = events[0] as {
      choices?: Array<{ delta?: { content?: unknown } }>;
    };
    expect(first.choices?.[0]?.delta?.content).toBe("Adding a move.");
    // The text chunk precedes every tool_calls delta.
    const firstToolEvent = events.findIndex((event) =>
      JSON.stringify(event).includes("tool_calls"),
    );
    expect(firstToolEvent).toBeGreaterThan(0);

    const pieces = toolCallPieces(events);
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieces[0]).toMatchObject({
      index: 0,
      type: "function",
      function: { name: "propose_change" },
    });
    const joinedArguments = pieces
      .map((piece) => piece.function?.arguments)
      .filter((part): part is string => typeof part === "string")
      .join("");
    expect(JSON.parse(joinedArguments)).toEqual(change);
    // The request it arrived on is still recorded.
    expect(fake.receivedChats).toHaveLength(1);
  });

  it("sends two scripted tool calls under their own indexes", async () => {
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    fake.chunks = [];
    fake.toolCalls = [
      { arguments: { kind: "move", operation: "add", targetId: "move:a" } },
      { name: "propose_change", arguments: '{"kind":"stat"}' },
    ];

    const events = await postChat();
    const pieces = toolCallPieces(events);
    const byIndex = new Map<number, string>();
    for (const piece of pieces) {
      const index = piece.index as number;
      byIndex.set(index, (byIndex.get(index) ?? "") + (piece.function?.arguments ?? ""));
    }
    expect(JSON.parse(byIndex.get(0) ?? "")).toEqual({
      kind: "move",
      operation: "add",
      targetId: "move:a",
    });
    expect(JSON.parse(byIndex.get(1) ?? "")).toEqual({ kind: "stat" });
  });

  it("scripts a propose_playset_item call for a playset target (#378)", async () => {
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    const proposal = {
      kind: "npc",
      name: "Mara Fenwick",
      voice: "Low and unhurried.",
      notes: { public: "Guides ships in at dusk." },
    };
    fake.chunks = ["Here is Mara."];
    fake.toolCalls = [
      { name: "propose_playset_item", arguments: proposal },
    ];

    const events = await postChat();
    const pieces = toolCallPieces(events);
    expect(pieces[0]).toMatchObject({
      index: 0,
      type: "function",
      function: { name: "propose_playset_item" },
    });
    const joinedArguments = pieces
      .map((piece) => piece.function?.arguments)
      .filter((part): part is string => typeof part === "string")
      .join("");
    expect(JSON.parse(joinedArguments)).toEqual(proposal);
  });

  it("scripts random table, plot step and introduction playset proposals (#393)", async () => {
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    const proposals = [
      {
        kind: "random-table",
        name: "Weather Omens",
        dieSize: 6,
        rows: [
          { low: 1, high: 2, result: "Fog closes in." },
          { low: 3, high: 6, result: "The bell tolls." },
        ],
      },
      {
        kind: "plot-step",
        title: "Find the drowned bell",
        summary: "The party follows the tolling under the lake.",
      },
      {
        kind: "introduction",
        introduction: "# The Sunken Vale\n\nA drowned vale.",
      },
    ];
    fake.chunks = ["Here they are."];
    fake.toolCalls = proposals.map((proposal) => ({
      name: "propose_playset_item",
      arguments: proposal,
    }));

    const events = await postChat();
    const pieces = toolCallPieces(events);
    expect(
      pieces
        .filter((piece) => piece.function?.name)
        .map((piece) => piece.function?.name),
    ).toEqual([
      "propose_playset_item",
      "propose_playset_item",
      "propose_playset_item",
    ]);
    const byIndex = new Map<number, string>();
    for (const piece of pieces) {
      const index = (piece.index as number) ?? 0;
      byIndex.set(
        index,
        (byIndex.get(index) ?? "") + (piece.function?.arguments ?? ""),
      );
    }
    expect(proposals.map((_, index) => JSON.parse(byIndex.get(index) ?? ""))).toEqual(
      proposals,
    );
  });

  it("scripts a different reply per step of a tool loop (#326)", async () => {
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    fake.steps = [
      {
        chunks: [],
        toolCalls: [
          {
            name: "read_document",
            arguments: {
              documentId: "user-1/ruleset-1/long-rules.md",
              piece: 0,
            },
          },
        ],
      },
      { chunks: ["I read the piece."], toolCalls: [] },
    ];

    const first = await postChat();
    const firstPieces = toolCallPieces(first);
    expect(firstPieces[0]?.function?.name).toBe("read_document");

    // The tool loop's second call carries the tool result; the fake's
    // next scripted step answers it with plain text.
    const second = await postChat([
      { role: "user", content: "Summarise my rulebook" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call-0",
            type: "function",
            function: {
              name: "read_document",
              arguments:
                '{"documentId":"user-1/ruleset-1/long-rules.md","piece":0}',
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "call-0",
        content: '{"piece":0,"pieceCount":1,"text":"rules"}',
      },
    ]);
    const contents = second
      .map(
        (event) =>
          (
            event.choices as Array<{
              delta?: { content?: unknown };
            }>
          )?.[0]?.delta?.content
      )
      .filter((content): content is string => typeof content === "string");
    expect(contents).toEqual(["I read the piece."]);
    expect(toolCallPieces(second)).toEqual([]);
    expect(fake.receivedChats).toHaveLength(2);
  });
});
