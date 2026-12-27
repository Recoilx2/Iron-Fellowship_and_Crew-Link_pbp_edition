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
    options?: { assistantReplyNotice?: string; extraMessages?: ConversationThreadMessage[] }
  ) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <Harness
            streamReply={streamReply}
            assistantReplyNotice={options?.assistantReplyNotice}
            extraMessages={options?.extraMessages}
          />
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
