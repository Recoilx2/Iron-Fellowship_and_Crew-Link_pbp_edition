/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type {
  BuilderConversationWithId,
  BuilderMessageWithId,
  BuilderTarget,
} from "api-calls/builder/_builder.type";
import { classic } from "@datasworn-community/ironsworn-classic";
import type {
  RulesetChange,
  RulesetContent,
  RulesetSettings,
} from "../../../../../supabase/functions/shared/rulesetChanges";
import { BuilderRequestError } from "api-calls/builder/builderClient";
import { MemoryRouter } from "react-router-dom";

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
const applyRulesetChange = vi.hoisted(() => vi.fn());
const applyPlaysetProposal = vi.hoisted(() => vi.fn());
const saveBuilderProposalState = vi.hoisted(() => vi.fn());
const getRulesetUsage = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());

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
vi.mock("api-calls/rulesets/applyRulesetChange", () => ({
  applyRulesetChange,
}));
vi.mock("api-calls/builder/applyPlaysetProposal", () => ({
  applyPlaysetProposal,
}));
vi.mock("api-calls/builder/saveBuilderProposalState", () => ({
  saveBuilderProposalState,
}));
vi.mock("api-calls/rulesets/getRulesetUsage", () => ({ getRulesetUsage }));
vi.mock("functions/errorReference", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("functions/errorReference")>();
  return { ...actual, logError };
});

import {
  BuilderConversationArea,
  type AppliedRulesetSnapshot,
} from "../BuilderConversationArea";
import { asRecord as asRec } from "../asRecord";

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
    playsetId: null,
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
    editedProposal: null,
    createdAt: "2026-12-15T12:00:30.000Z",
    ...overrides,
  };
}

type Rec = Record<string, unknown>;

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * The shipped Ironsworn package as the ruleset snapshot, with one
 * proposed added move cloned from a real action-roll move under a new
 * `_id`, so the saved proposal is schema-shaped by construction and
 * the card's real Datasworn check accepts its result.
 */
function proposalFixture(
  name = "Added builder move",
  suffix = "added321"
): { content: RulesetContent; change: RulesetChange } {
  const content = cloneJson(classic) as unknown as Rec;
  const moves = asRec(content.moves) ?? {};
  for (const node of Object.values(moves)) {
    const nodeRec = asRec(node);
    const contents = asRec(nodeRec?.contents);
    const parentId = nodeRec?._id;
    if (!contents || typeof parentId !== "string") continue;
    for (const entry of Object.values(contents)) {
      const object = asRec(entry);
      if (!object || object.type !== "move") continue;
      if (object.roll_type !== "action_roll") continue;
      const added = cloneJson(object);
      added._id = `${String(object._id)}_${suffix}`;
      added.name = name;
      return {
        content: content as RulesetContent,
        change: {
          kind: "move",
          operation: "add",
          targetId: String(added._id),
          parentId,
          object: added,
        },
      };
    }
  }
  throw new Error("fixture move not found");
}

function proposalMessage(
  proposal: unknown,
  proposalState: BuilderMessageWithId["proposalState"]
): BuilderMessageWithId {
  return savedMessage({
    id: "message-2",
    role: "assistant",
    content: "Here is a move.",
    proposal,
    proposalState,
    createdAt: "2026-12-15T12:00:40.000Z",
  });
}

// Seam under test: the builder page's conversation area against the
// shared conversation thread. Sending streams the builder's reply in
// with Stop; stopping keeps the part received (saved by the server as
// stopped partway, then read back); reopening shows the saved history;
// sending with no conversation open starts one. The model picker lists
// the server's allowed models, shows the creator's saved pick (else
// the first allowed model), saves a new pick to their builder
// settings, and sends each message with the pick showing. Proposal
// messages (ticket #321) host a proposal card: Apply computes the
// change over the ruleset snapshot the page passed in and calls the
// apply function with that snapshot's updated_at and the proposal's
// message id, showing a refusal on the card (staying pending) when
// the function refuses; Dismiss saves the dismissed state.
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
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    vi.clearAllMocks();
  });

  // Width-aware matchMedia stub (the AssetCardDialog.test.tsx
  // pattern): the area's phone check answers from the query string.
  function mockViewportWidth(width: number) {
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
    const noUsage = { named: [], others: 0 };
    getRulesetUsage.mockResolvedValue({
      campaigns: noUsage,
      characters: noUsage,
      asset: noUsage,
    });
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

  async function renderArea(
    snapshot: {
      content?: RulesetContent;
      settings?: RulesetSettings;
      updatedAt?: string;
      onRulesetApplied?: (applied: {
        content: RulesetContent;
        settings: RulesetSettings;
        updatedAt: string;
      }) => void;
      documentIds?: string[];
      target?: BuilderTarget;
      phonePanel?: "conversation" | "earlier";
      onOpenConversationPanel?: () => void;
    } = {}
  ) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <MemoryRouter>
          <ThemeProvider theme={theme}>
            <BuilderConversationArea
              uid={"me"}
              target={snapshot.target ?? { rulesetId: "ruleset-1" }}
              rulesetContent={snapshot.content ?? {}}
              rulesetSettings={snapshot.settings ?? {}}
              rulesetUpdatedAt={
                snapshot.updatedAt ?? "2026-12-15T12:00:00.000Z"
              }
              onRulesetApplied={snapshot.onRulesetApplied}
              documentIds={snapshot.documentIds}
              phonePanel={snapshot.phonePanel}
              onOpenConversationPanel={snapshot.onOpenConversationPanel}
            />
          </ThemeProvider>
        </MemoryRouter>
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

  it("says there are no earlier conversations when the conversations button is pressed and none exist (#773)", async () => {
    stubServerReads([]);

    const view = await renderArea();
    click(view, "Conversations");
    await flush();

    const entry = Array.from(
      view.querySelectorAll('[role="menuitem"]')
    ).find(
      (candidate) =>
        candidate.textContent?.trim() === "No earlier conversations yet"
    );
    expect(entry).toBeTruthy();
  });

  it("lists earlier conversations for the phone tab and opens the pressed one in the Conversation view (#776)", async () => {
    mockViewportWidth(390);
    stubServerReads([
      conversationRow(),
      conversationRow({
        id: "conv-2",
        title: "Stats last week",
        updatedAt: "2026-12-08T12:01:00.000Z",
      }),
    ]);
    const onOpenConversationPanel = vi.fn();

    const view = await renderArea({
      phonePanel: "earlier",
      onOpenConversationPanel,
    });

    const entry = Array.from(view.querySelectorAll('[role="button"]')).find(
      (candidate) => candidate.textContent?.trim() === "Stats last week"
    );
    expect(entry).toBeTruthy();

    act(() => {
      entry?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(fetchBuilderConversation).toHaveBeenCalledWith({
      conversationId: "conv-2",
    });
    expect(onOpenConversationPanel).toHaveBeenCalledTimes(1);
    // Text typed while the list shows is still in the box when
    // the Conversation view comes back (#776): the thread stayed
    // mounted beside the list rather than being rebuilt.
    typeMessage(view, "still typed");
    act(() => {
      root?.render(
        <MemoryRouter>
          <ThemeProvider theme={theme}>
            <BuilderConversationArea
              uid={"me"}
              target={{ rulesetId: "ruleset-1" }}
              rulesetContent={{}}
              rulesetSettings={{}}
              rulesetUpdatedAt={"2026-12-15T12:00:00.000Z"}
              phonePanel={"conversation"}
              onOpenConversationPanel={onOpenConversationPanel}
            />
          </ThemeProvider>
        </MemoryRouter>
      );
    });
    await flush();
    expect(
      (view.querySelector("textarea") as HTMLTextAreaElement | null)?.value
    ).toBe("still typed");
  });

  it("says there are no earlier conversations yet in the phone tab when none exist (#776)", async () => {
    mockViewportWidth(390);
    stubServerReads([]);
    const onOpenConversationPanel = vi.fn();

    const view = await renderArea({
      phonePanel: "earlier",
      onOpenConversationPanel,
    });

    const list = view.querySelector('[aria-label="Earlier conversations"]');
    expect(list?.textContent).toContain("No earlier conversations yet");
    expect(onOpenConversationPanel).not.toHaveBeenCalled();
  });

  it("sends the ticked document ids with each message (#326)", async () => {
    stubServerReads([conversationRow()]);
    stubReply("Here it is.");
    const documentIds = ["me/ruleset-1/long-rules.md"];

    const view = await renderArea({ documentIds });
    typeMessage(view, "hello");
    click(view, "Send to builder");
    await flush();

    expect(streamBuilderChat).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "conv-1", message: "hello", documentIds })
    );
  });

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
            <BuilderConversationArea
              uid={"me"}
              target={{ rulesetId: "ruleset-1" }}
              rulesetContent={{}}
              rulesetSettings={{}}
              rulesetUpdatedAt={""}
            />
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
            <BuilderConversationArea
              uid={"me"}
              target={{ rulesetId: "ruleset-1" }}
              rulesetContent={{}}
              rulesetSettings={{}}
              rulesetUpdatedAt={""}
            />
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

    expect(fetchBuilderModels).toHaveBeenCalledWith({ rulesetId: "ruleset-1" });
    // A ruleset target reads the shared pick unnamed, as before
    // #376 (#487): a pick naming this ruleset would not show on the
    // creator's other rulesets.
    expect(fetchBuilderSettings).toHaveBeenCalledWith(undefined);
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
        targetKind: "ruleset",
      })
    );
  });

  it("aims a playset target at the playset's conversations, models, settings and chat (#376)", async () => {
    stubServerReads([]);
    createBuilderConversation.mockResolvedValue("conv-1");
    stubReply("Welcome to the vale.");

    const documentIds = ["me/playset-playset-1/map.png"];
    const view = await renderArea({
      target: { playsetId: "playset-1" },
      documentIds,
    });

    expect(listBuilderConversations).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(fetchBuilderModels).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(fetchBuilderSettings).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });

    typeMessage(view, "hello");
    click(view, "Send to builder");
    await vi.waitFor(() => {
      expect(view.textContent).toContain("Welcome to the vale.");
    });

    expect(createBuilderConversation).toHaveBeenCalledWith({
      playsetId: "playset-1",
    });
    expect(streamBuilderChat).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        message: "hello",
        targetKind: "playset",
      })
    );
    // A playset target sends its ticked documents and images with the
    // message (#382), as a ruleset target sends its documents (#326).
    const chatArg = streamBuilderChat.mock.calls.at(-1)?.[0] as {
      documentIds?: string[];
    };
    expect(chatArg.documentIds).toEqual(documentIds);
  });

  it("saves a playset pick naming the playset target (#376)", async () => {
    stubServerReads([
      conversationRow({ rulesetId: null, playsetId: "playset-1" }),
    ]);

    const view = await renderArea({ target: { playsetId: "playset-1" } });
    selectModel(view, "second-model");
    await flush();

    expect(saveBuilderSettings).toHaveBeenCalledWith({
      model: "second-model",
      target: { playsetId: "playset-1" },
    });
  });

  it("offers no Apply for a ruleset change on a playset target (#376, #379)", async () => {
    const fixture = proposalFixture();
    serverMessages = [
      savedMessage({ id: "message-1", content: "Set up the vale." }),
      proposalMessage({ change: fixture.change }, "pending"),
    ];
    stubServerReads([
      conversationRow({ rulesetId: null, playsetId: "playset-1" }),
    ]);

    const view = await renderArea({ target: { playsetId: "playset-1" } });

    expect(view.textContent).toContain("Here is a move.");
    // A ruleset change is not a playset proposal: the playset card
    // refuses it by name and offers no Apply.
    expect(view.textContent).toContain("unknown playset proposal kind");
    expect(
      [...view.querySelectorAll("button")].some((b) =>
        b.getAttribute("aria-label")?.includes("Apply proposal")
      )
    ).toBe(false);
  });

  it("hosts a pending playset proposal card and applies it through the playset apply call (#379)", async () => {
    const npcProposal = {
      kind: "npc",
      name: "Miri Tidewalker",
      voice: "Low and quick",
      gmDetails: { goal: "Get the ferry running" },
      notes: { public: "Ask for Miri at the tide gate." },
    };
    serverMessages = [
      savedMessage({ id: "message-1", content: "Set up the vale." }),
      proposalMessage({ change: npcProposal }, "pending"),
    ];
    // proposalMessage's text is the ruleset fixture's; the card keys
    // off the saved proposal, not the reply text.
    stubServerReads([
      conversationRow({ rulesetId: null, playsetId: "playset-1" }),
    ]);
    applyPlaysetProposal.mockResolvedValue({
      itemId: "npc-1",
      itemKind: "npc",
    });

    const view = await renderArea({ target: { playsetId: "playset-1" } });

    expect(view.textContent).toContain("Miri Tidewalker");
    expect(buttonByLabel(view, "Apply proposal")).toBeTruthy();

    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Applied");
    });
    expect(applyPlaysetProposal).toHaveBeenCalledTimes(1);
    expect(applyPlaysetProposal).toHaveBeenCalledWith({
      proposalMessageId: "message-2",
      item: npcProposal,
    });
    expect(applyRulesetChange).not.toHaveBeenCalled();
    expect(saveBuilderProposalState).not.toHaveBeenCalled();
    expect(
      view.querySelectorAll('button[aria-label="Apply proposal"]')
    ).toHaveLength(0);
  });

  it("shows a refused playset apply on its card and leaves it pending (#379)", async () => {
    serverMessages = [
      proposalMessage(
        { change: { kind: "lore", name: "The Salt Tithe" } },
        "pending"
      ),
    ];
    stubServerReads([
      conversationRow({ rulesetId: null, playsetId: "playset-1" }),
    ]);
    // The shape the database error arrives in: a plain object carrying
    // the refusal message and its SQLSTATE code.
    applyPlaysetProposal.mockRejectedValue({
      message: "only a pending proposal can be applied",
      code: "23514",
    });

    const view = await renderArea({ target: { playsetId: "playset-1" } });
    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain(
        "only a pending proposal can be applied"
      );
    });
    expect(buttonByLabel(view, "Apply proposal")).toBeTruthy();
  });

  it("applies a random table proposal through the playset apply call (#380)", async () => {
    const tableProposal = {
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    };
    serverMessages = [
      proposalMessage({ change: tableProposal }, "pending"),
    ];
    stubServerReads([
      conversationRow({ rulesetId: null, playsetId: "playset-1" }),
    ]);
    applyPlaysetProposal.mockResolvedValue({
      itemId: "table-1",
      itemKind: "random-table",
    });
    const view = await renderArea({ target: { playsetId: "playset-1" } });
    expect(view.textContent).toContain("Harbour weather");
    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Applied");
    });
    expect(applyPlaysetProposal).toHaveBeenCalledTimes(1);
    expect(applyPlaysetProposal).toHaveBeenCalledWith({
      proposalMessageId: "message-2",
      item: tableProposal,
    });
    expect(
      view.querySelectorAll('button[aria-label="Apply proposal"]')
    ).toHaveLength(0);
  });

  it("dismisses a pending playset proposal through the saved state (#379)", async () => {
    serverMessages = [
      proposalMessage(
        { change: { kind: "lore", name: "The Salt Tithe" } },
        "pending"
      ),
    ];
    stubServerReads([
      conversationRow({ rulesetId: null, playsetId: "playset-1" }),
    ]);
    saveBuilderProposalState.mockResolvedValue(undefined);

    const view = await renderArea({ target: { playsetId: "playset-1" } });
    click(view, "Dismiss proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Dismissed");
    });
    expect(saveBuilderProposalState).toHaveBeenCalledWith({
      messageId: "message-2",
      state: "dismissed",
    });
    expect(applyPlaysetProposal).not.toHaveBeenCalled();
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

    // Saved unnamed for a ruleset target, as before #376 (#487), so
    // the pick stays the creator's shared builder pick.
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
    expect(logError).toHaveBeenCalledWith(
      "BuilderConversationArea",
      expect.any(Error)
    );
  });

  it("logs nothing but still keeps the conversation when the builder is not set up", async () => {
    stubServerReads([conversationRow()]);
    fetchBuilderModels.mockRejectedValue(
      new BuilderRequestError("NOT_SET_UP", "The builder request failed.", {
        status: 503,
        ref: "srv-ref-1",
      })
    );
    serverMessages = [savedMessage({ content: "Add a move." })];

    const view = await renderArea();

    expect(modelPicker(view)).toBeNull();
    expect(view.textContent).toContain("Add a move.");
    expect(logError).not.toHaveBeenCalled();
  });

  it("shows the not-set-up notice with a ruleset link and a disabled composer at once (#732)", async () => {
    stubServerReads([conversationRow()]);
    fetchBuilderModels.mockRejectedValue(
      new BuilderRequestError("NOT_SET_UP", "The builder request failed.", {
        status: 503,
        ref: "srv-ref-1",
      })
    );

    const view = await renderArea();

    expect(view.textContent).toContain(
      "The builder isn't set up on this server"
    );
    const link = Array.from(view.querySelectorAll("a")).find((entry) =>
      entry.getAttribute("href")?.includes("/rulesets/ruleset-1")
    );
    expect(link?.getAttribute("href")).toBe("/rulesets/ruleset-1");
    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.disabled).toBe(true);
    expect(
      (buttonByLabel(view, "Send to builder") as HTMLButtonElement).disabled
    ).toBe(true);
    expect(logError).not.toHaveBeenCalled();
  });

  it("links the not-set-up notice to the adventure page for an adventure target (#732)", async () => {
    stubServerReads([
      conversationRow({ rulesetId: null, playsetId: "playset-1" }),
    ]);
    fetchBuilderModels.mockRejectedValue(
      new BuilderRequestError("NOT_SET_UP", "The builder request failed.", {
        status: 503,
        ref: "srv-ref-1",
      })
    );

    const view = await renderArea({ target: { playsetId: "playset-1" } });

    expect(view.textContent).toContain(
      "The builder isn't set up on this server"
    );
    const link = Array.from(view.querySelectorAll("a")).find((entry) =>
      entry.getAttribute("href")?.includes("/adventures/playset-1")
    );
    expect(link?.getAttribute("href")).toBe("/adventures/playset-1");
    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.disabled).toBe(true);
    expect(
      (buttonByLabel(view, "Send to builder") as HTMLButtonElement).disabled
    ).toBe(true);
    // No on-screen playset wording in the conversation area (#732).
    expect(view.textContent).not.toContain("this playset");
  });

  it("shows no notice and leaves the composer enabled when the model list fails any other way (#732)", async () => {
    stubServerReads([conversationRow()]);
    fetchBuilderModels.mockRejectedValue(new Error("functions down"));

    const view = await renderArea();

    expect(view.textContent).not.toContain(
      "The builder isn't set up on this server"
    );
    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.disabled).toBe(false);
  });

  it("keeps the typed message when sending fails, shows the generic failure with its ref, and a second Send retries with the same text (#732)", async () => {
    stubServerReads([conversationRow()]);
    streamBuilderChat.mockRejectedValueOnce(
      new BuilderRequestError("UPSTREAM_ERROR", "secret upstream wording", {
        status: 502,
        ref: "FAIL12",
      })
    );
    stubReply("Here it is.");

    const view = await renderArea();
    typeMessage(view, "Add a harbour master");
    click(view, "Send to builder");
    await flush();

    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.value).toBe("Add a harbour master");
    expect(view.textContent).toContain("The builder request failed.");
    expect(view.textContent).toContain("(ref: FAIL12)");
    expect(view.textContent).not.toContain("secret upstream wording");

    click(view, "Send to builder");
    await vi.waitFor(() => {
      expect(view.textContent).toContain("Here it is.");
    });
    expect(streamBuilderChat).toHaveBeenCalledTimes(2);
    expect(streamBuilderChat.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ message: "Add a harbour master" })
    );
    expect(streamBuilderChat.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ message: "Add a harbour master" })
    );
    // The retry succeeded, so the kept text is cleared once the
    // stream settles (the reply text lands a beat before that).
    await vi.waitFor(() => {
      expect(box?.value).toBe("");
    });
  });

  it("drops the not-set-up notice at once when the target changes, before the new model list loads (#732)", async () => {
    stubServerReads([conversationRow()]);
    fetchBuilderModels.mockRejectedValueOnce(
      new BuilderRequestError("NOT_SET_UP", "The builder request failed.", {
        status: 503,
        ref: "srv-ref-1",
      })
    );
    // The next target's model list never resolves in this test: the
    // notice must still go the moment the target changes, not when
    // that fetch settles.
    fetchBuilderModels.mockImplementationOnce(
      () => new Promise(() => {})
    );
    const pendingSettings = fetchBuilderSettings.mockResolvedValue(null);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const view = container;
    const renderTarget = (rulesetId: string) => {
      act(() => {
        root?.render(
          <MemoryRouter>
            <ThemeProvider theme={theme}>
              <BuilderConversationArea
                uid={"me"}
                target={{ rulesetId }}
                rulesetContent={{}}
                rulesetSettings={{}}
                rulesetUpdatedAt={""}
              />
            </ThemeProvider>
          </MemoryRouter>
        );
      });
    };
    renderTarget("ruleset-1");
    await flush();
    await pendingSettings;
    expect(view.textContent).toContain(
      "The builder isn't set up on this server"
    );

    renderTarget("ruleset-2");
    await flush();

    expect(view.textContent).not.toContain(
      "The builder isn't set up on this server"
    );
    const box = view.querySelector("textarea") as HTMLTextAreaElement | null;
    expect(box?.disabled).toBe(false);
  });

  it("hosts a pending proposal card and applies it through the apply function", async () => {
    const fixture = proposalFixture();
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add a move." }),
      proposalMessage({ change: fixture.change }, "pending"),
    ];
    stubServerReads([conversationRow()]);
    applyRulesetChange.mockResolvedValue({
      changeId: "change-1",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });
    const onRulesetApplied = vi.fn();

    const view = await renderArea({
      content: fixture.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
      onRulesetApplied,
    });

    expect(view.textContent).toContain("Added builder move");
    expect(buttonByLabel(view, "Apply proposal")).toBeTruthy();

    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Applied");
    });
    expect(applyRulesetChange).toHaveBeenCalledTimes(1);
    expect(applyRulesetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        rulesetId: "ruleset-1",
        expectedUpdatedAt: "2026-12-15T12:00:00.000Z",
        proposalMessageId: "message-2",
        change: fixture.change,
        before: null,
      })
    );
    const appliedArg = applyRulesetChange.mock.calls[0]?.[0] as {
      content: RulesetContent;
      settings: RulesetSettings;
      after: unknown;
    };
    expect(JSON.stringify(appliedArg.content)).toContain(
      "Added builder move"
    );
    expect(appliedArg.after).toMatchObject({ name: "Added builder move" });
    expect(onRulesetApplied).toHaveBeenCalledWith({
      content: appliedArg.content,
      settings: {},
      updatedAt: "2026-12-15T13:00:00.000Z",
    });
    // The apply function marks the proposal applied itself (#330);
    // no separate state save rides along.
    expect(saveBuilderProposalState).not.toHaveBeenCalled();
    expect(
      view.querySelectorAll('button[aria-label="Apply proposal"]')
    ).toHaveLength(0);
  });

  it("records a remove proposal with the removed move's position, so undo restores it there (#322)", async () => {
    const fixture = proposalFixture();
    // The move the add fixture cloned, at its place in its category:
    // removing it must record that place beside the change.
    let removeChange: RulesetChange | undefined;
    let expectedIndex = -1;
    for (const node of Object.values(
      asRec(fixture.content.moves) ?? {}
    )) {
      const nodeRec = asRec(node);
      const contents = asRec(nodeRec?.contents);
      const parentId = nodeRec?._id;
      if (!contents || typeof parentId !== "string") continue;
      for (const [key, entry] of Object.entries(contents)) {
        const object = asRec(entry);
        if (!object || object.type !== "move") continue;
        if (object.roll_type !== "action_roll") continue;
        removeChange = {
          kind: "move",
          operation: "remove",
          targetId: String(object._id),
          parentId,
        };
        expectedIndex = Object.keys(contents).indexOf(key);
        break;
      }
      if (removeChange) break;
    }
    if (!removeChange || expectedIndex < 0) {
      throw new Error("fixture move not found");
    }
    serverMessages = [
      savedMessage({ id: "message-1", content: "Remove a move." }),
      proposalMessage({ change: removeChange }, "pending"),
    ];
    stubServerReads([conversationRow()]);
    applyRulesetChange.mockResolvedValue({
      changeId: "change-1",
      updatedAt: "2026-12-15T13:00:00.000Z",
    });

    const view = await renderArea({
      content: fixture.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
    });

    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Applied");
    });
    expect(applyRulesetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        proposalMessageId: "message-2",
        change: { ...removeChange, index: expectedIndex },
        after: null,
      })
    );
    const appliedArg = applyRulesetChange.mock.calls[0]?.[0] as {
      before: unknown;
    };
    expect(appliedArg.before).toMatchObject({
      _id: removeChange.targetId,
    });
  });

  it("previews the removed move on an applied remove card re-rendered from saved state (#593)", async () => {
    const fixture = proposalFixture();
    // The first action-roll move in the fixture, as the remove
    // proposal targets it, with the object it removes.
    let removeChange: RulesetChange | undefined;
    let removedObject: Rec | undefined;
    for (const node of Object.values(
      asRec(fixture.content.moves) ?? {}
    )) {
      const nodeRec = asRec(node);
      const contents = asRec(nodeRec?.contents);
      const parentId = nodeRec?._id;
      if (!contents || typeof parentId !== "string") continue;
      for (const entry of Object.values(contents)) {
        const object = asRec(entry);
        if (!object || object.type !== "move") continue;
        if (object.roll_type !== "action_roll") continue;
        removeChange = {
          kind: "move",
          operation: "remove",
          targetId: String(object._id),
          parentId,
        };
        removedObject = cloneJson(object);
        break;
      }
      if (removeChange) break;
    }
    if (!removeChange || !removedObject) {
      throw new Error("fixture move not found");
    }
    // The ruleset as it stands after the removal landed: the move is
    // gone, so the card cannot recompute the change against it.
    const appliedContent = cloneJson(fixture.content) as Rec;
    for (const node of Object.values(asRec(appliedContent.moves) ?? {})) {
      const nodeRec = asRec(node);
      if (!nodeRec || nodeRec._id !== removeChange.parentId) continue;
      const contents = asRec(nodeRec.contents);
      if (!contents) continue;
      for (const [key, entry] of Object.entries(contents)) {
        if (asRec(entry)?._id === removeChange.targetId) {
          delete contents[key];
        }
      }
    }
    // The saved state a reload reads back: the applied remove's
    // proposal carries the change beside the object it removed.
    serverMessages = [
      savedMessage({ id: "message-1", content: "Remove a move." }),
      proposalMessage(
        { change: removeChange, before: removedObject },
        "applied"
      ),
    ];
    stubServerReads([conversationRow()]);

    const view = await renderArea({
      content: appliedContent as RulesetContent,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
    });

    expect(view.textContent).toContain("Applied");
    expect(view.textContent).toContain(String(removedObject.name));
    const strongHit = asRec(
      asRec(removedObject.outcomes)?.strong_hit
    )?.text;
    if (typeof strongHit === "string" && strongHit.length > 0) {
      expect(view.textContent).toContain(strongHit);
    }
    expect(
      view.querySelectorAll('button[aria-label="Apply proposal"]')
    ).toHaveLength(0);
  });

  it("shows a stale-ruleset refusal on the card and keeps the proposal pending", async () => {
    const fixture = proposalFixture();
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add a move." }),
      proposalMessage({ change: fixture.change }, "pending"),
    ];
    stubServerReads([conversationRow()]);
    // The shape the database error arrives in (#320): a plain object
    // carrying the refusal message and its SQLSTATE code.
    applyRulesetChange.mockRejectedValue({
      message: "the ruleset changed; try again",
      code: "P0001",
    });
    const onRulesetApplied = vi.fn();

    const view = await renderArea({
      content: fixture.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
      onRulesetApplied,
    });

    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("the ruleset changed; try again");
    });
    // Nothing was saved as applied: the card stays pending (Apply is
    // still offered, no Applied mark), the snapshot does not move,
    // and no separate proposal-state save happened.
    expect(view.textContent).not.toContain("Applied");
    expect(buttonByLabel(view, "Apply proposal")).toBeTruthy();
    expect(onRulesetApplied).not.toHaveBeenCalled();
    expect(saveBuilderProposalState).not.toHaveBeenCalled();
  });

  it("refreshes the snapshot after a stale refusal so a retry applies against the refreshed snapshot", async () => {
    const fixture = proposalFixture();
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add a move." }),
      proposalMessage({ change: fixture.change }, "pending"),
    ];
    stubServerReads([conversationRow()]);
    applyRulesetChange
      .mockRejectedValueOnce({
        message: "the ruleset changed; try again",
        code: "P0001",
      })
      .mockResolvedValueOnce({
        changeId: "change-retry",
        updatedAt: "2026-12-15T14:00:00.000Z",
      });
    const staleAt = "2026-12-15T12:00:00.000Z";
    const freshAt = "2026-12-15T13:00:00.000Z";
    const freshSnapshot: AppliedRulesetSnapshot = {
      content: fixture.content,
      settings: {},
      updatedAt: freshAt,
    };
    const refreshRulesetSnapshot = vi.fn(async () => freshSnapshot);
    const onRulesetApplied = vi.fn();

    // The harness plays the page's role (RulesetBuilderPage): it owns
    // the snapshot, feeds an applied or refreshed snapshot back as
    // props, and its refresh reads the ruleset's current row.
    function SnapshotHarness() {
      const [snapshot, setSnapshot] = useState<AppliedRulesetSnapshot>({
        content: fixture.content,
        settings: {},
        updatedAt: staleAt,
      });
      return (
        <BuilderConversationArea
          uid={"me"}
          target={{ rulesetId: "ruleset-1" }}
          rulesetContent={snapshot.content}
          rulesetSettings={snapshot.settings}
          rulesetUpdatedAt={snapshot.updatedAt}
          onRulesetApplied={(applied) => {
            setSnapshot(applied);
            onRulesetApplied(applied);
          }}
          refreshRulesetSnapshot={async () => {
            const fresh = await refreshRulesetSnapshot();
            if (fresh) {
              setSnapshot(fresh);
            }
            return fresh;
          }}
        />
      );
    }

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <SnapshotHarness />
        </ThemeProvider>
      );
    });
    await flush();
    const view = container;

    click(view, "Apply proposal");

    // The stale refusal shows and the card stays pending, but the
    // area first asked the page to refresh its snapshot, so the
    // retry below no longer sends the stale timestamp.
    await vi.waitFor(() => {
      expect(view.textContent).toContain("the ruleset changed; try again");
      expect(refreshRulesetSnapshot).toHaveBeenCalledTimes(1);
    });
    expect(view.textContent).not.toContain("Applied");
    expect(buttonByLabel(view, "Apply proposal")).toBeTruthy();

    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Applied");
    });
    expect(applyRulesetChange).toHaveBeenCalledTimes(2);
    const retryArg = applyRulesetChange.mock.calls[1]?.[0] as {
      expectedUpdatedAt: string;
      proposalMessageId: string;
    };
    expect(retryArg.expectedUpdatedAt).toBe(freshAt);
    expect(retryArg.proposalMessageId).toBe("message-2");
    expect(onRulesetApplied).toHaveBeenCalledWith(
      expect.objectContaining({ updatedAt: "2026-12-15T14:00:00.000Z" })
    );
  });

  it("dismisses a pending proposal, saves the dismissed state, and shows it dismissed", async () => {
    const fixture = proposalFixture();
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add a move." }),
      proposalMessage({ change: fixture.change }, "pending"),
    ];
    stubServerReads([conversationRow()]);
    saveBuilderProposalState.mockResolvedValue(undefined);

    const view = await renderArea({
      content: fixture.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
    });

    click(view, "Dismiss proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toContain("Dismissed");
    });
    expect(saveBuilderProposalState).toHaveBeenCalledWith({
      messageId: "message-2",
      state: "dismissed",
    });
    expect(applyRulesetChange).not.toHaveBeenCalled();
    expect(
      view.querySelectorAll('button[aria-label="Dismiss proposal"]')
    ).toHaveLength(0);
  });

  it("shows the failure reference on the card when dismissing fails and keeps the proposal pending", async () => {
    const fixture = proposalFixture();
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add a move." }),
      proposalMessage({ change: fixture.change }, "pending"),
    ];
    stubServerReads([conversationRow()]);
    saveBuilderProposalState.mockRejectedValue(
      new Error("row-level security policy violated")
    );

    const view = await renderArea({
      content: fixture.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
    });

    click(view, "Dismiss proposal");

    // The card's inline failure carries the same reference shape the
    // conversation surface's snackbar uses (`message (ref: …)`), and
    // the raw error wording never reaches the screen.
    await vi.waitFor(() => {
      expect(view.textContent).toMatch(
        /The builder request failed\. \(ref: [A-Z0-9]{6}\)/
      );
    });
    expect(view.textContent).not.toContain("row-level security");
    expect(view.textContent).not.toContain("Dismissed");
    expect(buttonByLabel(view, "Dismiss proposal")).toBeTruthy();
    expect(applyRulesetChange).not.toHaveBeenCalled();
  });

  it("shows the fixed failure text with a reference when applying fails to reach the server", async () => {
    const fixture = proposalFixture();
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add a move." }),
      proposalMessage({ change: fixture.change }, "pending"),
    ];
    stubServerReads([conversationRow()]);
    // A network failure arrives the way postgrest-js builds it: a
    // plain object in the database error's shape but with an empty
    // code, carrying the browser's own wording ("Failed to fetch").
    // It must never reach the card (#592).
    applyRulesetChange.mockRejectedValue({
      message: "TypeError: Failed to fetch",
      details: "",
      hint: "",
      code: "",
    });

    const view = await renderArea({
      content: fixture.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
    });

    click(view, "Apply proposal");

    await vi.waitFor(() => {
      expect(view.textContent).toMatch(
        /The builder request failed\. \(ref: [A-Z0-9]{6}\)/
      );
    });
    expect(view.textContent).not.toContain("Failed to fetch");
    expect(view.textContent).not.toContain("Applied");
    expect(buttonByLabel(view, "Apply proposal")).toBeTruthy();
  });

  it("applies a second proposal against the snapshot the first apply handed back, clearing the first card's old refusal", async () => {
    const first = proposalFixture("First builder move", "first321");
    const second = proposalFixture("Second builder move", "second321");
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add two moves." }),
      proposalMessage({ change: first.change }, "pending"),
      savedMessage({
        id: "message-3",
        role: "assistant",
        content: "Here is another move.",
        proposal: { change: second.change },
        proposalState: "pending",
        createdAt: "2026-12-15T12:00:50.000Z",
      }),
    ];
    stubServerReads([conversationRow()]);
    // The first card's first attempt is refused as stale; the
    // second card applies, and the first card's retry then applies
    // against the snapshot that apply handed back.
    applyRulesetChange
      .mockRejectedValueOnce({
        message: "the ruleset changed; try again",
        code: "P0001",
      })
      .mockResolvedValueOnce({
        changeId: "change-second",
        updatedAt: "2026-12-15T13:00:00.000Z",
      })
      .mockResolvedValueOnce({
        changeId: "change-first-retry",
        updatedAt: "2026-12-15T14:00:00.000Z",
      });
    let handedBack:
      | {
          content: RulesetContent;
          settings: RulesetSettings;
          updatedAt: string;
        }
      | undefined;
    const onRulesetApplied = vi.fn(
      (applied: {
        content: RulesetContent;
        settings: RulesetSettings;
        updatedAt: string;
      }) => {
        handedBack = applied;
      }
    );

    const view = await renderArea({
      content: first.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
      onRulesetApplied,
    });

    const applyButtons = () =>
      Array.from(
        view.querySelectorAll('button[aria-label="Apply proposal"]')
      ) as HTMLButtonElement[];
    const clickApply = (index: number) => {
      const button = applyButtons()[index];
      if (!button) {
        throw new Error(`no Apply button at ${index}`);
      }
      act(() => {
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    // First card refused as stale, second card applied.
    clickApply(0);
    await vi.waitFor(() => {
      expect(view.textContent).toContain("the ruleset changed; try again");
    });
    clickApply(1);
    await vi.waitFor(() => {
      expect(onRulesetApplied).toHaveBeenCalledTimes(1);
    });
    if (!handedBack) {
      throw new Error("no snapshot handed back");
    }

    // The page feeds the handed-back snapshot back as props (the
    // wiring RulesetBuilderPage owns); the first card's stale
    // refusal, written against the old snapshot, is gone.
    const nextSnapshot = handedBack;
    await act(async () => {
      root?.render(
        <ThemeProvider theme={theme}>
          <BuilderConversationArea
            uid={"me"}
            target={{ rulesetId: "ruleset-1" }}
            rulesetContent={nextSnapshot.content}
            rulesetSettings={nextSnapshot.settings}
            rulesetUpdatedAt={nextSnapshot.updatedAt}
            onRulesetApplied={onRulesetApplied}
          />
        </ThemeProvider>
      );
    });
    expect(view.textContent).not.toContain(
      "the ruleset changed; try again"
    );

    // Retrying the first card computes over the new snapshot: it
    // expects the handed-back updated_at and its content already
    // holds the second card's move.
    clickApply(0);
    await vi.waitFor(() => {
      expect(applyRulesetChange).toHaveBeenCalledTimes(3);
    });
    const retryArg = applyRulesetChange.mock.calls[2]?.[0] as {
      content: RulesetContent;
      expectedUpdatedAt: string;
      proposalMessageId: string;
    };
    expect(retryArg.expectedUpdatedAt).toBe("2026-12-15T13:00:00.000Z");
    expect(retryArg.proposalMessageId).toBe("message-2");
    expect(JSON.stringify(retryArg.content)).toContain("Second builder move");
  });

  it("shows a two-proposal reply's text once, with both cards under it", async () => {
    const first = proposalFixture("First builder move", "first321");
    const second = proposalFixture("Second builder move", "second321");
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add two moves." }),
      savedMessage({
        id: "message-2",
        role: "assistant",
        content: "Two changes coming.",
        proposal: { change: first.change },
        proposalState: "pending",
        createdAt: "2026-12-15T12:00:40.000Z",
      }),
      savedMessage({
        id: "message-3",
        role: "assistant",
        content: "Two changes coming.",
        proposal: { change: second.change },
        proposalState: "pending",
        createdAt: "2026-12-15T12:00:50.000Z",
      }),
    ];
    stubServerReads([conversationRow()]);

    const view = await renderArea({
      content: first.content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
    });

    // One reply saved once per proposal still reads as one message.
    expect(view.textContent?.split("Two changes coming.")).toHaveLength(2);
    expect(view.textContent).toContain("First builder move");
    expect(view.textContent).toContain("Second builder move");
    expect(
      view.querySelectorAll('button[aria-label="Apply proposal"]')
    ).toHaveLength(2);
  });

  it("shows a mid-stream upstream failure with its reference (#591)", async () => {
    stubServerReads([conversationRow()]);
    // What the client throws when the builder's document loop fails
    // mid-stream: the shared transport's UPSTREAM_ERROR carrying the
    // server log's reference.
    streamBuilderChat.mockRejectedValue(
      new BuilderRequestError(
        "UPSTREAM_ERROR",
        "The builder request failed.",
        { status: 502, ref: "XYZ789" }
      )
    );

    const view = await renderArea();
    typeMessage(view, "Summarise my rulebook");
    click(view, "Send to builder");

    await vi.waitFor(() => {
      expect(view.textContent).toContain(
        "The builder request failed. (ref: XYZ789)"
      );
    });
  });

  it("shows the ticked-image refusal text with its reference, not the generic failure (#682)", async () => {
    stubServerReads([conversationRow()]);
    // What the client throws when the server refuses the turn's ticked
    // images as too large or unreadable (#682): a 422 INVALID_IMAGES
    // carrying the server log's reference. The screen shows the fixed
    // text for the code, never the server's wording.
    streamBuilderChat.mockRejectedValue(
      new BuilderRequestError(
        "INVALID_IMAGES",
        "One of the ticked images is over the 10 MB limit for a single image.",
        { status: 422, ref: "IMG682" }
      )
    );

    const view = await renderArea();
    typeMessage(view, "Summarise my rulebook");
    click(view, "Send to builder");

    await vi.waitFor(() => {
      expect(view.textContent).toContain(
        "The ticked images are too large or can't be read. Try smaller images or upload them again. (ref: IMG682)"
      );
    });
    expect(view.textContent).not.toContain("The builder request failed.");
  });

  it("hosts an invalid proposal as an error card with no Apply or Dismiss", async () => {
    serverMessages = [
      savedMessage({ id: "message-1", content: "Add an oracle." }),
      proposalMessage(
        {
          change: { kind: "oracle-table", operation: "add" },
          problem: "oracle collection missing was not found",
        },
        "invalid"
      ),
    ];
    stubServerReads([conversationRow()]);

    const view = await renderArea({
      content: proposalFixture().content,
      settings: {},
      updatedAt: "2026-12-15T12:00:00.000Z",
    });

    expect(view.textContent).toContain(
      "oracle collection missing was not found"
    );
    expect(
      view.querySelectorAll('button[aria-label="Apply proposal"]')
    ).toHaveLength(0);
    expect(
      view.querySelectorAll('button[aria-label="Dismiss proposal"]')
    ).toHaveLength(0);
  });
});
