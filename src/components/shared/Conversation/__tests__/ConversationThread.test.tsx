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
  composerDisabled?: boolean;
  keepInputOnFailure?: boolean;
}) {
  const [messages, setMessages] = useState(initialMessages);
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
    options: { composerDisabled?: boolean; keepInputOnFailure?: boolean } = {}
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
