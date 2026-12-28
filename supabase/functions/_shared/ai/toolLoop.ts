/**
 * The tool loop shared by the AI functions (ticket #401): gathering
 * streamed tool-call pieces into whole calls, running each call's tool,
 * sending its result back and calling the model again — at most a
 * bounded number of model calls per reply. Moved out of the builder's
 * chat turn (#326) so the GM assistant reuses the same loop; each
 * function keeps its own turn lifecycle (heartbeats, abort handling,
 * saving a partial reply) and its own tools.
 *
 * The loop reads one model call's SSE stream, gathering content deltas
 * (streamed to the caller through `onContent`) and tool-call pieces
 * (assembled into whole calls after the stream ends). Each assembled
 * call goes to its tool's handler for the result text sent back; a call
 * naming no offered tool gets an "Unknown tool" error result. The loop
 * calls the model again when any call's tool continues it, up to
 * `maxCalls` calls; an eighth call still needing a ninth appends
 * `stoppedMessage` to the reply and finishes. Tool calls naming an
 * offered tool are also reported through `onToolCalls` after each
 * step, so the caller can collect calls it handles outside the loop
 * (the builder's proposals); a call naming no offered tool is never
 * reported (#1234), so a caller that offers no tools collects none.
 */
import {
  upstreamChatDeltaContent,
  upstreamChatDeltaToolCalls,
  type UpstreamToolCallDelta,
} from "./streaming.ts";
import type { UpstreamChatMessage } from "./upstream.ts";

/** One gathered tool call: its pieces joined, in first-piece order. */
export interface AssembledToolCall {
  index: number;
  id: string | null;
  name: string;
  /** The joined arguments text, exactly as the model sent it. */
  arguments: string;
}

/**
 * Joins streamed tool-call pieces into whole calls, ordered by the
 * pieces' index. Name and arguments pieces are fragments and are
 * concatenated in arrival order (a provider sends the name in the
 * call's first piece); the id is the first one sent.
 */
export function assembleToolCalls(
  pieces: readonly UpstreamToolCallDelta[],
): AssembledToolCall[] {
  const byIndex = new Map<number, AssembledToolCall>();
  for (const piece of pieces) {
    let call = byIndex.get(piece.index);
    if (!call) {
      call = { index: piece.index, id: null, name: "", arguments: "" };
      byIndex.set(piece.index, call);
    }
    if (call.id === null && piece.id) call.id = piece.id;
    if (piece.name) call.name += piece.name;
    if (piece.arguments) call.arguments += piece.arguments;
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

/** One tool the loop can run, by name. */
export interface ToolLoopTool {
  /** The tool's name, as the model calls it. */
  name: string;
  /** Runs the tool with its raw arguments text, returning the result sent back. */
  run: (args: string) => Promise<string>;
  /** Whether a call to this tool makes the loop call the model again. */
  continuesLoop: boolean;
}

/** The result of one `runToolLoop` run. */
export interface ToolLoopResult {
  /** The full reply text gathered across all model calls. */
  reply: string;
  /** Whether the loop finished naturally (no continuing calls left, or the cap note was appended). */
  finishedNaturally: boolean;
  /** Why the loop failed, empty when it did not. */
  failureDetail: string;
  /** The messages after the loop appended its assistant and tool messages. */
  messages: UpstreamChatMessage[];
}

/** The options for one `runToolLoop` run. */
export interface ToolLoopOptions {
  /** The first model call's response, already fetched by the caller. */
  initialUpstream: Response;
  /** The messages sent so far; the loop appends assistant and tool messages. */
  messages: UpstreamChatMessage[];
  /** Makes the next model call with the updated messages. */
  fetchNext: (messages: readonly UpstreamChatMessage[]) => Promise<Response>;
  /** The tools offered, by name; a call naming none gets an error result. */
  tools: readonly ToolLoopTool[];
  /** The most model calls one reply may make. */
  maxCalls: number;
  /** The note appended when the cap is reached with calls still to run. */
  stoppedMessage: string;
  /** The abort signal forwarded to the upstream calls. */
  signal: AbortSignal;
  /** Whether the client has gone away; stops streaming and loop continuation. */
  isClientGone: () => boolean;
  /** Called for each content chunk streamed from the model. */
  onContent: (content: string) => void;
  /**
   * Called with each step's assembled tool calls naming an offered
   * tool after its stream ends (#1234); calls naming no offered tool
   * are not reported.
   */
  onToolCalls: (calls: readonly AssembledToolCall[], step: number) => void;
  /**
   * Called with the current step's stream reader, or undefined between
   * steps, so the caller can cancel a parked read on a client hang-up.
   */
  onReader?: (
    reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
  ) => void;
}

/**
 * Runs the tool loop over a streamed reply: read one model call's
 * stream, gather its tool-call pieces, run each call's tool, send the
 * results back and call the model again — at most `maxCalls` calls.
 * Returns the gathered reply text, whether the loop finished naturally,
 * any failure detail, and the messages as the loop left them.
 */
export async function runToolLoop(
  options: ToolLoopOptions,
): Promise<ToolLoopResult> {
  const {
    initialUpstream,
    messages,
    fetchNext,
    tools,
    maxCalls,
    stoppedMessage,
    signal,
    isClientGone,
    onContent,
    onToolCalls,
    onReader,
  } = options;
  const toolByName = new Map(tools.map((tool) => [tool.name, tool]));
  let reply = "";
  let finishedNaturally = false;
  let failureDetail = "";
  let currentUpstream: Response | null = initialUpstream;

  for (
    let step = 1;
    step <= maxCalls && currentUpstream;
    step += 1
  ) {
    if (!currentUpstream.body) {
      failureDetail = "upstream chat had no body";
      break;
    }
    const stepReader = currentUpstream.body.getReader();
    onReader?.(stepReader);
    const decoder = new TextDecoder();
    let buffer = "";
    let stepText = "";
    const toolCallPieces: UpstreamToolCallDelta[] = [];
    try {
      for (;;) {
        const { done, value } = await stepReader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const content = upstreamChatDeltaContent(line);
          if (content) {
            reply += content;
            stepText += content;
            if (!isClientGone()) onContent(content);
          }
          for (const piece of upstreamChatDeltaToolCalls(line)) {
            toolCallPieces.push(piece);
          }
        }
        if (isClientGone()) break;
      }
      buffer += decoder.decode();
    } catch (error) {
      stepReader.cancel().catch(() => undefined);
      onReader?.(undefined);
      if (isClientGone() || signal.aborted) break;
      failureDetail = `upstream stream failed (${error instanceof Error ? error.name : String(error)})`;
      break;
    }
    onReader?.(undefined);
    if (isClientGone() || signal.aborted) break;

    const calls = assembleToolCalls(toolCallPieces);
    // Only a call naming an offered tool is reported (#1234): a model
    // offered no tools (an empty list) reports none, so its caller
    // collects no proposal or draft calls from its stream.
    onToolCalls(
      calls.filter((call) => toolByName.has(call.name)),
      step,
    );

    // Whether any call's tool continues the loop (makes the model call
    // again). A call naming no offered tool never continues it.
    const continuingCalls = calls.filter(
      (call) => toolByName.get(call.name)?.continuesLoop === true,
    );
    if (continuingCalls.length === 0) {
      finishedNaturally = true;
      break;
    }
    if (step === maxCalls) {
      // Another call would be needed to use these results: stop with
      // the note, appended to the reply and streamed.
      const notePrefix = reply.trim() ? "\n\n" : "";
      reply += notePrefix + stoppedMessage;
      if (!isClientGone()) onContent(notePrefix + stoppedMessage);
      finishedNaturally = true;
      break;
    }

    // Send this step back: the assistant's calls, then one tool result
    // per call — the tool's own result, or an error for an unknown tool.
    const callIdOf = (call: AssembledToolCall): string =>
      call.id ?? `call-${step}-${call.index}`;
    messages.push({
      role: "assistant",
      content: stepText,
      tool_calls: calls.map((call) => ({
        id: callIdOf(call),
        type: "function" as const,
        function: { name: call.name, arguments: call.arguments },
      })),
    });
    for (const call of calls) {
      const tool = toolByName.get(call.name);
      let resultText: string;
      try {
        resultText = tool
          ? await tool.run(call.arguments)
          : JSON.stringify({ error: "Unknown tool." });
      } catch (error) {
        failureDetail = `tool ${call.name} failed (${error instanceof Error ? error.name : String(error)})`;
        break;
      }
      messages.push({
        role: "tool",
        content: resultText,
        tool_call_id: callIdOf(call),
      });
      if (isClientGone() || signal.aborted) break;
    }
    if (failureDetail || isClientGone() || signal.aborted) break;

    let nextUpstream: Response;
    try {
      nextUpstream = await fetchNext(messages);
    } catch (error) {
      failureDetail = `upstream chat failed (${error instanceof Error ? error.name : String(error)})`;
      break;
    }
    if (!nextUpstream.ok || !nextUpstream.body) {
      failureDetail = `upstream chat status ${nextUpstream.status}`;
      break;
    }
    currentUpstream = nextUpstream;
  }

  return { reply, finishedNaturally, failureDetail, messages };
}
