/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

const state = {
  auth: { uid: "gm-1" },
  campaigns: {
    currentCampaign: {
      currentCampaignId: "campaign-1",
      currentCampaign: { gmIds: ["gm-1"] } as { gmIds: string[] },
    },
  },
  chat: {
    openChannelId: "ic" as string | undefined,
    drafts: {} as Record<string, string>,
    setDraft: vi.fn((channelId: string, text: string) => {
      if (text.length === 0) {
        delete state.chat.drafts[channelId];
      } else {
        state.chat.drafts[channelId] = text;
      }
    }),
    setOpenChannelId: vi.fn((channelId: string) => {
      state.chat.openChannelId = channelId;
    }),
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

vi.mock("api-calls/assistant/gmAssistantClient", () => ({
  fetchAssistantModels: vi.fn(),
  fetchAssistantContextSize: vi.fn(),
  streamAssistantChat: vi.fn(),
  // Faithful copy of the marker extraction: revision replies carry the
  // proposal between markers, ordinary replies carry none.
  extractOutlineProposal: (reply: string) => {
    const begin = "<<<OUTLINE-BEGIN>>>";
    const end = "<<<OUTLINE-END>>>";
    const start = reply.indexOf(begin);
    const stop = reply.lastIndexOf(end);
    if (start < 0 || stop < 0 || stop <= start + begin.length) return null;
    const proposed = reply.slice(start + begin.length, stop).trim();
    return proposed.length > 0 ? proposed : null;
  },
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
  useOutlineDocument: vi.fn(),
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
  // Faithful copy of the event mapping: an event with both ids saved
  // becomes a document, one without them is dropped.
  proposalEventToDocument: (event: {
    type: string;
    proposalId: string | null;
    messageId: string | null;
    kind: string;
    state: "pending" | "invalid";
    proposal: unknown;
    problem?: string;
  }) =>
    event.type === "proposal" && event.proposalId && event.messageId
      ? {
          id: event.proposalId,
          messageId: event.messageId,
          kind: event.kind,
          proposal: event.proposal,
          state: event.state,
          problem: event.problem ?? null,
          appliedAutomatically: false,
          createdAt: "",
        }
      : null,
}));

import { GMAssistant } from "../GMAssistant";
import {
  AssistantRequestError,
  fetchAssistantContextSize,
  fetchAssistantModels,
  type AssistantContextSize,
} from "api-calls/assistant/gmAssistantClient";
import {
  fetchAssistantSettings,
  saveAssistantSettings,
} from "api-calls/assistant/assistantSettings";
import { listenToConversations } from "api-calls/assistant/listenToConversations";
import { listenToMessages } from "api-calls/assistant/listenToMessages";
import { fetchAssistantContextOptions } from "api-calls/assistant/assistantContextOptions";
import { createConversation } from "api-calls/assistant/createConversation";
import { deleteConversation } from "api-calls/assistant/deleteConversation";
import { emptyAssistantContextChoice } from "api-calls/assistant/_assistant.type";
import { useOutlineDocument } from "../useOutlineDocument";
import {
  applyOutlineRevision,
  undoOutlineRevision,
} from "api-calls/assistant/outlineVersions";
import { saveProposalState } from "api-calls/assistant/saveProposalState";

const theme = createTheme();

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function mockViewport(width: number) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const minWidth = query.match(/min-width:\s*([\d.]+)px/);
      const maxWidth = query.match(/max-width:\s*([\d.]+)px/);
      let matches = true;
      if (minWidth) {
        matches = width >= parseFloat(minWidth[1]);
      } else if (maxWidth) {
        matches = width <= parseFloat(maxWidth[1]);
      }
      return {
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      };
    },
  });
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function selectModel(view: HTMLDivElement, id: string) {
  const picker = view.querySelector(
    'select[aria-label="Model"]'
  ) as HTMLSelectElement | null;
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

// Seam under test: the panel header. The model list comes from the
// server; the GM's choice is saved to assistant_settings beside their
// saved context choice. When the server has no model server the panel
// says so plainly, and every other failure shows a short generic
// message with the reference code.
describe("GMAssistant model picker", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  const savedContext = emptyAssistantContextChoice();

  beforeEach(() => {
    vi.mocked(useOutlineDocument).mockReturnValue({
      outlineId: "outline-1",
      bytes: new Uint8Array(),
      text: "Act one: the bell rings.",
      loaded: true,
      failed: false,
      error: null,
      reload: () => {},
    });
    mockViewport(1400);
    state.auth.uid = "gm-1";
    state.campaigns.currentCampaign.currentCampaign = { gmIds: ["gm-1"] };
    vi.mocked(fetchAssistantContextSize).mockResolvedValue({
      items: [],
      totalChars: 0,
      totalTokens: 0,
      instructionChars: 0,
      instructionTokens: 0,
      unavailable: [],
    } as AssistantContextSize);
    vi.mocked(fetchAssistantModels).mockResolvedValue({ endpointHost: "llm.example:8443", models: [
      { id: "m1", contextTokens: 4096 },
      { id: "m2", contextTokens: 16384 },
    ] });
    vi.mocked(fetchAssistantSettings).mockResolvedValue({
      model: "m2",
      context: savedContext,
      approvalMode: "explicit",
      visionModel: null,
      updatedAt: "2026-11-14T00:00:00Z",
    });
    vi.mocked(saveAssistantSettings).mockResolvedValue(undefined);
    vi.mocked(listenToConversations).mockImplementation(
      (_campaignId, handlers) => {
        handlers.onConversations([]);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(listenToMessages).mockImplementation(
      (_conversationId, handlers) => {
        handlers.onMessages([]);
        handlers.onLoaded();
        return () => {};
      }
    );
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <GMAssistant />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  async function renderAndOpen() {
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    return view;
  }

  it("shows a generic error with a reference when saving settings fails", async () => {
    vi.mocked(saveAssistantSettings).mockRejectedValue(
      new Error("row-level security policy violated")
    );
    const view = await renderAndOpen();

    selectModel(view, "m1");
    await flush();

    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(view.textContent).not.toContain("row-level security");
  });

  it("puts the context choice back and shows a generic error with a reference when saving it fails", async () => {
    vi.mocked(fetchAssistantContextOptions).mockResolvedValue({
      worldId: "world-1",
      outlineAvailable: true,
      lore: [],
      npcs: [],
      locations: [],
      notes: [],
      channels: [],
    });
    vi.mocked(saveAssistantSettings).mockRejectedValue(
      new Error("row-level security policy violated")
    );
    const view = await renderAndOpen();
    const contextTab = Array.from(view.querySelectorAll('[role="tab"]')).find(
      (entry) => entry.textContent === "Context"
    );
    act(() => {
      contextTab?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    const outline = () =>
      view.querySelector(
        'input[aria-label="Include campaign outline"]'
      ) as HTMLInputElement;
    expect(outline().checked).toBe(false);

    act(() => {
      outline().click();
    });
    await flush();

    expect(saveAssistantSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ includeOutline: true }),
      })
    );
    expect(outline().checked).toBe(false);
    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(view.textContent).not.toContain("row-level security");
  });

  it("shows the saved model and saves a change beside the saved context", async () => {
    const view = await renderAndOpen();

    const picker = view.querySelector(
      'select[aria-label="Model"]'
    ) as HTMLSelectElement | null;
    expect(picker?.value).toBe("m2");

    selectModel(view, "m1");
    await flush();

    expect(saveAssistantSettings).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      model: "m1",
      context: savedContext,
      approvalMode: "explicit",
      visionModel: null,
    });
  });

  it("shows the not-set-up message when the server has no model server", async () => {
    vi.mocked(fetchAssistantModels).mockRejectedValue(
      new AssistantRequestError(
        "NOT_SET_UP",
        "The GM assistant is not set up on this server.",
        { status: 503, ref: "ABC123" }
      )
    );
    const view = await renderAndOpen();

    expect(view.textContent).toContain("isn't set up on this server");
    expect(view.textContent).toContain("whoever runs it");
    expect(view.querySelector('select[aria-label="Model"]')).toBeNull();
  });

  it("shows a generic error with the reference when models fail", async () => {
    vi.mocked(fetchAssistantModels).mockRejectedValue(
      new AssistantRequestError("UPSTREAM_ERROR", "The assistant request failed.", {
        status: 502,
        ref: "ZZ9Q12",
      })
    );
    const view = await renderAndOpen();

    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toContain("ZZ9Q12");
  });
});

// Seam under test: the GM assistant entry point the campaign screen
// renders. GMs get an Assistant button opening the docked panel; players
// get nothing at all -- no button, panel or settings.
describe("GMAssistant gating", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.mocked(useOutlineDocument).mockReturnValue({
      outlineId: "outline-1",
      bytes: new Uint8Array(),
      text: "Act one: the bell rings.",
      loaded: true,
      failed: false,
      error: null,
      reload: () => {},
    });
    mockViewport(1400);
    state.auth.uid = "gm-1";
    state.campaigns.currentCampaign.currentCampaign = { gmIds: ["gm-1"] };
    vi.mocked(fetchAssistantContextSize).mockResolvedValue({
      items: [],
      totalChars: 0,
      totalTokens: 0,
      instructionChars: 0,
      instructionTokens: 0,
      unavailable: [],
    } as AssistantContextSize);
    vi.mocked(fetchAssistantModels).mockResolvedValue({ endpointHost: "llm.example:8443", models: [] });
    vi.mocked(fetchAssistantSettings).mockResolvedValue(null);
    vi.mocked(listenToConversations).mockImplementation(
      (_campaignId, handlers) => {
        handlers.onConversations([]);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(listenToMessages).mockImplementation(
      (_conversationId, handlers) => {
        handlers.onMessages([]);
        handlers.onLoaded();
        return () => {};
      }
    );
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <GMAssistant />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  it("renders no button, panel or settings for a player", () => {
    state.auth.uid = "player-1";
    const view = render();

    expect(
      view.querySelectorAll('button, [role="dialog"], input, select')
    ).toHaveLength(0);
    expect(view.textContent ?? "").not.toContain("Assistant");
  });

  it("opens the panel for a GM and closes it again", () => {
    const view = render();

    const button = view.querySelector("button");
    expect(button?.textContent).toContain("Assistant");
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(view.textContent).toContain("GM assistant");
    const close = Array.from(view.querySelectorAll("button")).find(
      (entry) => entry.getAttribute("aria-label") === "Close assistant"
    );
    expect(close).toBeDefined();
    act(() => {
      close?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(view.textContent ?? "").not.toContain("GM assistant");
  });

  it("opens full-screen with its own close button on a phone", () => {
    mockViewport(390);
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("GM assistant");
    const close = Array.from(
      dialog?.querySelectorAll("button") ?? []
    ).find((entry) => entry.getAttribute("aria-label") === "Close assistant");
    expect(close).toBeDefined();
  });

  it("closes the phone dialog again on Escape pressed inside the panel", async () => {
    mockViewport(390);
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    // Focus inside the portalled panel -- a React sibling of the Dialog,
    // so the Dialog's own Escape handling never sees the keydown.
    const prompt = dialog?.querySelector("textarea");
    expect(prompt).not.toBeNull();
    act(() => {
      prompt?.focus();
      prompt?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    });
    await flush();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps the phone dialog open on Escape during IME composition", async () => {
    mockViewport(390);
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const prompt = dialog?.querySelector("textarea");
    expect(prompt).not.toBeNull();
    act(() => {
      prompt?.focus();
      prompt?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
          // A keydown while an IME is mid-composition: real browsers
          // report isComposing and the 229 composition keyCode, and
          // neither the safeguard below nor the Dialog's own handler
          // may treat this Escape as a close request.
          isComposing: true,
          keyCode: 229,
        })
      );
    });
    await flush();

    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("shows Chat, Context and Outline tabs with Context enabled", () => {
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const tabs = Array.from(view.querySelectorAll('[role="tab"]')).map(
      (tab) => tab.textContent
    );
    expect(tabs).toContain("Chat");
    expect(tabs).toContain("Context");
    expect(tabs).toContain("Outline");
    const disabled = Array.from(view.querySelectorAll('[role="tab"]')).filter(
      (tab) => tab.hasAttribute("disabled")
    );
    expect(disabled).toEqual([]);
  });
});

// Seam under test: the Chat tab's conversation header and thread. The
// history menu switches between the GM's private conversations, New
// starts one, Delete removes the open one, and every assistant reply
// carries Copy and Send to composer.
describe("GMAssistant chat thread", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  const convoA = {
    id: "c-a",
    campaignId: "campaign-1",
    ownerId: "gm-1",
    title: "First plan",
    createdAt: "2026-11-14T00:00:00Z",
    updatedAt: "2026-11-14T00:01:00Z",
  };
  const convoB = {
    id: "c-b",
    campaignId: "campaign-1",
    ownerId: "gm-1",
    title: "Second plan",
    createdAt: "2026-11-14T00:02:00Z",
    updatedAt: "2026-11-14T00:03:00Z",
  };
  const messagesById: Record<string, typeof threadMessages> = {};
  const threadMessages = [
    {
      id: "m-u",
      conversationId: "c-a",
      role: "user" as const,
      content: "What happens next?",
      stoppedPartway: false,
      proposalState: null,
      appliedVersionId: null,
      imagePaths: [],
      createdAt: "2026-11-14T00:00:00Z",
    },
    {
      id: "m-a",
      conversationId: "c-a",
      role: "assistant" as const,
      content: "The bell rings twice.",
      stoppedPartway: false,
      proposalState: null,
      appliedVersionId: null,
      imagePaths: [],
      createdAt: "2026-11-14T00:00:01Z",
    },
  ];

  beforeEach(() => {
    vi.mocked(useOutlineDocument).mockReturnValue({
      outlineId: "outline-1",
      bytes: new Uint8Array(),
      text: "Act one: the bell rings.",
      loaded: true,
      failed: false,
      error: null,
      reload: () => {},
    });
    mockViewport(1400);
    state.auth.uid = "gm-1";
    state.campaigns.currentCampaign.currentCampaign = { gmIds: ["gm-1"] };
    messagesById["c-a"] = threadMessages;
    messagesById["c-b"] = [];
    vi.mocked(fetchAssistantContextSize).mockResolvedValue({
      items: [],
      totalChars: 0,
      totalTokens: 0,
      instructionChars: 0,
      instructionTokens: 0,
      unavailable: [],
    } as AssistantContextSize);
    vi.mocked(fetchAssistantModels).mockResolvedValue({ endpointHost: "llm.example:8443", models: [
      { id: "m1", contextTokens: 4096 },
    ] });
    vi.mocked(fetchAssistantSettings).mockResolvedValue({
      model: null,
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: null,
      updatedAt: "2026-11-14T00:00:00Z",
    });
    vi.mocked(saveAssistantSettings).mockResolvedValue(undefined);
    vi.mocked(listenToConversations).mockImplementation(
      (_campaignId, handlers) => {
        handlers.onConversations([convoA, convoB]);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(listenToMessages).mockImplementation(
      (conversationId, handlers) => {
        handlers.onMessages(messagesById[conversationId] ?? []);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(createConversation).mockResolvedValue("c-new");
    vi.mocked(deleteConversation).mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <GMAssistant />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  async function renderAndOpen() {
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    return view;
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

  it("switches conversations from the history menu", async () => {
    const view = await renderAndOpen();
    expect(view.textContent).toContain("The bell rings twice.");

    act(() => {
      buttonByLabel(view, "Conversations").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    const second = Array.from(
      view.querySelectorAll('[role="menuitem"]')
    ).find((entry) => entry.textContent?.includes("Second plan"));
    if (!second) {
      throw new Error("no history entry for the second conversation");
    }
    act(() => {
      second.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(view.textContent ?? "").not.toContain("The bell rings twice.");
  });

  it("applies a marked proposal in the other conversation while this one is open (#980)", async () => {
    const { listenToCampaignProposals, applyAssistantProposal } =
      await import("api-calls/assistant/assistantProposals");
    vi.mocked(applyAssistantProposal).mockResolvedValue(undefined);
    messagesById["c-b"] = [
      {
        id: "m-b",
        conversationId: "c-b",
        role: "assistant" as const,
        content: "Meet Mara Fenwick.",
        stoppedPartway: false,
        proposalState: null,
        appliedVersionId: null,
        imagePaths: [],
        createdAt: "2026-11-14T00:02:00Z",
      },
    ];
    let deliverProposals:
      | ((proposals: unknown[]) => void)
      | undefined;
    vi.mocked(listenToCampaignProposals).mockImplementation(
      (_campaignId, handlers) => {
        deliverProposals = handlers.onProposals as unknown as (
          proposals: unknown[]
        ) => void;
        handlers.onLoaded();
        return () => {};
      }
    );
    const view = await renderAndOpen();

    // A marked proposal lands in the second conversation while the
    // first is the one open: the campaign-wide follow applies it
    // through Apply's own call without a click.
    act(() => {
      deliverProposals?.([
        {
          id: "p-b",
          messageId: "m-b",
          kind: "npc",
          proposal: {
            kind: "npc",
            name: "Mara Fenwick",
            voice: "Low and unhurried.",
            auto: true,
          },
          state: "pending",
          problem: null,
          appliedAutomatically: false,
          createdAt: "2026-11-14T00:02:00Z",
        },
      ]);
    });
    await flush();
    expect(applyAssistantProposal).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: "campaign-1",
        appliedAutomatically: true,
        proposal: expect.objectContaining({ id: "p-b", state: "pending" }),
      })
    );

    // Opening that conversation next reads the card as applied, never
    // as a pending card for an item that already exists.
    act(() => {
      buttonByLabel(view, "Conversations").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    const second = Array.from(
      view.querySelectorAll('[role="menuitem"]')
    ).find((entry) => entry.textContent?.includes("Second plan"));
    if (!second) {
      throw new Error("no history entry for the second conversation");
    }
    act(() => {
      second.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(view.textContent).toContain("Mara Fenwick");
    expect(view.textContent).toContain("Applied");
    expect(
      Array.from(view.querySelectorAll("button")).find(
        (entry) => entry.getAttribute("aria-label") === "Apply proposal"
      )
    ).toBeUndefined();
  });

  it("starts a new conversation without posting anything", async () => {
    const view = await renderAndOpen();

    act(() => {
      buttonByLabel(view, "New conversation").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(createConversation).toHaveBeenCalledWith({
      campaignId: "campaign-1",
    });
    expect(view.textContent).toContain("New conversation");
  });

  it("shows a generic error with a reference when starting a conversation fails", async () => {
    vi.mocked(createConversation).mockRejectedValue(
      new Error("duplicate key value violates constraint")
    );
    const view = await renderAndOpen();

    act(() => {
      buttonByLabel(view, "New conversation").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(view.textContent).not.toContain("duplicate key");
  });

  it("shows a generic error with a reference when deleting a conversation fails", async () => {
    vi.mocked(deleteConversation).mockRejectedValue(
      new Error("permission denied for table")
    );
    const view = await renderAndOpen();

    act(() => {
      buttonByLabel(view, "Delete conversation").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(view.textContent).not.toContain("permission denied");
    expect(view.textContent).toContain("First plan");
  });

  it("clears a failed-action error when another conversation is picked", async () => {
    vi.mocked(deleteConversation).mockRejectedValue(new Error("denied"));
    const view = await renderAndOpen();
    act(() => {
      buttonByLabel(view, "Delete conversation").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);

    act(() => {
      buttonByLabel(view, "Conversations").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    const second = Array.from(
      view.querySelectorAll('[role="menuitem"]')
    ).find((entry) => entry.textContent?.includes("Second plan"));
    act(() => {
      second?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(view.textContent).not.toMatch(/\(ref: [A-Z0-9]{6}\)/);
  });

  it("deletes the open conversation and moves to the next one", async () => {
    const view = await renderAndOpen();

    act(() => {
      buttonByLabel(view, "Delete conversation").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(deleteConversation).toHaveBeenCalledWith({
      conversationId: "c-a",
    });
    expect(view.textContent).toContain("Second plan");
  });

  it("copies a reply to the clipboard", async () => {
    const view = await renderAndOpen();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      writable: true,
      configurable: true,
      value: { writeText },
    });

    act(() => {
      buttonByLabel(view, "Copy reply").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    expect(writeText).toHaveBeenCalledWith("The bell rings twice.");
  });

  it("starts replies with the no-tools notice when the model is not marked for tools (#410)", async () => {
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [{ id: "m1", contextTokens: 4096, supportsTools: false }],
    });
    const view = await renderAndOpen();

    expect(view.textContent).toContain("The bell rings twice.");
    expect(view.textContent).toContain(
      "This model can't look things up or propose changes."
    );
  });

  it("shows no no-tools notice when the model is marked for tools (#410)", async () => {
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [{ id: "m1", contextTokens: 4096, supportsTools: true }],
    });
    const view = await renderAndOpen();

    expect(view.textContent).toContain("The bell rings twice.");
    expect(view.textContent).not.toContain("can't look things up");
  });

  // The notice belongs to the reply that a no-tools model wrote (#977):
  // switching the chosen model must not relabel replies another model
  // wrote, whichever way the switch goes.
  const mixedMarkMessages = [
    threadMessages[0],
    {
      ...threadMessages[1],
      id: "m-fallback",
      content: "A reply from the plain model.",
      modelTakesTools: false,
    },
    {
      ...threadMessages[1],
      id: "m-tools",
      content: "A reply from the tool model.",
      modelTakesTools: true,
    },
  ];

  function expectNoticeOnlyOnThePlainReply(view: HTMLDivElement) {
    const notice = "This model can't look things up or propose changes.";
    const text = view.textContent ?? "";
    expect(text).toContain("A reply from the plain model.");
    expect(text).toContain("A reply from the tool model.");
    expect(text.split(notice)).toHaveLength(2);
    expect(text.indexOf(notice)).toBeLessThan(
      text.indexOf("A reply from the plain model.")
    );
    expect(text.indexOf("A reply from the plain model.")).toBeLessThan(
      text.indexOf("A reply from the tool model.")
    );
  }

  it("keeps the notice on the plain model's reply after switching to a tool model (#977)", async () => {
    messagesById["c-a"] = mixedMarkMessages;
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [{ id: "m1", contextTokens: 4096, supportsTools: true }],
    });
    const view = await renderAndOpen();

    expectNoticeOnlyOnThePlainReply(view);
  });

  it("keeps the notice off the tool model's reply after switching to a plain model (#977)", async () => {
    messagesById["c-a"] = mixedMarkMessages;
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: "llm.example:8443",
      models: [{ id: "m1", contextTokens: 4096, supportsTools: false }],
    });
    const view = await renderAndOpen();

    expectNoticeOnlyOnThePlainReply(view);
  });
});

// Seam under test: sending a message. Replies stream in with a Stop
// button while they arrive, failures show a short generic message with
// the reference code, and Send to composer fills the GM's chat composer
// for the current channel without posting anything.
describe("GMAssistant streaming", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  const convoA = {
    id: "c-a",
    campaignId: "campaign-1",
    ownerId: "gm-1",
    title: "First plan",
    createdAt: "2026-11-14T00:00:00Z",
    updatedAt: "2026-11-14T00:01:00Z",
  };
  const replyText = "The bell rings twice.";
  const threadMessages = [
    {
      id: "m-u",
      conversationId: "c-a",
      role: "user" as const,
      content: "What happens next?",
      stoppedPartway: false,
      proposalState: null,
      appliedVersionId: null,
      imagePaths: [],
      createdAt: "2026-11-14T00:00:00Z",
    },
    {
      id: "m-a",
      conversationId: "c-a",
      role: "assistant" as const,
      content: replyText,
      stoppedPartway: false,
      proposalState: null,
      appliedVersionId: null,
      imagePaths: [],
      createdAt: "2026-11-14T00:00:01Z",
    },
  ];

  beforeEach(() => {
    vi.mocked(useOutlineDocument).mockReturnValue({
      outlineId: "outline-1",
      bytes: new Uint8Array(),
      text: "Act one: the bell rings.",
      loaded: true,
      failed: false,
      error: null,
      reload: () => {},
    });
    mockViewport(1400);
    state.auth.uid = "gm-1";
    state.campaigns.currentCampaign.currentCampaign = { gmIds: ["gm-1"] };
    state.chat.openChannelId = "ic";
    state.chat.drafts = {};
    vi.mocked(fetchAssistantContextSize).mockResolvedValue({
      items: [],
      totalChars: 0,
      totalTokens: 0,
      instructionChars: 0,
      instructionTokens: 0,
      unavailable: [],
    } as AssistantContextSize);
    vi.mocked(fetchAssistantModels).mockResolvedValue({ endpointHost: "llm.example:8443", models: [
      { id: "m1", contextTokens: 4096 },
    ] });
    vi.mocked(fetchAssistantSettings).mockResolvedValue({
      model: null,
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: null,
      updatedAt: "2026-11-14T00:00:00Z",
    });
    vi.mocked(saveAssistantSettings).mockResolvedValue(undefined);
    vi.mocked(listenToConversations).mockImplementation(
      (_campaignId, handlers) => {
        handlers.onConversations([convoA]);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(listenToMessages).mockImplementation(
      (conversationId, handlers) => {
        handlers.onMessages(
          conversationId === "c-a" ? threadMessages : []
        );
        handlers.onLoaded();
        return () => {};
      }
    );
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <GMAssistant />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  async function renderAndOpen() {
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    return view;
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

  it("shows the Stop button while a reply streams and stops on click", async () => {
    let release!: (result: { text: string; aborted: boolean }) => void;
    const seen: { signal: AbortSignal | null } = { signal: null };
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ signal, onChunk }) =>
        new Promise((resolve) => {
          seen.signal = signal;
          onChunk("Partial ");
          release = resolve;
        })
    );
    const view = await renderAndOpen();
    typeMessage(view, "What happens next?");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    buttonByLabel(view, "Stop reply");
    expect(view.textContent).toContain("Partial ");
    act(() => {
      buttonByLabel(view, "Stop reply").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(seen.signal?.aborted).toBe(true);
    await act(async () => {
      release({ text: "Partial ", aborted: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    expect(
      view.querySelectorAll('button[aria-label="Stop reply"]')
    ).toHaveLength(0);
  });

  it("sends a reply to the composer without posting it", async () => {
    const view = await renderAndOpen();

    act(() => {
      buttonByLabel(view, "Send to composer").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });

    expect(state.chat.setDraft).toHaveBeenCalledWith("ic", replyText);
    expect(state.chat.drafts["ic"]).toBe(replyText);
  });

  it("shows a streamed proposal as a card and applies it through the GM's own call", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    const { applyAssistantProposal } = await import(
      "api-calls/assistant/assistantProposals"
    );
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk, onEvent }) => {
        onChunk("Here is an NPC.");
        onEvent?.({
          type: "proposal",
          proposalId: "p-1",
          messageId: "m-a",
          kind: "npc",
          state: "pending",
          proposal: {
            kind: "npc",
            name: "Mara Fenwick",
            voice: "Low and unhurried.",
          },
        });
        return Promise.resolve({ text: "Here is an NPC.", aborted: false });
      }
    );
    vi.mocked(applyAssistantProposal).mockResolvedValue(undefined);
    const view = await renderAndOpen();
    typeMessage(view, "Make an NPC");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // The streamed event renders the proposal card under its reply.
    expect(view.textContent).toContain("Mara Fenwick");
    expect(view.textContent).toContain("Low and unhurried.");
    const apply = buttonByLabel(view, "Apply proposal");
    act(() => {
      apply.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    // Apply goes through the GM's own world call and the card shows
    // the applied state.
    expect(applyAssistantProposal).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: "campaign-1",
        proposal: expect.objectContaining({ id: "p-1", state: "pending" }),
      })
    );
    expect(view.textContent).toContain("Applied");
    expect(
      Array.from(view.querySelectorAll("button")).find(
        (entry) => entry.getAttribute("aria-label") === "Apply proposal"
      )
    ).toBeUndefined();
  });

  it("sends a streamed post draft to its channel's composer, unsent, and marks it sent", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    const { applyAssistantProposal, saveAssistantProposalState } =
      await import("api-calls/assistant/assistantProposals");
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk, onEvent }) => {
        onChunk("Here is a draft.");
        onEvent?.({
          type: "proposal",
          proposalId: "p-draft",
          messageId: "m-a",
          kind: "post-draft",
          state: "pending",
          proposal: {
            kind: "post-draft",
            channel: "Out of character",
            text: "What do you make of the keeper's offer?",
            channelId: "ooc",
          },
        });
        return Promise.resolve({ text: "Here is a draft.", aborted: false });
      }
    );
    vi.mocked(saveAssistantProposalState).mockResolvedValue(undefined);
    const view = await renderAndOpen();
    typeMessage(view, "Draft a post");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // The streamed event renders the draft card under its reply,
    // naming the channel, with Send to composer and no Apply.
    expect(view.textContent).toContain("Out of character");
    expect(view.textContent).toContain("What do you make of the keeper's offer?");
    expect(
      Array.from(view.querySelectorAll("button")).find(
        (entry) => entry.getAttribute("aria-label") === "Apply proposal"
      )
    ).toBeUndefined();

    act(() => {
      buttonByLabel(view, "Send draft to composer").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // Send to composer fills that channel's composer, unsent: the
    // channel opens and its draft holds the text. Nothing is applied
    // through the world calls, and the draft is marked sent.
    expect(state.chat.setOpenChannelId).toHaveBeenCalledWith("ooc");
    expect(state.chat.setDraft).toHaveBeenCalledWith(
      "ooc",
      "What do you make of the keeper's offer?"
    );
    expect(state.chat.drafts["ooc"]).toBe("What do you make of the keeper's offer?");
    expect(applyAssistantProposal).not.toHaveBeenCalled();
    expect(saveAssistantProposalState).toHaveBeenCalledWith({
      proposalId: "p-draft",
      state: "sent",
      expectedState: "pending",
    });
    expect(view.textContent).toContain("Sent");
    expect(
      Array.from(view.querySelectorAll("button")).find(
        (entry) => entry.getAttribute("aria-label") === "Send draft to composer"
      )
    ).toBeUndefined();
  });

  it("shows fixed text plus a reference, never the refusal's own wording, when Apply is refused", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    const { applyAssistantProposal } = await import(
      "api-calls/assistant/assistantProposals"
    );
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk, onEvent }) => {
        onChunk("Here is an NPC.");
        onEvent?.({
          type: "proposal",
          proposalId: "p-1",
          messageId: "m-a",
          kind: "npc",
          state: "pending",
          proposal: {
            kind: "npc",
            name: "Mara Fenwick",
            voice: "Low and unhurried.",
          },
        });
        return Promise.resolve({ text: "Here is an NPC.", aborted: false });
      }
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(applyAssistantProposal).mockRejectedValue(
      new Error("DISTINCTIVEAPPLYREFUSAL database row 42 denied by policy")
    );
    const view = await renderAndOpen();
    typeMessage(view, "Make an NPC");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    act(() => {
      buttonByLabel(view, "Apply proposal").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    // The GM reads fixed text plus a reference they can quote; the
    // refusal's own wording (rules, ids, rows) never reaches the card.
    expect(view.textContent).not.toContain("DISTINCTIVEAPPLYREFUSAL");
    expect(view.textContent).toContain("The proposal could not be applied.");
    expect(view.textContent).toMatch(/ref: [A-Z0-9]{6}/);
  });

  it("settles the card as Applied, with no problem, when Apply finds it already applied (#980)", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    const { applyAssistantProposal } = await import(
      "api-calls/assistant/assistantProposals"
    );
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk, onEvent }) => {
        onChunk("Here is an NPC.");
        onEvent?.({
          type: "proposal",
          proposalId: "p-1",
          messageId: "m-a",
          kind: "npc",
          state: "pending",
          proposal: {
            kind: "npc",
            name: "Mara Fenwick",
            voice: "Low and unhurried.",
          },
        });
        return Promise.resolve({ text: "Here is an NPC.", aborted: false });
      }
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Another tab applied it first: the apply refuses as already
    // applied (the mock's predicate reads that wording, as the real
    // proposalAlreadyApplied does), and the card must settle on the
    // applied state rather than showing a problem.
    vi.mocked(applyAssistantProposal).mockRejectedValue(
      new Error("This proposal has already been applied.")
    );
    const view = await renderAndOpen();
    typeMessage(view, "Make an NPC");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    act(() => {
      buttonByLabel(view, "Apply proposal").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("Applied");
    expect(view.textContent).not.toContain(
      "The proposal could not be applied."
    );
    expect(view.textContent).not.toMatch(/ref: [A-Z0-9]{6}/);
    expect(
      Array.from(view.querySelectorAll("button")).find(
        (entry) => entry.getAttribute("aria-label") === "Apply proposal"
      )
    ).toBeUndefined();
  });

  it("shows fixed text plus a reference, never the failure's own wording, when sending a draft fails", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    const { saveAssistantProposalState } = await import(
      "api-calls/assistant/assistantProposals"
    );
    vi.mocked(streamAssistantChat).mockImplementation(
      ({ onChunk, onEvent }) => {
        onChunk("Here is a draft.");
        onEvent?.({
          type: "proposal",
          proposalId: "p-draft",
          messageId: "m-a",
          kind: "post-draft",
          state: "pending",
          proposal: {
            kind: "post-draft",
            channel: "Out of character",
            text: "What do you make of the keeper's offer?",
            channelId: "ooc",
          },
        });
        return Promise.resolve({ text: "Here is a draft.", aborted: false });
      }
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(saveAssistantProposalState).mockRejectedValue(
      new Error("DISTINCTIVEDRAFTFAILURE access rule refused the row")
    );
    const view = await renderAndOpen();
    typeMessage(view, "Draft a post");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    act(() => {
      buttonByLabel(view, "Send draft to composer").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).not.toContain("DISTINCTIVEDRAFTFAILURE");
    expect(view.textContent).toContain(
      "The draft could not be sent to the composer."
    );
    expect(view.textContent).toMatch(/ref: [A-Z0-9]{6}/);
    // The conditional save (#1259): sent only while still pending, and a
    // refusal (a Dismiss landed first in another tab) never reaches the
    // composer.
    expect(saveAssistantProposalState).toHaveBeenCalledWith({
      proposalId: "p-draft",
      state: "sent",
      expectedState: "pending",
    });
    expect(state.chat.setDraft).not.toHaveBeenCalledWith(
      "ooc",
      "What do you make of the keeper's offer?"
    );
    expect(state.chat.setOpenChannelId).not.toHaveBeenCalledWith("ooc");
    expect(state.chat.drafts["ooc"]).toBeUndefined();
  });

  it("shows a generic error with the reference when sending fails", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    vi.mocked(streamAssistantChat).mockRejectedValue(
      new AssistantRequestError("UPSTREAM_ERROR", "The assistant request failed.", {
        status: 502,
        ref: "Q7X2KD",
      })
    );
    const view = await renderAndOpen();
    typeMessage(view, "What happens next?");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toContain("Q7X2KD");
  });

  it("shows a generic error with a reference when starting a conversation on send fails", async () => {
    vi.mocked(listenToConversations).mockImplementation(
      (_campaignId, handlers) => {
        handlers.onConversations([]);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(createConversation).mockRejectedValue(
      new Error("duplicate key value violates constraint")
    );
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    const view = await renderAndOpen();
    typeMessage(view, "What happens next?");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(streamAssistantChat).not.toHaveBeenCalled();
    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(view.textContent).not.toContain("duplicate key");
  });

  it("says which endpoint and model the material goes to", async () => {
    const view = await renderAndOpen();

    expect(view.textContent).toContain("m1");
    expect(view.textContent).toContain("Requests go to llm.example:8443 via this server");
    expect(view.textContent).not.toContain("configured endpoint");
  });

  it("keeps the plain wording when the server names no endpoint host", async () => {
    vi.mocked(fetchAssistantModels).mockResolvedValue({
      endpointHost: null,
      models: [{ id: "m1", contextTokens: 8192 }],
    });
    const view = await renderAndOpen();

    expect(view.textContent).toContain("Requests go to this server's configured endpoint");
  });

  it("shows a generic error with a reference when loading models fails without a server answer", async () => {
    vi.mocked(fetchAssistantModels).mockRejectedValue(new TypeError("Failed to fetch"));
    const view = await renderAndOpen();

    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(view.textContent).not.toContain("Failed to fetch");
  });

  it("shows a generic error with a reference when sending fails without a server answer", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    vi.mocked(streamAssistantChat).mockRejectedValue(new TypeError("Failed to fetch"));
    const view = await renderAndOpen();
    typeMessage(view, "What happens next?");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(view.textContent).toContain("The assistant request failed.");
    expect(view.textContent).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    expect(view.textContent).not.toContain("Failed to fetch");
  });
});

// Seam under test: outline revisions from the Chat tab. A "Revise
// outline" toggle arms the next send in the dedicated revision mode, and
// any assistant reply carrying a marked proposal previews current and
// proposed side by side with Apply and Discard.
describe("GMAssistant outline revisions", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  const convoA = {
    id: "c-a",
    campaignId: "campaign-1",
    ownerId: "gm-1",
    title: "Outline work",
    createdAt: "2026-11-14T00:00:00Z",
    updatedAt: "2026-11-14T00:01:00Z",
  };
  const proposedText = "Act one revised: the bell cracks.";
  const markedReply =
    `Here is the new plan:\n<<<OUTLINE-BEGIN>>>\n${proposedText}\n<<<OUTLINE-END>>>`;
  const threadMessages = [
    {
      id: "m-u",
      conversationId: "c-a",
      role: "user" as const,
      content: "Tighten act one.",
      stoppedPartway: false,
      proposalState: null,
      appliedVersionId: null,
      imagePaths: [],
      createdAt: "2026-11-14T00:00:00Z",
    },
    {
      id: "m-a",
      conversationId: "c-a",
      role: "assistant" as const,
      content: markedReply,
      stoppedPartway: false,
      proposalState: null,
      appliedVersionId: null,
      imagePaths: [],
      createdAt: "2026-11-14T00:00:01Z",
    },
  ];

  beforeEach(() => {
    vi.mocked(useOutlineDocument).mockReturnValue({
      outlineId: "outline-1",
      bytes: new Uint8Array(),
      text: "Act one: the bell rings.",
      loaded: true,
      failed: false,
      error: null,
      reload: () => {},
    });
    mockViewport(1400);
    state.auth.uid = "gm-1";
    state.campaigns.currentCampaign.currentCampaign = { gmIds: ["gm-1"] };
    state.chat.openChannelId = "ic";
    vi.mocked(fetchAssistantContextSize).mockResolvedValue({
      items: [],
      totalChars: 0,
      totalTokens: 0,
      instructionChars: 0,
      instructionTokens: 0,
      unavailable: [],
    } as AssistantContextSize);
    vi.mocked(fetchAssistantModels).mockResolvedValue({ endpointHost: "llm.example:8443", models: [
      { id: "m1", contextTokens: 4096 },
    ] });
    vi.mocked(fetchAssistantSettings).mockResolvedValue({
      model: null,
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: null,
      updatedAt: "2026-11-14T00:00:00Z",
    });
    vi.mocked(saveAssistantSettings).mockResolvedValue(undefined);
    vi.mocked(listenToConversations).mockImplementation(
      (_campaignId, handlers) => {
        handlers.onConversations([convoA]);
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(listenToMessages).mockImplementation(
      (conversationId, handlers) => {
        handlers.onMessages(
          conversationId === "c-a" ? threadMessages : []
        );
        handlers.onLoaded();
        return () => {};
      }
    );
    vi.mocked(saveProposalState).mockResolvedValue(undefined);
    vi.mocked(applyOutlineRevision).mockResolvedValue("version-9");
    vi.mocked(undoOutlineRevision).mockResolvedValue(
      "Act one: the bell rings."
    );
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <GMAssistant />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  async function renderAndOpen() {
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    return view;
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

  it("arms the next send in outline-revision mode from the composer", async () => {
    const { streamAssistantChat } = await import(
      "api-calls/assistant/gmAssistantClient"
    );
    vi.mocked(streamAssistantChat).mockResolvedValue({
      text: "ok",
      aborted: false,
    });
    const view = await renderAndOpen();
    typeMessage(view, "Tighten act one.");

    act(() => {
      buttonByLabel(view, "Revise outline").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    expect(
      buttonByLabel(view, "Revise outline").getAttribute("aria-pressed")
    ).toBe("true");
    act(() => {
      buttonByLabel(view, "Send to assistant").dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await flush();

    expect(streamAssistantChat).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "c-a",
        message: "Tighten act one.",
        mode: "outline-revision",
      })
    );
  });

  it("previews a marked reply side by side with apply and discard", async () => {
    const view = await renderAndOpen();

    expect(view.textContent).toContain("Current outline");
    expect(view.textContent).toContain("Proposed outline");
    expect(view.textContent).toContain(proposedText);

    act(() => {
      Array.from(view.querySelectorAll("button"))
        .find((entry) => entry.textContent === "Apply to outline")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    act(() => {
      Array.from(view.querySelectorAll("button"))
        .find((entry) => entry.textContent === "Confirm replace")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(applyOutlineRevision).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      outlineId: "outline-1",
      currentText: "Act one: the bell rings.",
      proposedText,
    });
    expect(view.textContent).toContain("Applied");
  });

  it("discards a marked reply without touching the outline", async () => {
    const view = await renderAndOpen();

    act(() => {
      Array.from(view.querySelectorAll("button"))
        .find((entry) => entry.textContent === "Discard")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(applyOutlineRevision).not.toHaveBeenCalled();
    expect(view.textContent).not.toContain("Proposed outline");
  });

  function clickText(view: HTMLDivElement, label: string) {
    act(() => {
      Array.from(view.querySelectorAll("button"))
        .find((entry) => entry.textContent === label)
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function labelsOf(view: HTMLDivElement): string[] {
    return Array.from(view.querySelectorAll("button")).map(
      (entry) => entry.textContent ?? ""
    );
  }

  // The thread as it reloads from the database, with the saved outcome on
  // the reply that carried the proposal.
  function reloadWith(outcome: {
    proposalState: "applied" | "dismissed" | null;
    appliedVersionId: string | null;
  }) {
    vi.mocked(listenToMessages).mockImplementation(
      (_conversationId, handlers) => {
        handlers.onMessages([
          threadMessages[0],
          { ...threadMessages[1], ...outcome },
        ]);
        handlers.onLoaded();
        return () => {};
      }
    );
  }

  it("remembers an apply on the reply, with the version it kept", async () => {
    const view = await renderAndOpen();

    clickText(view, "Apply to outline");
    clickText(view, "Confirm replace");
    await flush();

    expect(saveProposalState).toHaveBeenCalledWith({
      messageId: "m-a",
      state: "applied",
      appliedVersionId: "version-9",
    });
  });

  it("remembers a dismissal on the reply", async () => {
    const view = await renderAndOpen();

    clickText(view, "Discard");
    await flush();

    expect(saveProposalState).toHaveBeenCalledWith({
      messageId: "m-a",
      state: "dismissed",
      appliedVersionId: null,
    });
  });

  it("after a reload an applied proposal offers no Apply and undoes its own version", async () => {
    reloadWith({ proposalState: "applied", appliedVersionId: "version-3" });
    const view = await renderAndOpen();

    expect(labelsOf(view)).not.toContain("Apply to outline");
    expect(view.textContent).toContain("Applied");
    clickText(view, "Undo");
    await flush();

    expect(undoOutlineRevision).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      outlineId: "outline-1",
      versionId: "version-3",
    });
    expect(saveProposalState).toHaveBeenCalledWith({
      messageId: "m-a",
      state: null,
      appliedVersionId: null,
    });
  });

  it("after a reload an applied proposal whose version is gone offers no Undo either", async () => {
    reloadWith({ proposalState: "applied", appliedVersionId: null });
    const view = await renderAndOpen();

    expect(view.textContent).toContain("Applied");
    expect(labelsOf(view)).not.toContain("Apply to outline");
    expect(labelsOf(view)).not.toContain("Undo");
  });

  it("after a reload a dismissed proposal offers nothing", async () => {
    reloadWith({ proposalState: "dismissed", appliedVersionId: null });
    const view = await renderAndOpen();

    expect(view.textContent).not.toContain("Proposed outline");
    expect(labelsOf(view)).not.toContain("Apply to outline");
    expect(labelsOf(view)).not.toContain("Undo");
    expect(view.textContent).toContain("dismissed");
  });
});
