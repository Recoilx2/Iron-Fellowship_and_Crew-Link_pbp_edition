/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type {
  BuilderConversationWithId,
  BuilderMessageWithId,
} from "api-calls/builder/_builder.type";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listBuilderConversations = vi.hoisted(() => vi.fn());
const fetchBuilderConversation = vi.hoisted(() => vi.fn());
const createBuilderConversation = vi.hoisted(() => vi.fn());
const deleteBuilderConversation = vi.hoisted(() => vi.fn());
const streamBuilderChat = vi.hoisted(() => vi.fn());
const fetchBuilderModels = vi.hoisted(() => vi.fn());
const fetchBuilderSettings = vi.hoisted(() => vi.fn());
const saveBuilderSettings = vi.hoisted(() => vi.fn());

// The builder data calls are the boundary this suite mocks; the shared
// conversation thread and stream hook stay real, as do the builder
// client's own error class and token estimate beside the mocked stream.
vi.mock("api-calls/builder/listBuilderConversations", () => ({
  listBuilderConversations,
}));
vi.mock("api-calls/builder/fetchBuilderConversation", () => ({
  fetchBuilderConversation,
}));
vi.mock("api-calls/builder/createBuilderConversation", () => ({
  createBuilderConversation,
}));
vi.mock("api-calls/builder/deleteBuilderConversation", () => ({
  deleteBuilderConversation,
}));
vi.mock("api-calls/builder/builderClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/builder/builderClient")>();
  return {
    ...actual,
    streamBuilderChat,
    fetchBuilderModels,
  };
});
vi.mock("api-calls/builder/builderSettings", () => ({
  fetchBuilderSettings,
  saveBuilderSettings,
}));

import { BuilderConversationArea } from "../BuilderConversationArea";

const theme = createTheme();

// What the mocked server side holds, oldest first: the stream fake
// appends the saved user and assistant rows here the way the builder
// server saves them (the user row before it calls the model, the reply
// — partial after a stop — as the stream closes).
let serverMessages: BuilderMessageWithId[] = [];

function conversationRow(
  overrides: Partial<BuilderConversationWithId> = {}
): BuilderConversationWithId {
  return {
    id: "conv-1",
    rulesetId: "ruleset-1",
    ownerId: "me",
    title: "Moves",
    createdAt: "2026-12-15T12:00:00.000Z",
    updatedAt: "2026-12-15T12:01:00.000Z",
    ...overrides,
  };
}

function savedMessage(
  overrides: Partial<BuilderMessageWithId>
): BuilderMessageWithId {
  return {
    id: "message-1",
    conversationId: "conv-1",
    role: "user",
    content: "",
    stoppedPartway: false,
    proposal: null,
    proposalState: null,
    createdAt: "2026-12-15T12:00:30.000Z",
    ...overrides,
  };
}

// Seam under test: the builder page's conversation area against the
// shared conversation thread. Sending streams the builder's reply in
// with Stop; stopping keeps the part received (saved by the server as
// stopped partway, then read back); reopening shows the saved history;
// sending with no conversation open starts one. The model picker lists
// the server's allowed models, shows the creator's saved pick (else
// the first allowed model), saves a new pick to their builder
// settings, and sends each message with the pick showing.
describe("BuilderConversationArea", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    serverMessages = [];
    localStorage.clear();
    vi.clearAllMocks();
  });

  async function flush() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function stubServerReads(conversations: BuilderConversationWithId[]) {
    fetchBuilderModels.mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [
        { id: "first-model", contextTokens: 4096 },
        { id: "second-model", contextTokens: 8192 },
      ],
    });
    fetchBuilderSettings.mockResolvedValue(null);
    saveBuilderSettings.mockResolvedValue(undefined);
    listBuilderConversations.mockResolvedValue(conversations);
    fetchBuilderConversation.mockImplementation(
      async ({ conversationId }: { conversationId: string }) => ({
        conversation:
          conversations.find((entry) => entry.id === conversationId) ??
          conversationRow({ id: conversationId, title: "New conversation" }),
        messages: serverMessages,
      })
    );
  }

  async function renderArea() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <BuilderConversationArea uid={"me"} rulesetId={"ruleset-1"} />
        </ThemeProvider>
      );
    });
    await flush();
    return container;
  }

  function typeMessage(view: HTMLDivElement, text: string) {
    const box = view.querySelector("textarea");
    if (!box) {
      throw new Error("no conversation input");
    }
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )?.set;
    act(() => {
      setter?.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function buttonByLabel(view: HTMLDivElement, label: string) {
    const found = Array.from(view.querySelectorAll("button")).find(
      (entry) => entry.getAttribute("aria-label") === label
    );
    if (!found) {
      throw new Error(`no button labelled ${label}`);
    }
    return found as HTMLButtonElement;
  }

  function click(view: HTMLDivElement, label: string) {
    act(() => {
      buttonByLabel(view, label).dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
  }

  function modelPicker(view: HTMLDivElement): HTMLSelectElement | null {
    return view.querySelector(
      'select[aria-label="Model"]'
    ) as HTMLSelectElement | null;
  }

  function selectModel(view: HTMLDivElement, id: string) {
    const picker = modelPicker(view);
    if (!picker) {
      throw new Error("no model picker");
    }
    const setter = Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value"
    )?.set;
    act(() => {
      setter?.call(picker, id);
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  // A stream fake that saves the two rows the way the builder server
  // does, so the area's read-back settles on the reply.
  function stubReply(text: string) {
    streamBuilderChat.mockImplementation(
      async ({
        onChunk,
      }: {
        onChunk: (chunk: string) => void;
      }) => {
        const base = serverMessages.length;
        serverMessages = [
          ...serverMessages,
          savedMessage({
            id: `message-${base + 1}`,
            content: "hello",
          }),
          savedMessage({
            id: `message-${base + 2}`,
            role: "assistant",
            content: text,
            createdAt: "2026-12-15T12:00:40.000Z",
          }),
        ];
        onChunk(text);
        return { text, aborted: false };
      }
    );
  }

  it("shows the saved conversation when the area opens", async () => {
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add a move." }),
      savedMessage({
        id: "message-2",
        role: "assistant",
        content: "Here is a move.",
        createdAt: "2026-12-15T12:00:40.000Z",
      }),
    ];
    stubServerReads([conversationRow()]);

    const view = await renderArea();

    expect(listBuilderConversations).toHaveBeenCalledWith({
      rulesetId: "ruleset-1",
    });
    expect(fetchBuilderConversation).toHaveBeenCalledWith({
      conversationId: "conv-1",
    });
    expect(view.textContent).toContain("Moves");
    expect(view.textContent).toContain("Add a move.");
    expect(view.textContent).toContain("Here is a move.");
  });

  it("reopens the last-used conversation, not the newest-created one", async () => {
    // Conversation rows keep their creation order (a sent message
    // does not move a conversation's updated_at), so the list arrives
    // newest-created first; the area must still reopen the one this
    // creator last used on this ruleset.
    localStorage.setItem("builderLastConversation-ruleset-1", "conv-1");
    serverMessages = [savedMessage({ content: "Add a move." })];
    stubServerReads([
      conversationRow({
        id: "conv-2",
        title: "Stats",
        updatedAt: "2026-12-15T12:05:00.000Z",
      }),
      conversationRow(),
    ]);

    const view = await renderArea();

    expect(fetchBuilderConversation).toHaveBeenCalledWith({
      conversationId: "conv-1",
    });
    expect(fetchBuilderConversation).not.toHaveBeenCalledWith({
      conversationId: "conv-2",
    });
    expect(view.textContent).toContain("Moves");
    expect(view.textContent).toContain("Add a move.");
  });

  it("streams a reply and keeps the part received after Stop", async () => {
    stubServerReads([conversationRow()]);
    streamBuilderChat.mockImplementation(
      ({
        signal,
        onChunk,
      }: {
        signal: AbortSignal;
        onChunk: (chunk: string) => void;
      }) =>
        new Promise<{ text: string; aborted: boolean }>((resolve) => {
          onChunk("Partial ");
          signal.addEventListener("abort", () => {
            // The server saves the partial reply as stopped partway
            // when the stream's caller hangs up.
            serverMessages = [
              savedMessage({ id: "message-1", content: "hello" }),
              savedMessage({
                id: "message-2",
                role: "assistant",
                content: "Partial ",
                stoppedPartway: true,
                createdAt: "2026-12-15T12:00:40.000Z",
              }),
            ];
            resolve({ text: "Partial ", aborted: true });
          });
        })
    );

    const view = await renderArea();
    typeMessage(view, "hello");
    click(view, "Send to builder");
    await flush();

    expect(streamBuilderChat).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "conv-1", message: "hello" })
    );
    expect(view.textContent).toContain("Partial");
    expect(
      view.querySelectorAll('button[aria-label="Stop reply"]')
    ).toHaveLength(1);

    click(view, "Stop reply");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("(stopped)");
    });
    expect(view.textContent).toContain("Partial");
    expect(view.textContent).toContain("hello");
    expect(
      view.querySelectorAll('button[aria-label="Stop reply"]')
    ).toHaveLength(0);
  });

  it("shows the saved partial once when it is ahead of the streamed text after Stop", async () => {
    stubServerReads([conversationRow()]);
    streamBuilderChat.mockImplementation(
      ({
        signal,
        onChunk,
      }: {
        signal: AbortSignal;
        onChunk: (chunk: string) => void;
      }) =>
        new Promise<{ text: string; aborted: boolean }>((resolve) => {
          onChunk("Partial ");
          signal.addEventListener("abort", () => {
            // The server had already taken one more chunk into the
            // reply it saves than the browser received before the
            // abort landed, so the saved partial is ahead of ours.
            serverMessages = [
              savedMessage({ id: "message-1", content: "hello" }),
              savedMessage({
                id: "message-2",
                role: "assistant",
                content: "Partial plus ",
                stoppedPartway: true,
                createdAt: "2026-12-15T12:00:40.000Z",
              }),
            ];
            resolve({ text: "Partial ", aborted: true });
          });
        })
    );

    // Fake timers drive the read-back poll: asserting is only honest
    // once the whole poll window has passed, which would otherwise
    // take seconds of wall clock (and the duplicate local bubble a
    // buggy poll appends only appears at the end of it).
    vi.useFakeTimers();
    try {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
      act(() => {
        root?.render(
          <ThemeProvider theme={theme}>
            <BuilderConversationArea uid={"me"} rulesetId={"ruleset-1"} />
          </ThemeProvider>
        );
      });
      const view = container;
      const tick = async () => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
      };
      await tick();
      await tick();

      typeMessage(view, "hello");
      click(view, "Send to builder");
      await tick();
      expect(
        view.querySelectorAll('button[aria-label="Stop reply"]')
      ).toHaveLength(1);

      click(view, "Stop reply");
      await tick();
      await tick();
      expect(view.textContent).toContain("Partial plus");
      expect(view.textContent?.split("(stopped)")).toHaveLength(2);

      // Past the whole read-back window there is still exactly one
      // stopped bubble, carrying the saved text — never a second
      // local bubble with only the part the browser saw.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(view.textContent?.split("(stopped)")).toHaveLength(2);
      expect(view.textContent).toContain("Partial plus");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the streamed part after Stop when the saved copy never lands", async () => {
    stubServerReads([conversationRow()]);
    streamBuilderChat.mockImplementation(
      ({
        signal,
        onChunk,
      }: {
        signal: AbortSignal;
        onChunk: (chunk: string) => void;
      }) =>
        new Promise<{ text: string; aborted: boolean }>((resolve) => {
          onChunk("Partial ");
          signal.addEventListener("abort", () => {
            // The user row is stored, but the partial reply's save
            // never lands (the server-side save failed).
            serverMessages = [
              savedMessage({ id: "message-1", content: "hello" }),
            ];
            resolve({ text: "Partial ", aborted: true });
          });
        })
    );

    vi.useFakeTimers();
    try {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
      act(() => {
        root?.render(
          <ThemeProvider theme={theme}>
            <BuilderConversationArea uid={"me"} rulesetId={"ruleset-1"} />
          </ThemeProvider>
        );
      });
      const view = container;
      const tick = async () => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
      };
      await tick();
      await tick();

      typeMessage(view, "hello");
      click(view, "Send to builder");
      await tick();
      click(view, "Stop reply");
      await tick();
      await tick();
      // Still inside the read-back window: the streamed part is on
      // screen, not yet settled as a stopped message.
      expect(view.textContent).toContain("Partial");
      expect(view.textContent).not.toContain("(stopped)");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      // The window ran out with no saved reply: the part received is
      // kept on screen as stopped, beside the stored user message.
      expect(view.textContent).toContain("hello");
      expect(view.textContent).toContain("Partial");
      expect(view.textContent?.split("(stopped)")).toHaveLength(2);
      expect(
        view.querySelectorAll('button[aria-label="Stop reply"]')
      ).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts a conversation when sending with none open", async () => {
    stubServerReads([]);
    createBuilderConversation.mockResolvedValue("conv-new");
    streamBuilderChat.mockImplementation(
      async ({
        onChunk,
      }: {
        onChunk: (chunk: string) => void;
      }) => {
        serverMessages = [
          savedMessage({
            id: "message-1",
            conversationId: "conv-new",
            content: "hello",
          }),
          savedMessage({
            id: "message-2",
            conversationId: "conv-new",
            role: "assistant",
            content: "Hi there.",
            createdAt: "2026-12-15T12:00:40.000Z",
          }),
        ];
        onChunk("Hi ");
        onChunk("there.");
        return { text: "Hi there.", aborted: false };
      }
    );

    const view = await renderArea();
    typeMessage(view, "hello");
    click(view, "Send to builder");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Hi there.");
    });
    expect(createBuilderConversation).toHaveBeenCalledWith({
      rulesetId: "ruleset-1",
    });
    expect(streamBuilderChat).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "conv-new", message: "hello" })
    );
    expect(view.textContent).toContain("hello");
    expect(view.textContent).not.toContain("(stopped)");
  });

  it("shows the first allowed model when nothing is saved and sends with it", async () => {
    stubServerReads([conversationRow()]);
    stubReply("Hi there.");

    const view = await renderArea();

    expect(fetchBuilderModels).toHaveBeenCalledWith("ruleset-1");
    expect(fetchBuilderSettings).toHaveBeenCalledWith();
    expect(modelPicker(view)?.value).toBe("first-model");

    typeMessage(view, "hello");
    click(view, "Send to builder");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Hi there.");
    });
    expect(streamBuilderChat).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        message: "hello",
        model: "first-model",
      })
    );
  });

  it("shows the saved pick when the area reopens", async () => {
    stubServerReads([conversationRow()]);
    fetchBuilderSettings.mockResolvedValue({
      model: "second-model",
      updatedAt: "2026-12-15T12:02:00.000Z",
    });

    const view = await renderArea();

    expect(modelPicker(view)?.value).toBe("second-model");
  });

  it("falls back to the first allowed model when the saved pick is no longer offered", async () => {
    stubServerReads([conversationRow()]);
    fetchBuilderSettings.mockResolvedValue({
      model: "retired-model",
      updatedAt: "2026-12-15T12:02:00.000Z",
    });
    stubReply("Hi there.");

    const view = await renderArea();

    expect(modelPicker(view)?.value).toBe("first-model");

    typeMessage(view, "hello");
    click(view, "Send to builder");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Hi there.");
    });
    expect(streamBuilderChat).toHaveBeenCalledWith(
      expect.objectContaining({ model: "first-model" })
    );
  });

  it("saves a new pick and sends the next message with it", async () => {
    stubServerReads([conversationRow()]);
    stubReply("Hi there.");

    const view = await renderArea();
    selectModel(view, "second-model");
    await flush();

    expect(saveBuilderSettings).toHaveBeenCalledWith({
      model: "second-model",
    });
    expect(modelPicker(view)?.value).toBe("second-model");

    typeMessage(view, "hello");
    click(view, "Send to builder");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Hi there.");
    });
    expect(streamBuilderChat).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        message: "hello",
        model: "second-model",
      })
    );
  });

  it("puts the pick back and shows a generic failure when saving it fails", async () => {
    stubServerReads([conversationRow()]);
    saveBuilderSettings.mockRejectedValue(
      new Error("row-level security policy violated")
    );

    const view = await renderArea();
    selectModel(view, "second-model");
    await flush();

    expect(modelPicker(view)?.value).toBe("first-model");
    expect(view.textContent).toContain("The builder request failed.");
    expect(view.textContent).not.toContain("row-level security");
  });

  it("shows no picker but keeps the conversation when the model list fails to load", async () => {
    stubServerReads([conversationRow()]);
    fetchBuilderModels.mockRejectedValue(new Error("functions down"));
    serverMessages = [savedMessage({ content: "Add a move." })];

    const view = await renderArea();

    expect(modelPicker(view)).toBeNull();
    expect(view.textContent).toContain("Add a move.");
  });
});
