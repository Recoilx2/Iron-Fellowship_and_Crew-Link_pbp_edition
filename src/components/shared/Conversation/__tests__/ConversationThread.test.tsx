/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { ConversationRequestError } from "api-calls/conversation/aiClient";
import { ConversationThread, type ConversationThreadMessage } from "../ConversationThread";
import { useConversationStream, type ConversationStreamReply } from "../useConversationStream";
import { toConversationFailure } from "../conversationFailure";
import { ConversationModelPicker } from "../ConversationModelPicker";
import { typeMessage } from "./testUtils";

const theme = createTheme();

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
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

function pressEnter(view: HTMLDivElement) {
  const box = view.querySelector("textarea");
  if (!box) {
    throw new Error("no conversation input");
  }
  act(() => {
    box.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    );
  });
}

const initialMessages: ConversationThreadMessage[] = [
  {
    id: "m-user-1",
    role: "user",
    content: "How do stress rolls work here?",
    stoppedPartway: false,
  },
];

/**
 * A conversation outside any campaign, driven by the fake stream the
 * test hands it: the finished reply lands in the message list the way
 * a messages listener would deliver it.
 */
function Harness(props: {
  streamReply: ConversationStreamReply;
  composerDisabled?: boolean;
  keepInputOnFailure?: boolean;
  /** A notice the thread shows at the start of each assistant reply. */
  assistantReplyNotice?: string;
  /** Extra messages seeded beside the opening user message. */
  extraMessages?: ConversationThreadMessage[];
}) {
  const [messages, setMessages] = useState([
    ...initialMessages,
    ...(props.extraMessages ?? []),
  ]);
  const stream = useConversationStream({
    conversationId: "ruleset-conversation-1",
    keepInputOnFailure: props.keepInputOnFailure,
    messages,
    streamReply: async (args) => {
      const result = (await props.streamReply(args)) as
        | { text: string; aborted: boolean }
        | undefined;
      if (result?.text) {
        setMessages((previous) => [
          ...previous,
          {
            id: "m-reply-1",
            role: "assistant" as const,
            content: result.text,
            stoppedPartway: result.aborted,
          },
        ]);
      }
      return result;
    },
    toFailure: (error) =>
      toConversationFailure(error, {
        messagesByCode: { UPSTREAM_ERROR: "The request failed." },
      }),
    estimateTokens: (chars: number) => Math.ceil(chars / 4),
  });
  return (
    <ConversationThread
      conversations={[
        { id: "ruleset-conversation-1", title: "Ruleset help" },
      ]}
      selectedId={"ruleset-conversation-1"}
      onSelectConversation={() => {}}
      onNewConversation={() => {}}
      onDeleteConversation={() => {}}
      messages={messages}
      input={stream.input}
      onInputChange={stream.setInput}
      streamingText={stream.streamingText}
      failure={stream.failure}
      onDismissFailure={stream.clearFailure}
      onSend={() => void stream.send()}
      onStop={stream.stop}
      composerDisabled={props.composerDisabled}
      inputPlaceholder={"Ask about the ruleset…"}
      caption={"Requests go to builder.example via this server."}
      assistantReplyNotice={props.assistantReplyNotice}
    />
  );
}

// Seam under test: the shared conversation thread outside a campaign.
// It takes a conversation and a stream, not a campaign id: sending
// streams chunk by chunk, Stop aborts the signal, and a failed stream
// shows only the mapped failure text with its reference.
describe("shared ConversationThread", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render(
    streamReply: ConversationStreamReply,
    options: {
      composerDisabled?: boolean;
      keepInputOnFailure?: boolean;
      assistantReplyNotice?: string;
      extraMessages?: ConversationThreadMessage[];
    } = {}
  ) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <Harness streamReply={streamReply} {...options} />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  it("streams a reply for a non-campaign conversation", async () => {
    const calls: Array<{ conversationId: string; message: string }> = [];
    const view = render(async ({ conversationId, message, onChunk }) => {
      calls.push({ conversationId, message });
      onChunk("Stress ");
      onChunk("rolls use +heart.");
      return { text: "Stress rolls use +heart.", aborted: false };
    });

    expect(view.textContent).toContain("Ruleset help");
    expect(view.textContent).toContain("How do stress rolls work here?");
    expect(view.textContent).toContain(
      "Requests go to builder.example via this server."
    );

    typeMessage(view, "And on a miss?");
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(calls).toEqual([
      { conversationId: "ruleset-conversation-1", message: "And on a miss?" },
    ]);
    expect(view.textContent).toContain("Stress rolls use +heart.");
  });

  it("shows Stop while streaming and aborts the signal on click", async () => {
    const seen: { signal: AbortSignal | null } = { signal: null };
    const view = render(
      ({ signal, onChunk }) =>
        new Promise<{ text: string; aborted: boolean }>((resolve) => {
          seen.signal = signal;
          onChunk("Partial ");
          signal.addEventListener("abort", () => {
            resolve({ text: "Partial ", aborted: true });
          });
        })
    );

    typeMessage(view, "Take your time");
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("Partial ");
    act(() => {
      buttonByLabel(view, "Stop reply").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(seen.signal?.aborted).toBe(true);
    await flush();

    expect(view.textContent).toContain("(stopped)");
    expect(
      view.querySelectorAll('button[aria-label="Stop reply"]')
    ).toHaveLength(0);
  });

  it("shows the mapped failure with its reference, never the raw error text", async () => {
    const view = render(async () => {
      throw new ConversationRequestError(
        "UPSTREAM_ERROR",
        "connect ECONNREFUSED secret-host",
        { status: 502, ref: "ZZ9Q12" }
      );
    });

    typeMessage(view, "Hello?");
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("The request failed.");
    expect(view.textContent).toContain("ZZ9Q12");
    expect(view.textContent).not.toContain("ECONNREFUSED");
  });

  it("leaves the composer enabled and clears the box on a failed send by default (#732)", async () => {
    const view = render(async () => {
      throw new ConversationRequestError(
        "UPSTREAM_ERROR",
        "connect ECONNREFUSED secret-host",
        { status: 502, ref: "ZZ9Q12" }
      );
    });

    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.disabled).toBe(false);

    typeMessage(view, "Hello?");
    expect(
      (buttonByLabel(view, "Send message") as HTMLButtonElement).disabled
    ).toBe(false);
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(box?.value).toBe("");
    expect(view.textContent).toContain("The request failed.");
  });

  it("keeps the typed text on a failed send when keepInputOnFailure is set (#732)", async () => {
    const view = render(
      async () => {
        throw new ConversationRequestError(
          "UPSTREAM_ERROR",
          "connect ECONNREFUSED secret-host",
          { status: 502, ref: "ZZ9Q12" }
        );
      },
      { keepInputOnFailure: true }
    );

    typeMessage(view, "Hello?");
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.value).toBe("Hello?");
    expect(view.textContent).toContain("The request failed.");
    expect(view.textContent).toContain("(ref: ZZ9Q12)");
  });

  it("clears the kept text after a successful send when keepInputOnFailure is set (#732)", async () => {
    const view = render(
      async ({ onChunk }) => {
        onChunk("Done.");
        return { text: "Done.", aborted: false };
      },
      { keepInputOnFailure: true }
    );

    typeMessage(view, "Hello?");
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.value).toBe("");
    expect(view.textContent).toContain("Done.");
  });

  it("keeps text typed during streaming after a kept send succeeds (#732)", async () => {
    let finish: ((value: { text: string; aborted: boolean }) => void) | null =
      null;
    const view = render(
      () =>
        new Promise<{ text: string; aborted: boolean }>((resolve) => {
          finish = resolve;
        }),
      { keepInputOnFailure: true }
    );

    typeMessage(view, "First draft");
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();
    // While the reply streams, the creator starts a new message.
    typeMessage(view, "Second draft");
    act(() => {
      finish?.({ text: "Reply.", aborted: false });
    });
    await flush();

    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.value).toBe("Second draft");
  });

  function renderBareThread(emptyHistoryText?: string) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ConversationThread
            conversations={[]}
            selectedId={null}
            onSelectConversation={() => {}}
            onNewConversation={() => {}}
            onDeleteConversation={() => {}}
            messages={[]}
            input={""}
            onInputChange={() => {}}
            streamingText={null}
            failure={null}
            onDismissFailure={() => {}}
            onSend={() => {}}
            onStop={() => {}}
            {...(emptyHistoryText !== undefined ? { emptyHistoryText } : {})}
          />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  it("says there are no earlier conversations in the history menu when emptyHistoryText is passed and none exist (#773)", async () => {
    const view = renderBareThread("No earlier conversations yet");
    act(() => {
      buttonByLabel(view, "Conversations").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    const entry = Array.from(
      view.querySelectorAll('[role="menuitem"]')
    ).find(
      (candidate) => candidate.textContent?.trim() === "No earlier conversations yet"
    );
    expect(entry).toBeTruthy();
  });

  it("renders the history menu as today with no empty text when no emptyHistoryText is passed (#773)", async () => {
    const view = renderBareThread();
    act(() => {
      buttonByLabel(view, "Conversations").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.querySelectorAll('[role="menuitem"]')).toHaveLength(0);
    expect(view.textContent).not.toContain("No earlier conversations yet");
  });

  it("disables the message box and Send when composerDisabled is set (#732)", () => {
    const view = render(
      async () => ({ text: "unused", aborted: false }),
      { composerDisabled: true }
    );

    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.disabled).toBe(true);
    expect(
      (buttonByLabel(view, "Send message") as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it("starts a fallback reply with the no-tools notice (#410)", async () => {
    const notice = "This model can't look things up or propose changes.";
    const view = render(
      async ({ onChunk }) => {
        onChunk("Hello there.");
        return { text: "Hello there.", aborted: false };
      },
      {
        assistantReplyNotice: notice,
        extraMessages: [
          {
            id: "m-a-0",
            role: "assistant",
            content: "Earlier reply.",
            stoppedPartway: false,
          },
        ],
      }
    );

    // A saved fallback reply starts with the notice, ahead of its text.
    const saved = view.textContent ?? "";
    expect(saved).toContain(notice);
    expect(saved.indexOf(notice)).toBeLessThan(saved.indexOf("Earlier reply."));

    // The reply streaming in starts with the notice too.
    typeMessage(view, "And now?");
    act(() => {
      buttonByLabel(view, "Send message").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();
    const streaming = view.textContent ?? "";
    expect(streaming.indexOf(notice)).toBeLessThan(
      streaming.indexOf("Hello there.")
    );
  });

  it("a saved reply's own notice, null included, beats the thread notice (#977)", async () => {
    const threadNotice = "THREADNOTICE the chosen model cannot look things up.";
    const ownNotice = "OWNNOTICE this reply's model could not look things up.";
    const view = render(async () => ({ text: "Hi.", aborted: false }), {
      assistantReplyNotice: threadNotice,
      extraMessages: [
        {
          id: "m-a-own",
          role: "assistant",
          content: "Own-notice reply.",
          stoppedPartway: false,
          assistantReplyNotice: ownNotice,
        },
        {
          id: "m-a-null",
          role: "assistant",
          content: "Null-notice reply.",
          stoppedPartway: false,
          assistantReplyNotice: null,
        },
        {
          id: "m-a-absent",
          role: "assistant",
          content: "Fallback-notice reply.",
          stoppedPartway: false,
        },
      ],
    });

    const saved = view.textContent ?? "";
    // The reply carrying its own words shows them, ahead of its text,
    // and the thread's notice is not shown for it.
    expect(saved.indexOf(ownNotice)).toBeGreaterThanOrEqual(0);
    expect(saved.indexOf(ownNotice)).toBeLessThan(
      saved.indexOf("Own-notice reply.")
    );
    // The null-carrying reply shows neither notice: the thread's
    // notice first appears at the reply with none of its own.
    expect(saved.indexOf(threadNotice)).toBeGreaterThan(
      saved.indexOf("Null-notice reply.")
    );
    expect(saved.indexOf(threadNotice)).toBeLessThan(
      saved.indexOf("Fallback-notice reply.")
    );
    // Exactly one thread notice (the fallback reply's) and one own
    // notice are shown in the whole thread.
    expect(saved.split(threadNotice)).toHaveLength(2);
    expect(saved.split(ownNotice)).toHaveLength(2);
  });

  it("shows no notice when the thread is given none", async () => {
    const view = render(async () => ({ text: "Hi.", aborted: false }), {
      extraMessages: [
        {
          id: "m-a-0",
          role: "assistant",
          content: "Earlier reply.",
          stoppedPartway: false,
        },
      ],
    });
    expect(view.textContent).toContain("Earlier reply.");
    expect(view.textContent).not.toContain("can't look things up");
  });
});


/**
 * A thread that takes images (spec #251, #413): the GM's attachments sit on
 * the composer with Remove on each, a drop attaches files, a refusal shows
 * above the composer, and a saved message shows the thumbnails it carries.
 */
function ImageHarness(props: {
  streamReply: ConversationStreamReply;
  pending: Array<{
    key: string;
    name: string;
    previewUrl: string;
    path: string | null;
    uploading?: boolean;
  }>;
  error?: string | null;
  messages?: ConversationThreadMessage[];
  onAttach?: (files: File[]) => void;
  onRemove?: (key: string) => void;
  loadUrl?: (path: string) => Promise<string>;
}) {
  const [messages, setMessages] = useState(props.messages ?? []);
  const stream = useConversationStream({
    conversationId: "assistant-conversation-1",
    messages,
    streamReply: async (args) => {
      const result = (await props.streamReply(args)) as
        | { text: string; aborted: boolean }
        | undefined;
      if (result?.text) {
        setMessages((previous) => [
          ...previous,
          {
            id: "m-reply-1",
            role: "assistant" as const,
            content: result.text,
            stoppedPartway: result.aborted,
          },
        ]);
      }
      return result;
    },
    attachedImages: () =>
      props.pending.flatMap((image) => (image.path ? [image.path] : [])),
    toFailure: (error) =>
      toConversationFailure(error, {
        messagesByCode: { UPSTREAM_ERROR: "The request failed." },
      }),
    estimateTokens: (chars: number) => Math.ceil(chars / 4),
  });
  return (
    <ConversationThread
      conversations={[{ id: "assistant-conversation-1", title: "Map talk" }]}
      selectedId={"assistant-conversation-1"}
      onSelectConversation={() => {}}
      onNewConversation={() => {}}
      onDeleteConversation={() => {}}
      messages={messages}
      input={stream.input}
      onInputChange={stream.setInput}
      streamingText={stream.streamingText}
      failure={stream.failure}
      onDismissFailure={stream.clearFailure}
      onSend={() => void stream.send()}
      onStop={stream.stop}
      sendLabel={"Send to assistant"}
      inputPlaceholder={"Ask the assistant…"}
      images={{
        pending: props.pending,
        error: props.error ?? null,
        onAttach: props.onAttach ?? (() => {}),
        onRemove: props.onRemove ?? (() => {}),
      }}
      messageImages={props.loadUrl ? { loadUrl: props.loadUrl } : undefined}
    />
  );
}

describe("shared ConversationThread images (#413)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function renderImages(props: Parameters<typeof ImageHarness>[0]) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ImageHarness {...props} />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  it("shows an attached thumbnail and sends images with no text at all", async () => {
    const calls: Array<{ message: string; imagePaths: string[] }> = [];
    const view = renderImages({
      pending: [
        {
          key: "image-1",
          name: "map.png",
          previewUrl: "blob:preview-1",
          path: "gm-1/conversation-1/map.png",
        },
      ],
      streamReply: async ({ message, imagePaths, onChunk }) => {
        calls.push({ message, imagePaths });
        onChunk("That is the harbour.");
        return { text: "That is the harbour.", aborted: false };
      },
    });

    // The pending upload shows as a thumbnail before sending.
    const thumbnail = view.querySelector('img[alt="map.png"]');
    expect(thumbnail?.getAttribute("src")).toBe("blob:preview-1");
    expect(buttonByLabel(view, "Remove map.png")).toBeTruthy();

    // A message may be images only: Send works with an empty composer.
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(calls).toEqual([
      { message: "", imagePaths: ["gm-1/conversation-1/map.png"] },
    ]);
    expect(view.textContent).toContain("That is the harbour.");
  });

  it("attaches the files dropped on the composer and reports a refusal", () => {
    const attached: string[] = [];
    const removed: string[] = [];
    const view = renderImages({
      pending: [
        {
          key: "image-1",
          name: "map.png",
          previewUrl: "blob:preview-1",
          path: "gm-1/conversation-1/map.png",
        },
      ],
      error: "Images must be PNG, JPEG, GIF or WebP.",
      streamReply: async () => undefined,
      onAttach: (files) => attached.push(...files.map((file) => file.name)),
      onRemove: (key) => removed.push(key),
    });

    const file = new File([new Uint8Array([1, 2, 3])], "handout.png", {
      type: "image/png",
    });
    const drop = new Event("drop", { bubbles: true }) as Event & {
      dataTransfer?: unknown;
    };
    Object.defineProperty(drop, "dataTransfer", {
      value: { files: [file], types: ["Files"] },
    });
    act(() => {
      view.querySelector("textarea")?.dispatchEvent(drop);
    });
    expect(attached).toEqual(["handout.png"]);

    // The refusal the caller reports shows with its message.
    expect(view.textContent).toContain(
      "Images must be PNG, JPEG, GIF or WebP."
    );

    act(() => {
      buttonByLabel(view, "Remove map.png").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(removed).toEqual(["image-1"]);
  });

  it("shows the thumbnails a saved message carries, and sends while an upload runs never", async () => {
    const view = renderImages({
      pending: [],
      messages: [
        {
          id: "m-user-1",
          role: "user",
          content: "",
          stoppedPartway: false,
          imagePaths: ["gm-1/conversation-1/map.png"],
        },
      ],
      streamReply: async () => undefined,
      loadUrl: async () => "blob:saved-1",
    });
    await flush();

    const saved = view.querySelector('img[alt="Attached image 1"]');
    expect(saved?.getAttribute("src")).toBe("blob:saved-1");
  });

  it("will not send while an image is still uploading", async () => {
    const calls: Array<{ message: string; imagePaths: string[] }> = [];
    const view = renderImages({
      pending: [
        {
          key: "image-1",
          name: "map.png",
          previewUrl: "blob:preview-1",
          path: null,
          uploading: true,
        },
      ],
      streamReply: async ({ message, imagePaths }) => {
        calls.push({ message, imagePaths });
        return undefined;
      },
    });
    // Text alone would send; an upload still running holds it back, so an
    // image never reaches a message without its bytes.
    typeMessage(view, "Here is the map");
    expect(buttonByLabel(view, "Send to assistant").disabled).toBe(true);

    // Enter holds back exactly as the Send button does (#1231): pressing
    // it mid-upload must not send the text without its picture.
    pressEnter(view);
    await flush();
    expect(calls).toEqual([]);
    expect(view.querySelector("textarea")?.value).toBe("Here is the map");
  });

  it("sends on Enter once an attached image has finished uploading (#1231)", async () => {
    const calls: Array<{ message: string; imagePaths: string[] }> = [];
    const view = renderImages({
      pending: [
        {
          key: "image-1",
          name: "map.png",
          previewUrl: "blob:preview-1",
          path: "gm-1/conversation-1/map.png",
          uploading: false,
        },
      ],
      streamReply: async ({ message, imagePaths, onChunk }) => {
        calls.push({ message, imagePaths });
        onChunk("That is the harbour.");
        return { text: "That is the harbour.", aborted: false };
      },
    });

    typeMessage(view, "Here is the map");
    pressEnter(view);
    await flush();

    expect(calls).toEqual([
      {
        message: "Here is the map",
        imagePaths: ["gm-1/conversation-1/map.png"],
      },
    ]);
  });
});

// Seam under test: the shared model picker. The parent owns the model
// list and the choice; the picker only reports a change.
describe("shared ConversationModelPicker", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  it("shows the chosen model and reports a change", async () => {
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ConversationModelPicker
            models={[{ id: "cheap-model" }, { id: "smart-model" }]}
            value={"smart-model"}
            onChange={onChange}
          />
        </ThemeProvider>
      );
    });
    await flush();

    const picker = container.querySelector(
      'select[aria-label="Model"]'
    ) as HTMLSelectElement | null;
    expect(picker?.value).toBe("smart-model");

    const setter = Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value"
    )?.set;
    act(() => {
      setter?.call(picker, "cheap-model");
      picker?.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(onChange).toHaveBeenCalledWith("cheap-model");
  });

  it("marks a model the server says takes images, keeping its value bare (#382)", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ConversationModelPicker
            models={[
              { id: "cheap-model" },
              { id: "vision-model", supportsImages: true },
            ]}
            value={"cheap-model"}
            onChange={() => undefined}
          />
        </ThemeProvider>
      );
    });
    await flush();

    const options = [...container.querySelectorAll("option")].map(
      (option) => ({
        value: option.value,
        text: option.textContent,
      })
    );
    expect(options).toEqual([
      { value: "cheap-model", text: "cheap-model" },
      { value: "vision-model", text: "vision-model (images)" },
    ]);
  });
});
