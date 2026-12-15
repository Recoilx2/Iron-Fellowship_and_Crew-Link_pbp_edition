/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BuilderRequestError,
  approximateTokensForChars,
  streamBuilderChat,
} from "./builderClient";

const sessionToken = "test-session-token";

vi.mock("config/supabase.config", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: () =>
        Promise.resolve({
          data: { session: { access_token: sessionToken } },
          error: null,
        }),
    },
  }),
}));

// Seam under test: the browser client for the builder server function.
// It streams chat replies as server-sent events from `/builder/chat`
// only, carrying no model (the server falls back to the creator's
// saved pick) and mapping every failure to a short generic error that
// carries the server's reference code.
describe("builderClient", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://stack.example");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-key");
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function sseResponse(chunks: string[]): Response {
    const encoder = new TextEncoder();
    const lines = chunks.map(
      (content) => `data: ${JSON.stringify({ content })}\n\n`
    );
    return new Response(encoder.encode(lines.join("") + "data: [DONE]\n\n"), {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  }

  it("streams a reply chunk by chunk from the builder chat route only", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      sseResponse(["Hello ", "traveller"])
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const seen: string[] = [];

    const result = await streamBuilderChat({
      conversationId: "convo-1",
      message: "hello",
      signal: new AbortController().signal,
      onChunk: (text) => seen.push(text),
    });

    expect(result).toEqual({ text: "Hello traveller", aborted: false });
    expect(seen).toEqual(["Hello ", "traveller"]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://stack.example/functions/v1/builder/chat");
    expect(init.method).toBe("POST");
    expect((init.headers as Headers).get("Authorization")).toBe(
      `Bearer ${sessionToken}`
    );
    expect(JSON.parse(init.body as string)).toEqual({
      conversationId: "convo-1",
      message: "hello",
    });
  });

  it("carries the server reference on a chat failure", async () => {
    globalThis.fetch = (async () =>
      jsonResponse(503, {
        code: "NOT_SET_UP",
        message: "The builder is not set up on this server.",
        ref: "ABC123",
      })) as unknown as typeof fetch;

    const failure = await streamBuilderChat({
      conversationId: "convo-1",
      message: "hello",
      signal: new AbortController().signal,
      onChunk: () => {},
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BuilderRequestError);
    expect((failure as BuilderRequestError).code).toBe("NOT_SET_UP");
    expect((failure as BuilderRequestError).ref).toBe("ABC123");
    expect((failure as Error).message).not.toContain("not set up on this");
  });

  it("resolves an aborted stream with the partial text as stopped", async () => {
    const encoder = new TextEncoder();
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ content: "Partial " })}\n\n`
            )
          );
          init?.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("Aborted", "AbortError"));
          });
        },
      });
      return Promise.resolve(
        new Response(stream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })
      );
    }) as unknown as typeof fetch;
    const caller = new AbortController();
    const seen: string[] = [];

    const pending = streamBuilderChat({
      conversationId: "convo-1",
      message: "hello",
      signal: caller.signal,
      onChunk: (text) => seen.push(text),
    });
    // Let the first chunk arrive, then stop like the Stop button does.
    await vi.waitFor(() => {
      expect(seen).toEqual(["Partial "]);
    });
    caller.abort();
    const result = await pending;

    expect(result).toEqual({ text: "Partial ", aborted: true });
  });

  it("converts characters to approximate tokens at four per token", () => {
    expect(approximateTokensForChars(0)).toBe(0);
    expect(approximateTokensForChars(1)).toBe(1);
    expect(approximateTokensForChars(4)).toBe(1);
    expect(approximateTokensForChars(5)).toBe(2);
  });
});
