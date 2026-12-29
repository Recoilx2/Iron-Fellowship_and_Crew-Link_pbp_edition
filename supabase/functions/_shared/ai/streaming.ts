/**
 * Streaming helpers shared by the AI functions (ticket #312): how one
 * reply chunk is framed as a server-sent event for the browser, and how
 * one upstream SSE line is read back into the model's delta content.
 * Moved out of the GM assistant's `chat.ts` so the builder streams its
 * replies in exactly the same shape; each function's own turn lifecycle
 * (heartbeats, abort handling, saving a partial reply) stays with it.
 *
 * Tool-call deltas joined with ticket #319: a streamed reply may carry
 * `tool_calls` pieces beside its content, each piece a fragment of one
 * indexed call (its name and arguments arrive in fragments the caller
 * gathers). A caller that offers no tools simply never reads them;
 * one that does gathers them through the shared tool loop.
 */

/** Frames one payload as an SSE `data:` event for the browser. */
export function sseEvent(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/** Frames one reply chunk as an SSE `data:` event for the browser. */
export function sseChunk(content: string): string {
  return sseEvent({ content });
}

/**
 * The one upstream delta in an SSE line (the first choice's), or null
 * when the line carries none: a non-`data:` line, the `[DONE]` marker,
 * malformed JSON, or a payload with no delta object. Both readers
 * below skip nulls, so a stray or split line never breaks a reply.
 */
function upstreamChatDelta(
  line: string,
): { content?: unknown; tool_calls?: unknown } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice("data:".length).trim();
  if (payload === "[DONE]") return null;
  try {
    const parsed = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: unknown; tool_calls?: unknown } }>;
    };
    const delta = parsed.choices?.[0]?.delta;
    return delta && typeof delta === "object" ? delta : null;
  } catch {
    return null;
  }
}

/**
 * The delta content in one upstream SSE line, or null when the line
 * carries none (see `upstreamChatDelta`) or its content is not a
 * non-empty string.
 */
export function upstreamChatDeltaContent(line: string): string | null {
  const content = upstreamChatDelta(line)?.content;
  return typeof content === "string" && content ? content : null;
}

/**
 * One streamed `tool_calls` piece: a fragment of the indexed call it
 * belongs to. `index` is the piece's own index, or its position in the
 * line's tool-calls array when the provider sends none. The name and
 * arguments are fragments; gathering them is the caller's.
 */
export interface UpstreamToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}

/**
 * The tool-call pieces in one upstream SSE line's delta, or none when
 * the line carries none (the same skips as the content reader above).
 * Pieces whose index, name and arguments are all unusable are dropped
 * rather than guessed at.
 */
export function upstreamChatDeltaToolCalls(
  line: string,
): UpstreamToolCallDelta[] {
  const rawPieces = upstreamChatDelta(line)?.tool_calls;
  if (!Array.isArray(rawPieces)) return [];
  const pieces: UpstreamToolCallDelta[] = [];
  rawPieces.forEach((raw, position) => {
    if (!raw || typeof raw !== "object") return;
    const piece = raw as {
      index?: unknown;
      id?: unknown;
      function?: { name?: unknown; arguments?: unknown };
    };
    const index =
      typeof piece.index === "number" && Number.isFinite(piece.index)
        ? Math.trunc(piece.index)
        : position;
    const fn =
      piece.function && typeof piece.function === "object"
        ? piece.function
        : undefined;
    const id = typeof piece.id === "string" && piece.id ? piece.id : undefined;
    const name =
      typeof fn?.name === "string" && fn.name ? fn.name : undefined;
    const args =
      typeof fn?.arguments === "string" ? fn.arguments : undefined;
    if (id === undefined && name === undefined && args === undefined) return;
    pieces.push({
      index,
      ...(id !== undefined ? { id } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(args !== undefined ? { arguments: args } : {}),
    });
  });
  return pieces;
}
