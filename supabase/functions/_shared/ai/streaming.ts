/**
 * Streaming helpers shared by the AI functions (ticket #312): how one
 * reply chunk is framed as a server-sent event for the browser, and how
 * one upstream SSE line is read back into the model's delta content.
 * Moved out of the GM assistant's `chat.ts` so the builder streams its
 * replies in exactly the same shape; each function's own turn lifecycle
 * (heartbeats, abort handling, saving a partial reply) stays with it.
 */

/** Frames one reply chunk as an SSE `data:` event for the browser. */
export function sseChunk(content: string): string {
  return `data: ${JSON.stringify({ content })}\n\n`;
}

/**
 * The delta content in one upstream SSE line, or null when the line
 * carries none: a non-`data:` line, the `[DONE]` marker, malformed JSON,
 * or a delta whose content is not a non-empty string. Callers skip nulls,
 * so a stray or split line never breaks a streamed reply.
 */
export function upstreamChatDeltaContent(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice("data:".length).trim();
  if (payload === "[DONE]") return null;
  try {
    const parsed = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: unknown } }>;
    };
    const content = parsed.choices?.[0]?.delta?.content;
    return typeof content === "string" && content ? content : null;
  } catch {
    return null;
  }
}
