/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { toAssistantFailure } from "pages/Campaign/CampaignPage/components/GMAssistant/assistantFailure";
import {
  AssistantRequestError,
  approximateTokensForChars,
  extractOutlineProposal,
  fetchAssistantContextSize,
  fetchAssistantModels,
  OUTLINE_PROPOSAL_BEGIN,
  OUTLINE_PROPOSAL_END,
  streamAssistantChat,
} from "./gmAssistantClient";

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

// Seam under test: the browser client for the GM assistant server
// function. It fetches the model list and streams chat replies as
// server-sent events, mapping every failure to a short generic error
// that carries the server's reference code (or a minted one when the
// network itself fails, so the key can never leak into the UI).
describe("gmAssistantClient", () => {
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

  it("lists the server's models for the campaign", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        endpointHost: "llm.example:8443",
        models: [
          { id: "live-chat-model", context_tokens: 4096 },
          { id: "live-other-model", context_tokens: 8192 },
        ],
      })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await fetchAssistantModels("campaign-1");

    expect(result).toEqual({
      endpointHost: "llm.example:8443",
      models: [
        { id: "live-chat-model", contextTokens: 4096, supportsImages: false },
        { id: "live-other-model", contextTokens: 8192, supportsImages: false },
      ],
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://stack.example/functions/v1/gm-assistant/models?campaignId=campaign-1"
    );
    expect((init.headers as Headers).get("Authorization")).toBe(
      `Bearer ${sessionToken}`
    );
  });

  it("marks the models the server config lists as taking tools (#410)", async () => {
    globalThis.fetch = (async () =>
      jsonResponse(200, {
        endpointHost: "llm.example:8443",
        models: [
          { id: "live-chat-model", context_tokens: 4096, supports_tools: true },
          { id: "live-other-model", context_tokens: 8192, supports_tools: false },
          { id: "live-third-model", context_tokens: 16384 },
        ],
      })) as unknown as typeof fetch;

    const result = await fetchAssistantModels("campaign-1");

    expect(result.models).toEqual([
      {
        id: "live-chat-model",
        contextTokens: 4096,
        supportsImages: false,
        supportsTools: true,
      },
      {
        id: "live-other-model",
        contextTokens: 8192,
        supportsImages: false,
        supportsTools: false,
      },
      // A list that never says carries no mark, so no notice shows.
      {
        id: "live-third-model",
        contextTokens: 16384,
        supportsImages: false,
        supportsTools: undefined,
      },
    ]);
  });

  it("treats a missing or non-string endpoint host as unknown", async () => {
    globalThis.fetch = (async () =>
      jsonResponse(200, { endpointHost: 42, models: [] })) as unknown as typeof fetch;

    expect((await fetchAssistantModels("campaign-1")).endpointHost).toBeNull();
  });

  it("reports the not-set-up state with the server code", async () => {
    globalThis.fetch = (async () =>
      jsonResponse(503, {
        code: "NOT_SET_UP",
        message: "The GM assistant is not set up on this server.",
        ref: "ABC123",
      })) as unknown as typeof fetch;

    const failure = await fetchAssistantModels("campaign-1").catch(
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(AssistantRequestError);
    expect((failure as AssistantRequestError).code).toBe("NOT_SET_UP");
    expect((failure as AssistantRequestError).ref).toBe("ABC123");
  });

  it("streams a reply chunk by chunk", async () => {
    globalThis.fetch = (async () =>
      sseResponse(["Hello ", "traveller"])) as unknown as typeof fetch;
    const seen: string[] = [];

    const result = await streamAssistantChat({
      conversationId: "convo-1",
      message: "What happens next?",
      signal: new AbortController().signal,
      onChunk: (text) => seen.push(text),
    });

    expect(result).toEqual({ text: "Hello traveller", aborted: false });
    expect(seen).toEqual(["Hello ", "traveller"]);
  });

  it("sends the attached images beside an empty message (#413)", async () => {
    const fetchMock = vi.fn(async () => sseResponse(["That is the harbour."]));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await streamAssistantChat({
      conversationId: "convo-1",
      message: "",
      imagePaths: ["gm-1/convo-1/map.png"],
      signal: new AbortController().signal,
      onChunk: () => {},
    });

    const [call] = fetchMock.mock.calls as unknown as Array<
      [unknown, RequestInit]
    >;
    expect(JSON.parse(String(call?.[1].body))).toEqual({
      conversationId: "convo-1",
      message: "",
      imagePaths: ["gm-1/convo-1/map.png"],
    });
  });

  it("carries the server reference on a chat failure", async () => {
    globalThis.fetch = (async () =>
      jsonResponse(502, {
        code: "UPSTREAM_ERROR",
        message: "The assistant request failed.",
        ref: "ZZ9Q12",
      })) as unknown as typeof fetch;

    const failure = await streamAssistantChat({
      conversationId: "convo-1",
      message: "hi",
      signal: new AbortController().signal,
      onChunk: () => {},
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AssistantRequestError);
    expect((failure as AssistantRequestError).code).toBe("UPSTREAM_ERROR");
    expect((failure as AssistantRequestError).ref).toBe("ZZ9Q12");
  });

  it("marks an aborted stream as stopped with the partial text", async () => {
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise<never>((_resolve, reject) => {
        // Like a real fetch with a stalled upstream: hang until the
        // caller aborts, including when the signal fired first.
        const onAbort = (): void => {
          reject(new DOMException("Aborted", "AbortError"));
        };
        if (init?.signal?.aborted) {
          onAbort();
          return;
        }
        init?.signal?.addEventListener("abort", onAbort);
      })) as unknown as typeof fetch;
    const caller = new AbortController();
    const seen: string[] = [];

    const pending = streamAssistantChat({
      conversationId: "convo-1",
      message: "Take your time",
      signal: caller.signal,
      onChunk: (text) => seen.push(text),
    });
    caller.abort();
    const result = await pending;

    expect(result.aborted).toBe(true);
    expect(seen).toEqual([]);
  });
});

// Seam under test: the context-size call. The panel asks the server how
// big the GM's saved context is (per-item sizes plus the instruction
// overhead and the skipped references), using the same character-to-token
// estimate the server sizes its chat text with.
describe("fetchAssistantContextSize", () => {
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

  it("converts characters to approximate tokens at four per token", () => {
    expect(approximateTokensForChars(0)).toBe(0);
    expect(approximateTokensForChars(1)).toBe(1);
    expect(approximateTokensForChars(4)).toBe(1);
    expect(approximateTokensForChars(5)).toBe(2);
  });

  it("returns the server sizes with the caller's token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        items: [{ key: "lore:1", label: "Lore: Old Vault", chars: 400, tokens: 100 }],
        totalChars: 400,
        totalTokens: 100,
        instructionChars: 200,
        instructionTokens: 50,
        unavailable: [{ key: "lore:gone", reason: "not found" }],
      })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const size = await fetchAssistantContextSize("campaign-1");

    expect(size).toEqual({
      items: [{ key: "lore:1", label: "Lore: Old Vault", chars: 400, tokens: 100 }],
      totalChars: 400,
      totalTokens: 100,
      instructionChars: 200,
      instructionTokens: 50,
      unavailable: [{ key: "lore:gone", reason: "not found" }],
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://stack.example/functions/v1/gm-assistant/context-size?campaignId=campaign-1"
    );
    expect((init.headers as Headers).get("Authorization")).toBe(
      `Bearer ${sessionToken}`
    );
  });

  it("sizes a preview list with one POST carrying the references", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, { items: [], totalChars: 0, totalTokens: 0 })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const preview = {
      includeOutline: false,
      lore: [{ id: "lore-1", includeGmParts: false }],
      npcs: [],
      locations: [],
      notes: ["note-1"],
      channels: [{ id: "ch-1", postCount: 5 }],
    };

    await fetchAssistantContextSize("campaign-1", { preview });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://stack.example/functions/v1/gm-assistant/context-size");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      campaignId: "campaign-1",
      context: preview,
    });
  });

  it("carries the server reference on a size failure", async () => {
    globalThis.fetch = (async () =>
      jsonResponse(403, {
        code: "FORBIDDEN",
        message: "Only the campaign's GMs can use the assistant.",
        ref: "QQ1Q22",
      })) as unknown as typeof fetch;

    const failure = await fetchAssistantContextSize("campaign-1").catch(
      (error: unknown) => error
    );

    expect(failure).toBeInstanceOf(AssistantRequestError);
    expect((failure as AssistantRequestError).code).toBe("FORBIDDEN");
    expect((failure as AssistantRequestError).ref).toBe("QQ1Q22");
  });

  it("logs the reference it mints for a gateway body without one, and shows that same reference", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = (async () =>
      new Response("<html>502 Bad Gateway upstream-host</html>", {
        status: 502,
      })) as unknown as typeof fetch;

    const failure = await fetchAssistantModels("campaign-1").catch(
      (error: unknown) => error
    );
    const shown = toAssistantFailure(failure);

    expect(shown.ref).toMatch(/^[A-Z0-9]{6}$/);
    const logs = consoleSpy.mock.calls.filter((call) =>
      String(call[0]).includes(`ref: ${shown.ref}`)
    );
    expect(logs).toHaveLength(1);
    expect(consoleSpy).toHaveBeenCalledTimes(1);
    expect(String(logs[0][1])).toContain("/gm-assistant/models");
    expect(String(logs[0][1])).toContain("502");
    expect(String(logs[0][2])).toContain("Bad Gateway");
    expect(shown.message).not.toContain("Gateway");
    consoleSpy.mockRestore();
  });

  it("truncates the logged gateway body and never logs the token", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = (async () =>
      new Response("x".repeat(2000), { status: 500 })) as unknown as typeof fetch;

    await fetchAssistantContextSize("campaign-1").catch(() => {});

    expect(String(consoleSpy.mock.calls[0][2]).length).toBe(500);
    expect(JSON.stringify(consoleSpy.mock.calls)).not.toContain(sessionToken);
    consoleSpy.mockRestore();
  });

  it("logs the reference it mints for a network error, and shows that same reference", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;

    const failure = await streamAssistantChat({
      conversationId: "convo-1",
      message: "private draft text",
      signal: new AbortController().signal,
      onChunk: () => {},
    }).catch((error: unknown) => error);
    const shown = toAssistantFailure(failure);

    expect(consoleSpy).toHaveBeenCalledTimes(1);
    expect(String(consoleSpy.mock.calls[0][0])).toContain(`ref: ${shown.ref}`);
    expect(String(consoleSpy.mock.calls[0][1])).toContain("/gm-assistant/chat");
    expect(JSON.stringify(consoleSpy.mock.calls)).not.toContain("private draft");
    consoleSpy.mockRestore();
  });

  it("never passes server or gateway error text through to the error", async () => {
    globalThis.fetch = (async () =>
      jsonResponse(502, {
        code: "UPSTREAM_ERROR",
        message: "connect ECONNREFUSED 10.0.0.5:8080 secret-host",
        ref: "ZZ9Q12",
      })) as unknown as typeof fetch;

    const failure = (await fetchAssistantModels("campaign-1").catch(
      (error: unknown) => error
    )) as AssistantRequestError;

    expect(failure.message).toBe("The assistant request failed.");
    expect(failure.message).not.toContain("ECONNREFUSED");
    expect(failure.ref).toBe("ZZ9Q12");
  });
});

// Seam under test: the outline-revision request mode. A revision sends in
// a dedicated mode (never guessed from the wording) so the server
// includes the current outline and asks for a marked complete
// replacement; the client pulls the proposal from between the markers.
describe("gmAssistantClient outline revisions", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://stack.example");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  function revisionSseResponse(chunks: string[]): Response {
    const encoder = new TextEncoder();
    const lines = chunks.map(
      (content) => `data: ${JSON.stringify({ content })}\n\n`
    );
    return new Response(encoder.encode(lines.join("") + "data: [DONE]\n\n"), {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  }

  it("pulls the proposed outline from between the markers", () => {
    expect(
      extractOutlineProposal(
        `Intro\n${OUTLINE_PROPOSAL_BEGIN}\nAct one revised.\n${OUTLINE_PROPOSAL_END}\nOutro`
      )
    ).toBe("Act one revised.");
    expect(extractOutlineProposal("Just chat, no proposal.")).toBeNull();
    expect(extractOutlineProposal(`${OUTLINE_PROPOSAL_BEGIN}\nHalf.`)).toBeNull();
  });

  it("sends a revision in outline-revision mode", async () => {
    const fetchMock = vi.fn().mockResolvedValue(revisionSseResponse(["ok"]));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await streamAssistantChat({
      conversationId: "convo-1",
      message: "Add a betrayal.",
      mode: "outline-revision",
      signal: new AbortController().signal,
      onChunk: () => {},
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      conversationId: "convo-1",
      message: "Add a betrayal.",
      mode: "outline-revision",
    });
  });

  it("sends ordinary chat without a mode", async () => {
    const fetchMock = vi.fn().mockResolvedValue(revisionSseResponse(["ok"]));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await streamAssistantChat({
      conversationId: "convo-1",
      message: "What happens next?",
      signal: new AbortController().signal,
      onChunk: () => {},
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).not.toHaveProperty("mode");
  });
});
