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
  };
});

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
// sending with no conversation open starts one.
describe("BuilderConversationArea", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    serverMessages = [];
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
});
