/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

const state = {
  auth: { uid: "gm-1" },
  chat: {
    openChannelId: "ic" as string | undefined,
    setDraft: vi.fn(),
    setOpenChannelId: vi.fn(),
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

vi.mock("api-calls/assistant/gmAssistantClient", () => ({
  fetchAssistantModels: vi.fn(),
  fetchAssistantContextSize: vi.fn(),
  streamAssistantChat: vi.fn(),
  extractOutlineProposal: () => null,
  approximateTokensForChars: (chars: number) =>
    !Number.isFinite(chars) || chars <= 0 ? 0 : Math.ceil(chars / 4),
  AssistantRequestError: class extends Error {
    code: string;
    status: number;
    ref: string | null;
    constructor(
      code: string,
      message: string,
      options: { status: number; ref?: string | null }
    ) {
      super(message);
      this.code = code;
      this.status = options.status;
      this.ref = options.ref ?? null;
    }
  },
}));
vi.mock("api-calls/assistant/listenToConversations", () => ({
  listenToConversations: vi.fn(),
}));
vi.mock("api-calls/assistant/listenToMessages", () => ({
  listenToMessages: vi.fn(),
}));
vi.mock("api-calls/assistant/assistantSettings", () => ({
  fetchAssistantSettings: vi.fn(),
  saveAssistantSettings: vi.fn(),
}));
vi.mock("api-calls/assistant/assistantContextOptions", () => ({
  fetchAssistantContextOptions: vi.fn(),
}));
vi.mock("api-calls/assistant/createConversation", () => ({
  createConversation: vi.fn(),
}));
vi.mock("api-calls/assistant/deleteConversation", () => ({
  deleteConversation: vi.fn(),
}));
vi.mock("../useOutlineDocument", () => ({
  useOutlineDocument: vi.fn(() => ({
    outlineId: null,
    bytes: new Uint8Array(),
    text: "",
    loaded: false,
    failed: false,
    error: null,
    reload: () => {},
  })),
}));
vi.mock("api-calls/assistant/outlineVersions", () => {
  class OutlineVersionGoneError extends Error {}
  return {
    applyOutlineRevision: vi.fn(),
    undoOutlineRevision: vi.fn(),
    OutlineVersionGoneError,
  };
});
vi.mock("api-calls/assistant/saveProposalState", () => ({
  saveProposalState: vi.fn(),
}));
vi.mock("api-calls/assistant/assistantProposals", () => ({
  listenToCampaignProposals: vi.fn(() => () => {}),
  proposalAlreadyApplied: (error: unknown) =>
    error instanceof Error && /already been applied/i.test(error.message),
  saveAssistantProposalState: vi.fn(),
  applyAssistantProposal: vi.fn(),
  proposalEventToDocument: () => null,
}));
// The upload itself is the storage API's business (its own tests and live
// tests); here it answers with the path the drop would store, so the panel's
// own wiring — one conversation for a whole drop (#990), and the paths the
// send carries (#413, #414) — is what this file drives.
vi.mock("api-calls/assistant/assistantImages", () => ({
  uploadAssistantImage: vi.fn(),
  removeAssistantImage: vi.fn(async () => undefined),
  getAssistantImageUrl: vi.fn(),
  validateAssistantImageFile: () => null,
}));

import { GMAssistantPanel } from "../GMAssistantPanel";
import {
  fetchAssistantContextSize,
  fetchAssistantModels,
  streamAssistantChat,
  type AssistantContextSize,
} from "api-calls/assistant/gmAssistantClient";
import { fetchAssistantSettings } from "api-calls/assistant/assistantSettings";
import { listenToConversations } from "api-calls/assistant/listenToConversations";
import { listenToMessages } from "api-calls/assistant/listenToMessages";
import { createConversation } from "api-calls/assistant/createConversation";
import {
  getAssistantImageUrl,
  removeAssistantImage,
  uploadAssistantImage,
} from "api-calls/assistant/assistantImages";
import {
  emptyAssistantContextChoice,
  type AssistantMessageWithId,
} from "api-calls/assistant/_assistant.type";

const theme = createTheme();

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }),
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Drops these files on the panel's composer, as the browser would. */
function dropFiles(view: HTMLDivElement, files: File[]): void {
  const composer = view.querySelector("textarea");
  if (composer) {
    dropFilesOn(composer, files);
  }
}

/** Drops these files on one element of the conversation, as the browser would. */
function dropFilesOn(element: HTMLElement, files: File[]): void {
  const drop = new Event("drop", { bubbles: true }) as Event & {
    dataTransfer?: unknown;
  };
  Object.defineProperty(drop, "dataTransfer", {
    value: { files, types: ["Files"] },
  });
  act(() => {
    element.dispatchEvent(drop);
  });
}

function buttonByLabel(view: HTMLDivElement, label: string): HTMLElement | null {
  return view.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
}

function typeMessage(view: HTMLDivElement, text: string): void {
  const box = view.querySelector("textarea");
  if (!box) {
    throw new Error("no assistant input");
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

const NO_TOOLS_NOTICE =
  "This model can't look things up or propose changes.";

function imageFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
}

// Seam under test: the assistant panel a GM actually uses. Ticket #413's
// attach path had no test here — only the shared thread's own — and this
// file drives a whole drop and send through the panel, which is where the
// images and the conversation they belong to meet (#990).
describe("GM assistant panel images", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;
  let created = 0;
  // The latest messages listener's handlers, so a test can deliver the
  // saved user message the way the listener would (#1231).
  let messagesHandler:
    | { onMessages: (messages: AssistantMessageWithId[]) => void }
    | undefined;

  beforeEach(() => {
    created = 0;
    messagesHandler = undefined;
    vi.mocked(fetchAssistantContextSize).mockResolvedValue({
      items: [],
      totalChars: 0,
      totalTokens: 0,
      instructionChars: 0,
      instructionTokens: 0,
      unavailable: [],
    } as AssistantContextSize);
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [
        { id: "chat-model", contextTokens: 4096 },
        { id: "vision-model", contextTokens: 8192, supportsImages: true },
      ],
    });
    vi.mocked(fetchAssistantSettings).mockResolvedValue({
      model: "chat-model",
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: "vision-model",
      updatedAt: "2026-12-27T00:00:00Z",
    });
    vi.mocked(listenToConversations).mockImplementation(
      (_campaignId, handlers) => {
        handlers.onConversations([]);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(listenToMessages).mockImplementation(
      (_conversationId, handlers) => {
        messagesHandler = handlers;
        handlers.onMessages([]);
        handlers.onLoaded();
        return () => {};
      }
    );
    // A fresh id per call, so two conversations where there should be one
    // shows up as two ids rather than passing by coincidence.
    vi.mocked(createConversation).mockImplementation(async () => {
      created += 1;
      return `conversation-${created}`;
    });
    vi.mocked(uploadAssistantImage).mockImplementation(
      async (uid, conversationId, file) =>
        `${uid}/${conversationId}/${file.name}`
    );
    vi.mocked(streamAssistantChat).mockResolvedValue({
      text: "",
      aborted: false,
    });
    (
      globalThis.URL as unknown as { createObjectURL: () => string }
    ).createObjectURL = () => "blob:preview";
    (
      globalThis.URL as unknown as { revokeObjectURL: () => void }
    ).revokeObjectURL = () => {};
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <GMAssistantPanel campaignId="campaign-1" onClose={() => {}} />
        </ThemeProvider>
      );
    });
    await flush();
    return container as HTMLDivElement;
  }

  it("attaches every image of one drop to one new conversation, in order, and sends them together", async () => {
    const view = await render();

    dropFiles(view, [imageFile("a.png"), imageFile("b.png")]);
    await flush();

    // One conversation for the whole drop, however many images land at once.
    expect(vi.mocked(createConversation)).toHaveBeenCalledTimes(1);
    // Both uploads went to that conversation, in the order dropped.
    expect(vi.mocked(uploadAssistantImage).mock.calls).toEqual([
      ["gm-1", "conversation-1", expect.objectContaining({ name: "a.png" })],
      ["gm-1", "conversation-1", expect.objectContaining({ name: "b.png" })],
    ]);
    expect(view.querySelectorAll("img[alt]").length).toBe(2);

    // The send carries both paths, in the same order, in that conversation.
    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(vi.mocked(streamAssistantChat)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(streamAssistantChat).mock.calls[0][0]).toMatchObject({
      conversationId: "conversation-1",
      imagePaths: [
        "gm-1/conversation-1/a.png",
        "gm-1/conversation-1/b.png",
      ],
    });
  });

  it("starts an image reply with the no-tools notice when the vision model takes no tools, and not a text reply (#994)", async () => {
    // The chat model takes tools; the vision model it would serve an
    // image turn does not. The notice must follow the model that
    // actually serves the reply that is streaming, as the saved
    // reply's own mark (#977) already does once it lands.
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [
        { id: "chat-model", contextTokens: 4096, supportsTools: true },
        {
          id: "vision-model",
          contextTokens: 8192,
          supportsImages: true,
          supportsTools: false,
        },
      ],
    });
    let release: (result: { text: string; aborted: boolean }) => void =
      () => {};
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk }) =>
        new Promise((resolve) => {
          release = resolve;
          onChunk("Seen. ");
        })
    );
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("Seen.");
    expect(view.textContent).toContain(NO_TOOLS_NOTICE);

    await act(async () => {
      release({ text: "Seen.", aborted: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    // A text-only reply is served by the chat model, which takes
    // tools: it streams with no notice.
    let releaseText: (result: { text: string; aborted: boolean }) => void =
      () => {};
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk }) =>
        new Promise((resolve) => {
          releaseText = resolve;
          onChunk("Just words.");
        })
    );
    typeMessage(view, "Anything else?");
    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("Just words.");
    expect(view.textContent).not.toContain(NO_TOOLS_NOTICE);

    await act(async () => {
      releaseText({ text: "Just words.", aborted: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();
  });

  it("does not relabel an old unmarked reply while an image reply streams (#1239)", async () => {
    // The chat model takes tools; the vision model serving an image
    // turn does not. An old reply saved before the per-reply mark
    // (#977) follows the chat model, so the vision model's notice must
    // land on the streaming reply alone, never flicker onto it.
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [
        { id: "chat-model", contextTokens: 4096, supportsTools: true },
        {
          id: "vision-model",
          contextTokens: 8192,
          supportsImages: true,
          supportsTools: false,
        },
      ],
    });
    let release: (result: { text: string; aborted: boolean }) => void =
      () => {};
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk }) =>
        new Promise((resolve) => {
          release = resolve;
          onChunk("Seen. ");
        })
    );
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    act(() => {
      messagesHandler?.onMessages([
        {
          id: "m-old",
          conversationId: "conversation-1",
          role: "assistant",
          content: "An earlier reply.",
          stoppedPartway: false,
          proposalState: null,
          appliedVersionId: null,
          imagePaths: [],
          createdAt: "2026-12-28T00:00:00Z",
        },
      ]);
    });
    await flush();

    // Before the image turn streams, the old reply carries no notice:
    // the chat model that answers for it takes tools.
    expect(view.textContent).toContain("An earlier reply.");
    expect(view.textContent).not.toContain(NO_TOOLS_NOTICE);

    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // While the image reply streams, the notice shows once — on the
    // streaming reply, after the old reply's text — and nowhere else.
    const streaming = view.textContent ?? "";
    expect(streaming).toContain("Seen.");
    expect(streaming.split(NO_TOOLS_NOTICE)).toHaveLength(2);
    expect(streaming.indexOf(NO_TOOLS_NOTICE)).toBeGreaterThan(
      streaming.indexOf("An earlier reply.")
    );
    expect(streaming.indexOf(NO_TOOLS_NOTICE)).toBeLessThan(
      streaming.indexOf("Seen.")
    );

    await act(async () => {
      release({ text: "Seen.", aborted: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();
  });

  it("attaches an image dropped anywhere in the conversation, not only on the composer", async () => {
    const view = await render();

    // The no-conversation line sits in the message area, far from the
    // composer strip: a drop there is still "into the conversation" (#991).
    const messageArea = [...view.querySelectorAll("*")].find(
      (element) =>
        element.textContent ===
        "Start a new conversation to think the story through."
    ) as HTMLElement | undefined;
    if (!messageArea) {
      throw new Error("no message area");
    }
    // A real browser refuses the drop unless dragover is prevented, so the
    // conversation must accept the drag before the drop lands.
    const dragOver = new Event("dragover", { bubbles: true, cancelable: true }) as Event & {
      dataTransfer?: unknown;
    };
    Object.defineProperty(dragOver, "dataTransfer", {
      value: { files: [], types: ["Files"] },
    });
    act(() => {
      messageArea.dispatchEvent(dragOver);
    });
    expect(dragOver.defaultPrevented).toBe(true);
    dropFilesOn(messageArea, [imageFile("dropped.png")]);
    await flush();

    expect(vi.mocked(createConversation)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(uploadAssistantImage).mock.calls).toEqual([
      ["gm-1", "conversation-1", expect.objectContaining({ name: "dropped.png" })],
    ]);
    expect(view.querySelectorAll("img[alt]").length).toBe(1);
  });

  it("removes no stored file when the panel closes while a reply carrying a picture is still streaming (#1231)", async () => {
    // The reply never settles in this test: the panel closes mid-stream,
    // after the user message — and the picture it carries — is saved.
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk }) =>
        new Promise<{ text: string; aborted: boolean }>(() => {
          onChunk("Looking…");
        })
    );
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    typeMessage(view, "What is this?");
    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(vi.mocked(streamAssistantChat)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(streamAssistantChat).mock.calls[0][0]).toMatchObject({
      message: "What is this?",
      imagePaths: ["gm-1/conversation-1/a.png"],
    });
    expect(view.textContent).toContain("Looking…");

    act(() => root?.unmount());
    root = undefined;

    expect(vi.mocked(removeAssistantImage)).not.toHaveBeenCalled();
  });

  it("keeps a failed send's picture for a retry, then removes it when the panel closes unsent (#1231)", async () => {
    vi.mocked(streamAssistantChat).mockRejectedValue(
      new Error("upstream refused")
    );
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    typeMessage(view, "What is this?");
    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // The send failed before any message owned the picture: it stays on
    // the composer for a retry, and nothing has been deleted yet.
    expect(vi.mocked(removeAssistantImage)).not.toHaveBeenCalled();
    expect(view.querySelector('img[alt="a.png"]')).not.toBeNull();

    // Closing the panel now removes it: no saved message owns it.
    act(() => root?.unmount());
    root = undefined;

    expect(vi.mocked(removeAssistantImage)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(removeAssistantImage)).toHaveBeenCalledWith(
      "gm-1/conversation-1/a.png"
    );
  });

  it("does not restore a picture whose send failed after the server saved it (#1231)", async () => {
    // The server saves the user message with its pictures before the
    // work that can still fail (context, upstream): the listener
    // delivers that saved message, then the stream fails. The picture
    // is the saved message's — restoring it for a "retry" would
    // duplicate the message, and closing the panel must not delete it.
    vi.mocked(getAssistantImageUrl).mockResolvedValue("blob:saved");
    vi.mocked(streamAssistantChat).mockImplementation(async () => {
      messagesHandler?.onMessages([
        {
          id: "m-user-1",
          conversationId: "conversation-1",
          role: "user",
          content: "What is this?",
          stoppedPartway: false,
          proposalState: null,
          appliedVersionId: null,
          imagePaths: ["gm-1/conversation-1/a.png"],
          createdAt: "2026-12-28T00:00:00Z",
        },
      ]);
      throw new Error("upstream failed after the save");
    });
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    typeMessage(view, "What is this?");
    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // Not restored to the composer, and nothing deleted.
    expect(view.querySelector('img[alt="a.png"]')).toBeNull();
    expect(vi.mocked(removeAssistantImage)).not.toHaveBeenCalled();

    act(() => root?.unmount());
    root = undefined;

    expect(vi.mocked(removeAssistantImage)).not.toHaveBeenCalled();
  });

  it("keeps a picture dropped while a reply streams whose name matches an earlier saved picture (#1248)", async () => {
    // The GM sends a picture named a.png; while that reply still
    // streams, they drop a different picture also named a.png for the
    // next message. Uploads replace by name, so both store to the same
    // path. When the message list refreshes (the streaming reply's
    // user message is saved), the new picture must stay in the
    // composer: ownership belongs to the batch handed over for the
    // in-flight send, not to every pending picture whose path matches
    // any saved message.
    let release: (result: { text: string; aborted: boolean }) => void =
      () => {};
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk }) =>
        new Promise<{ text: string; aborted: boolean }>((resolve) => {
          release = resolve;
          onChunk("Looking…");
        })
    );
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    typeMessage(view, "What is this?");
    act(() => {
      buttonByLabel(view, "Send to assistant")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // The server saves the user message with its picture while the
    // reply streams.
    const savedUserMessage: AssistantMessageWithId = {
      id: "m-user-1",
      conversationId: "conversation-1",
      role: "user",
      content: "What is this?",
      stoppedPartway: false,
      proposalState: null,
      appliedVersionId: null,
      imagePaths: ["gm-1/conversation-1/a.png"],
      createdAt: "2026-12-28T00:00:00Z",
    };
    act(() => {
      messagesHandler?.onMessages([savedUserMessage]);
    });
    await flush();

    // While the reply is still streaming, a different a.png is dropped
    // for the next message.
    dropFiles(view, [imageFile("a.png")]);
    await flush();
    expect(view.querySelector('img[alt="a.png"]')).not.toBeNull();

    // The message list refreshes again (the saved reply lands beside
    // the first user message).
    act(() => {
      messagesHandler?.onMessages([
        savedUserMessage,
        {
          id: "m-assistant-1",
          conversationId: "conversation-1",
          role: "assistant",
          content: "Looking…",
          stoppedPartway: false,
          proposalState: null,
          appliedVersionId: null,
          imagePaths: [],
          createdAt: "2026-12-28T00:01:00Z",
        },
      ]);
    });
    await flush();

    // The newly dropped picture stays in the composer, and refreshing
    // the list removed nothing from storage.
    expect(view.querySelector('img[alt="a.png"]')).not.toBeNull();
    expect(vi.mocked(removeAssistantImage)).not.toHaveBeenCalled();

    await act(async () => {
      release({ text: "Looking…", aborted: false });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();
  });

  it("removes the stored file when a picture's upload finishes after the panel closes (#1259)", async () => {
    // The upload resolves only after the panel has closed: the file it
    // stored belongs to no message, so closing must mark the picture
    // cancelled and its arrival must delete the stored bytes.
    let releaseUpload: (path: string) => void = () => {};
    vi.mocked(uploadAssistantImage).mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          releaseUpload = resolve;
        })
    );
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    expect(vi.mocked(uploadAssistantImage)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(removeAssistantImage)).not.toHaveBeenCalled();

    act(() => root?.unmount());
    root = undefined;

    await act(async () => {
      releaseUpload("gm-1/conversation-1/a.png");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    expect(vi.mocked(removeAssistantImage)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(removeAssistantImage)).toHaveBeenCalledWith(
      "gm-1/conversation-1/a.png"
    );
  });

  it("removes a picture that was attached but never sent when the panel closes (#1231)", async () => {
    const view = await render();

    dropFiles(view, [imageFile("a.png")]);
    await flush();
    expect(vi.mocked(streamAssistantChat)).not.toHaveBeenCalled();

    act(() => root?.unmount());
    root = undefined;

    expect(vi.mocked(removeAssistantImage)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(removeAssistantImage)).toHaveBeenCalledWith(
      "gm-1/conversation-1/a.png"
    );
  });
});
