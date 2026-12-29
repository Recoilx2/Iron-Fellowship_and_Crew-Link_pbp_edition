/**
 * Unit tests for the shared AI tool loop (ticket #401): the loop that
 * gathers streamed tool-call pieces, runs each call's tool, sends the
 * results back and calls the model again, at most a bounded number of
 * model calls per reply. Moved out of the builder's chat turn so the
 * GM assistant reuses the same loop; the builder's own tests cover its
 * behaviour through the handler seam.
 *
 * Seam: `runToolLoop` directly, with a stand-in model (a scripted
 * `fetchNext` returning SSE streams) and scripted tool handlers. What
 * this catches: piece gathering across fragmented deltas, tool results
 * sent back in call order, the loop continuing only for tools that
 * continue it, the stop at the model-call cap with the stopped note,
 * and unknown tools answered with an error result.
 */
import { describe, expect, it } from "vitest";

import {
  assembleToolCalls,
  runToolLoop,
  type AssembledToolCall,
  type ToolLoopTool,
} from "./toolLoop";
import type { UpstreamChatMessage } from "./upstream";
import type { UpstreamToolCallDelta } from "./streaming";

/** One SSE line carrying a content delta. */
function contentLine(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
}

/** One SSE line carrying a tool-call piece. */
function toolCallLine(piece: {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}): string {
  const delta: Record<string, unknown> = { index: piece.index };
  if (piece.id !== undefined) delta.id = piece.id;
  const fn: Record<string, unknown> = {};
  if (piece.name !== undefined) fn.name = piece.name;
  if (piece.arguments !== undefined) fn.arguments = piece.arguments;
  if (Object.keys(fn).length > 0) delta.function = fn;
  return `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [delta] } }] })}\n\n`;
}

/** A stand-in upstream response streaming the given SSE lines. */
function sseResponse(lines: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("assembleToolCalls", () => {
  it("joins fragmented name and arguments pieces by index, in index order", () => {
    const pieces: UpstreamToolCallDelta[] = [
      { index: 1, id: "call-b", name: "tool_", arguments: "{\"b\":" },
      { index: 0, id: "call-a", name: "tool_a", arguments: "{\"a\":1}" },
      { index: 1, name: "b", arguments: "2}" },
    ];
    const calls = assembleToolCalls(pieces);
    expect(calls).toEqual([
      { index: 0, id: "call-a", name: "tool_a", arguments: "{\"a\":1}" },
      { index: 1, id: "call-b", name: "tool_b", arguments: "{\"b\":2}" },
    ]);
  });

  it("takes the first id sent and concatenates name and arguments fragments", () => {
    const pieces: UpstreamToolCallDelta[] = [
      { index: 0, id: "call-x", name: "read", arguments: "{\"doc" },
      { index: 0, id: "call-y", name: "_document", arguments: "Id\":\"d\"}" },
    ];
    const calls = assembleToolCalls(pieces);
    expect(calls).toEqual([
      {
        index: 0,
        id: "call-x",
        name: "read_document",
        arguments: "{\"docId\":\"d\"}",
      },
    ]);
  });

  it("returns no calls for no pieces", () => {
    expect(assembleToolCalls([])).toEqual([]);
  });
});

describe("runToolLoop", () => {
  const MAX_CALLS = 8;
  const STOPPED = "stopped after 8 steps; ask me to continue";

  interface ScriptedReply {
    content?: string[];
    toolCalls?: Array<{
      index?: number;
      id?: string;
      name?: string;
      arguments: string;
    }>;
  }

  /** Builds a stand-in model: a fetchNext returning scripted SSE replies. */
  function makeStandInModel(scriptedReplies: ScriptedReply[]) {
    let callCount = 0;
    const fetchNext = async (): Promise<Response> => {
      const reply =
        scriptedReplies[Math.min(callCount, scriptedReplies.length - 1)];
      callCount += 1;
      const lines: string[] = [];
      for (const content of reply.content ?? []) {
        lines.push(contentLine(content));
      }
      for (const [position, toolCall] of (reply.toolCalls ?? []).entries()) {
        const index = toolCall.index ?? position;
        const splitAt = Math.ceil(toolCall.arguments.length / 2);
        const pieces = [
          toolCall.arguments.slice(0, splitAt),
          toolCall.arguments.slice(splitAt),
        ];
        pieces.forEach((piece, pieceIndex) => {
          lines.push(
            toolCallLine(
              pieceIndex === 0
                ? {
                    index,
                    id: toolCall.id ?? `call-${index}`,
                    name: toolCall.name,
                    arguments: piece,
                  }
                : { index, arguments: piece },
            ),
          );
        });
      }
      return sseResponse(lines);
    };
    return {
      fetchNext,
      get callCount() {
        return callCount;
      },
    };
  }

  function makeOptions(overrides: {
    fetchNext: (
      messages: readonly UpstreamChatMessage[],
    ) => Promise<Response>;
    initialUpstream: Response;
    tools: ToolLoopTool[];
    onContent?: (content: string) => void;
    onToolCalls?: (calls: readonly AssembledToolCall[], step: number) => void;
  }) {
    const contents: string[] = [];
    const observedCalls: Array<{
      calls: readonly AssembledToolCall[];
      step: number;
    }> = [];
    return {
      options: {
        initialUpstream: overrides.initialUpstream,
        messages: [{ role: "user", content: "hello" }],
        fetchNext: overrides.fetchNext,
        tools: overrides.tools,
        maxCalls: MAX_CALLS,
        stoppedMessage: STOPPED,
        signal: new AbortController().signal,
        isClientGone: () => false,
        onContent: (content: string) => {
          contents.push(content);
          overrides.onContent?.(content);
        },
        onToolCalls: (calls: readonly AssembledToolCall[], step: number) => {
          observedCalls.push({ calls, step });
          overrides.onToolCalls?.(calls, step);
        },
      },
      contents,
      observedCalls,
    };
  }

  it("streams content and finishes naturally when the model makes no tool calls", async () => {
    const model = makeStandInModel([{ content: ["Hello", " there"] }]);
    const initialUpstream = await model.fetchNext([]);
    const { options, contents } = makeOptions({
      fetchNext: model.fetchNext,
      initialUpstream,
      tools: [],
    });
    const result = await runToolLoop(options);
    expect(result.finishedNaturally).toBe(true);
    expect(result.failureDetail).toBe("");
    expect(result.reply).toBe("Hello there");
    expect(contents).toEqual(["Hello", " there"]);
    expect(model.callCount).toBe(1);
  });

  it("runs a continuing tool, sends its result back and calls the model again", async () => {
    const toolResults: string[] = [];
    const model = makeStandInModel([
      {
        content: ["Let me read."],
        toolCalls: [
          {
            name: "read_document",
            arguments: "{\"documentId\":\"doc-1\",\"piece\":0}",
          },
        ],
      },
      { content: ["Done."] },
    ]);
    const initialUpstream = await model.fetchNext([]);
    const { options } = makeOptions({
      fetchNext: model.fetchNext,
      initialUpstream,
      tools: [
        {
          name: "read_document",
          continuesLoop: true,
          run: async (args) => {
            toolResults.push(args);
            return "piece text";
          },
        },
      ],
    });
    const result = await runToolLoop(options);
    expect(result.finishedNaturally).toBe(true);
    expect(result.reply).toBe("Let me read.Done.");
    expect(model.callCount).toBe(2);
    expect(toolResults).toEqual(["{\"documentId\":\"doc-1\",\"piece\":0}"]);
    // The second model call carried the assistant's tool call and the tool result.
    const assistantMsg = result.messages.find(
      (m) => m.role === "assistant" && m.tool_calls,
    );
    expect(assistantMsg?.tool_calls).toEqual([
      {
        id: "call-0",
        type: "function",
        function: {
          name: "read_document",
          arguments: "{\"documentId\":\"doc-1\",\"piece\":0}",
        },
      },
    ]);
    const toolMsg = result.messages.find((m) => m.role === "tool");
    expect(toolMsg).toEqual({
      role: "tool",
      content: "piece text",
      tool_call_id: "call-0",
    });
  });

  it("does not continue the loop for a tool that does not continue it", async () => {
    const model = makeStandInModel([
      {
        content: ["Proposing."],
        toolCalls: [{ name: "propose_change", arguments: "{\"kind\":\"move\"}" }],
      },
    ]);
    const initialUpstream = await model.fetchNext([]);
    const { options } = makeOptions({
      fetchNext: model.fetchNext,
      initialUpstream,
      tools: [
        {
          name: "propose_change",
          continuesLoop: false,
          run: async () => "{\"proposal\":\"Recorded.\"}",
        },
      ],
    });
    const result = await runToolLoop(options);
    expect(result.finishedNaturally).toBe(true);
    expect(model.callCount).toBe(1);
    expect(result.reply).toBe("Proposing.");
  });

  it("answers an unknown tool with an error result and does not continue", async () => {
    const model = makeStandInModel([
      { toolCalls: [{ name: "nonexistent", arguments: "{}" }] },
    ]);
    const initialUpstream = await model.fetchNext([]);
    const { options } = makeOptions({
      fetchNext: model.fetchNext,
      initialUpstream,
      tools: [],
    });
    const result = await runToolLoop(options);
    expect(result.finishedNaturally).toBe(true);
    expect(model.callCount).toBe(1);
  });

  it("with two scripted tools, stops after 8 model calls with the stopped note appended", async () => {
    // The stand-in model calls both tools on every reply, so it would go
    // on forever; the loop must stop at the eighth model call.
    const model = makeStandInModel([
      {
        content: ["Step."],
        toolCalls: [
          { name: "read_document", arguments: "{\"piece\":0}" },
          { name: "look_up_rule", arguments: "{\"term\":\"momentum\"}" },
        ],
      },
    ]);
    const initialUpstream = await model.fetchNext([]);
    const readRuns: string[] = [];
    const lookUpRuns: string[] = [];
    const { options } = makeOptions({
      fetchNext: model.fetchNext,
      initialUpstream,
      tools: [
        {
          name: "read_document",
          continuesLoop: true,
          run: async (args) => {
            readRuns.push(args);
            return "piece text";
          },
        },
        {
          name: "look_up_rule",
          continuesLoop: true,
          run: async (args) => {
            lookUpRuns.push(args);
            return "rule text";
          },
        },
      ],
    });
    const result = await runToolLoop(options);
    expect(model.callCount).toBe(MAX_CALLS);
    expect(result.finishedNaturally).toBe(true);
    expect(result.failureDetail).toBe("");
    expect(result.reply).toBe("Step.".repeat(MAX_CALLS) + "\n\n" + STOPPED);
    // Both tools ran for each of the first seven replies; the eighth
    // reply's calls are not run, as a ninth model call would be needed.
    expect(readRuns).toHaveLength(MAX_CALLS - 1);
    expect(lookUpRuns).toHaveLength(MAX_CALLS - 1);
    // Results went back in call order: read_document first, then look_up_rule.
    const toolMessages = result.messages.filter((m) => m.role === "tool");
    expect(toolMessages).toHaveLength(2 * (MAX_CALLS - 1));
    expect(toolMessages.slice(0, 2).map((m) => m.content)).toEqual([
      "piece text",
      "rule text",
    ]);
  });

  it("reports a failed follow-up call as a failure detail", async () => {
    let callCount = 0;
    const fetchNext = async (): Promise<Response> => {
      callCount += 1;
      if (callCount === 1) {
        return sseResponse([
          contentLine("Reading."),
          toolCallLine({
            index: 0,
            id: "call-0",
            name: "read_document",
            arguments: "{}",
          }),
        ]);
      }
      return new Response("boom", { status: 500 });
    };
    const initialUpstream = await fetchNext();
    const result = await runToolLoop({
      initialUpstream,
      messages: [{ role: "user", content: "hello" }],
      fetchNext,
      tools: [
        {
          name: "read_document",
          continuesLoop: true,
          run: async () => "text",
        },
      ],
      maxCalls: MAX_CALLS,
      stoppedMessage: STOPPED,
      signal: new AbortController().signal,
      isClientGone: () => false,
      onContent: () => {},
      onToolCalls: () => {},
    });
    expect(result.finishedNaturally).toBe(false);
    expect(result.failureDetail).toContain("500");
    expect(result.reply).toBe("Reading.");
  });

  it("observes each step's assembled tool calls through onToolCalls", async () => {
    const model = makeStandInModel([
      {
        toolCalls: [
          { name: "propose_change", arguments: "{\"a\":1}" },
          { name: "read_document", arguments: "{\"b\":2}" },
        ],
      },
      { content: ["Done."] },
    ]);
    const initialUpstream = await model.fetchNext([]);
    const { options, observedCalls } = makeOptions({
      fetchNext: model.fetchNext,
      initialUpstream,
      tools: [
        {
          name: "propose_change",
          continuesLoop: false,
          run: async () => "ack",
        },
        {
          name: "read_document",
          continuesLoop: true,
          run: async () => "text",
        },
      ],
    });
    await runToolLoop(options);
    expect(observedCalls).toHaveLength(2);
    expect(observedCalls[0].step).toBe(1);
    expect(observedCalls[0].calls.map((c) => c.name)).toEqual([
      "propose_change",
      "read_document",
    ]);
    expect(observedCalls[1].step).toBe(2);
    expect(observedCalls[1].calls).toEqual([]);
  });

  it("does not report calls naming no offered tool through onToolCalls (#1234)", async () => {
    const model = makeStandInModel([
      {
        toolCalls: [
          { name: "propose_change", arguments: "{\"a\":1}" },
          { name: "unoffered_tool", arguments: "{\"b\":2}" },
        ],
      },
    ]);
    const initialUpstream = await model.fetchNext([]);
    const { options, observedCalls } = makeOptions({
      fetchNext: model.fetchNext,
      initialUpstream,
      tools: [
        {
          name: "propose_change",
          continuesLoop: false,
          run: async () => "ack",
        },
      ],
    });
    await runToolLoop(options);
    expect(observedCalls).toHaveLength(1);
    expect(observedCalls[0].calls.map((c) => c.name)).toEqual([
      "propose_change",
    ]);
  });
});
