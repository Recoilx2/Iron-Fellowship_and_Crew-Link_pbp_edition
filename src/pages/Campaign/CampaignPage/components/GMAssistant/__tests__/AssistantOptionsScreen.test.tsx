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
// The panel follows the campaign's proposals from mount (#980), so
// the proposals client joins the other panel boundaries mocked here.
vi.mock("api-calls/assistant/assistantProposals", async () => {
  const { proposalAlreadyApplied } = await import("./assistantProposalMocks");
  return {
    listenToCampaignProposals: vi.fn(() => () => {}),
    proposalAlreadyApplied,
    saveAssistantProposalState: vi.fn(),
    applyAssistantProposal: vi.fn(),
    proposalEventToDocument: () => null,
  };
});

import { GMAssistant } from "../GMAssistant";
import {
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
import { emptyAssistantContextChoice } from "api-calls/assistant/_assistant.type";
import { useOutlineDocument } from "../useOutlineDocument";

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

function clickTab(view: HTMLDivElement, label: string) {
  const tab = Array.from(view.querySelectorAll('[role="tab"]')).find(
    (entry) => entry.textContent === label
  );
  if (!tab) {
    throw new Error(`no tab labelled ${label}`);
  }
  act(() => {
    tab.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function selectByLabel(view: HTMLDivElement, label: string, id: string) {
  const picker = view.querySelector(
    `select[aria-label="${label}"]`
  ) as HTMLSelectElement | null;
  if (!picker) {
    throw new Error(`no picker labelled ${label}`);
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

function radioByValue(view: HTMLDivElement, value: string): HTMLInputElement {
  const radio = view.querySelector(
    `input[type="radio"][value="${value}"]`
  ) as HTMLInputElement | null;
  if (!radio) {
    throw new Error(`no radio with value ${value}`);
  }
  return radio;
}

// Seam under test: the assistant panel's Options tab (#411). The options
// screen opens from the panel, shows the GM's saved approval mode, chat
// model and vision model, and saves each change to the GM's own settings
// row. A GM with no saved options sees explicit approval; the vision list
// offers only the models the server marks as image-capable.
describe("GMAssistantPanel options tab", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  const models = [
    { id: "m1", contextTokens: 4096 },
    { id: "m2", contextTokens: 8192 },
    { id: "m3", contextTokens: 16384, supportsImages: true },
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
      models,
    });
    vi.mocked(fetchAssistantSettings).mockResolvedValue(null);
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

  async function renderAndOpenOptions() {
    const view = render();
    act(() => {
      view
        .querySelector("button")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();
    clickTab(view, "Options");
    await flush();
    return view;
  }

  it("shows explicit approval for a GM with no saved options", async () => {
    const view = await renderAndOpenOptions();

    expect(radioByValue(view, "explicit").checked).toBe(true);
    expect(radioByValue(view, "auto-apply").checked).toBe(false);
  });

  it("shows the saved options and saves an approval-mode change", async () => {
    vi.mocked(fetchAssistantSettings).mockResolvedValue({
      model: "m2",
      context: emptyAssistantContextChoice(),
      approvalMode: "auto-apply",
      visionModel: "m3",
      updatedAt: "2026-11-14T00:00:00Z",
    });
    const view = await renderAndOpenOptions();

    expect(radioByValue(view, "auto-apply").checked).toBe(true);
    expect(
      (view.querySelector('select[aria-label="Chat model"]') as HTMLSelectElement)
        ?.value
    ).toBe("m2");
    expect(
      (view.querySelector('select[aria-label="Vision model"]') as HTMLSelectElement)
        ?.value
    ).toBe("m3");

    act(() => {
      radioByValue(view, "explicit").click();
    });
    await flush();

    expect(saveAssistantSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: "campaign-1",
        approvalMode: "explicit",
        model: "m2",
        visionModel: "m3",
      })
    );
  });

  it("saves a vision-model change and clears it back to none", async () => {
    const view = await renderAndOpenOptions();

    selectByLabel(view, "Vision model", "m3");
    await flush();
    expect(saveAssistantSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: "campaign-1",
        visionModel: "m3",
        approvalMode: "explicit",
      })
    );

    selectByLabel(view, "Vision model", "");
    await flush();
    expect(saveAssistantSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        campaignId: "campaign-1",
        visionModel: null,
      })
    );
  });

  it("offers only image-capable models in the vision list", async () => {
    const view = await renderAndOpenOptions();

    const vision = view.querySelector(
      'select[aria-label="Vision model"]'
    ) as HTMLSelectElement;
    const values = Array.from(vision.querySelectorAll("option")).map(
      (option) => option.value
    );
    expect(values).toEqual(["", "m3"]);

    // The chat list still offers every model the server allows.
    const chat = view.querySelector(
      'select[aria-label="Chat model"]'
    ) as HTMLSelectElement;
    const chatValues = Array.from(chat.querySelectorAll("option")).map(
      (option) => option.value
    );
    expect(chatValues).toEqual(["m1", "m2", "m3"]);
  });

  it("saves a chat-model change on the same row the header picker saves", async () => {
    const view = await renderAndOpenOptions();

    selectByLabel(view, "Chat model", "m2");
    await flush();

    expect(saveAssistantSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignId: "campaign-1",
        model: "m2",
        approvalMode: "explicit",
        visionModel: null,
      })
    );
  });
});
