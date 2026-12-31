/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import {
  PlaysetProposalCard,
  type PlaysetProposalCardProps,
} from "../PlaysetProposalCard";

// Seam under test: the playset proposal card (#379) against the shared
// proposal shape check (#378). Each kind previews readably -- its name,
// voice or GM details and its Markdown notes -- with Apply and Dismiss
// while pending; an applied or dismissed card shows its state with no
// buttons, and an invalid or unreadable proposal shows the problem
// with no Apply. The map-image check (#383, #682) runs against the real
// builder-documents listing over a mocked storage client, so a failed
// list, a retry and an image past the first page of a hundred files are
// exercised end to end. What this misses: hosting in the conversation
// and the apply call itself (the BuilderConversationArea and live DB
// tests).

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

URL.revokeObjectURL = vi.fn();

const getBuilderDocumentImageUrl = vi.hoisted(() =>
  vi.fn(async (path: string): Promise<string> => `blob:${path}`)
);

// The storage listing behind the real builder-documents listing
// (#682): the tests page it themselves, so a rejected list is the
// image check failing, and a named image past the first hundred
// files exercises the listing's pagination end to end.
const storageList = vi.hoisted(() => vi.fn());

vi.mock("config/supabase.config", () => ({
  getSupabaseClient: () => ({
    storage: {
      from: () => ({
        list: storageList,
      }),
    },
  }),
}));

vi.mock("api-calls/rulesets/builderDocuments", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("api-calls/rulesets/builderDocuments")
    >();
  return {
    ...actual,
    getBuilderDocumentImageUrl,
  };
});

/** One storage listing entry as the real listing reads it. */
function storedListingEntry(name: string) {
  return { name, metadata: { size: 3 } };
}

// The hexagon's ruleset profile only needs "no ruleset loaded yet".
type TestState = { rules: { baseRuleset: unknown } };
const state: TestState = { rules: { baseRuleset: undefined } };
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

const theme = createTheme();

describe("PlaysetProposalCard", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  beforeEach(() => {
    storageList.mockReset();
    storageList.mockResolvedValue({ data: [], error: null });
  });

  function renderCard(props: PlaysetProposalCardProps) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetProposalCard {...props} />
        </ThemeProvider>
      );
    });
    return container;
  }

  function hasButton(view: HTMLDivElement, label: string): boolean {
    return Array.from(view.querySelectorAll("button")).some(
      (entry) => entry.textContent?.trim() === label
    );
  }

  it("previews a pending NPC proposal with its voice, GM details and notes, and offers Apply and Dismiss", () => {
    const onApply = vi.fn();
    const onDismiss = vi.fn();
    const view = renderCard({
      proposal: {
        kind: "npc",
        name: "Miri Tidewalker",
        voice: "Low and quick",
        gmDetails: {
          goal: "Get the ferry running",
          role: "Harbour pilot",
          firstLook: "Salt-stained coat",
        },
        notes: {
          public: "Ask for **Miri** at the tide gate.",
          gmOnly: "She owes the harbormaster.",
        },
      },
      state: { status: "pending" },
      onApply,
      onDismiss,
    });

    expect(view.textContent).toContain("Miri Tidewalker");
    expect(view.textContent).toContain("Low and quick");
    expect(view.textContent).toContain("Get the ferry running");
    expect(view.textContent).toContain("Harbour pilot");
    expect(view.textContent).toContain("Salt-stained coat");
    expect(view.textContent).toContain("Ask for **Miri** at the tide gate.");
    expect(view.textContent).toContain("She owes the harbormaster.");
    expect(hasButton(view, "Apply")).toBe(true);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("shows an NPC proposal's rank on the card when it has one (#743)", () => {
    const view = renderCard({
      proposal: {
        kind: "npc",
        name: "Miri Tidewalker",
        voice: "Low and quick",
        rank: "formidable",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("Rank");
    expect(view.textContent).toContain("Formidable");
  });

  it("previews a pending location proposal with its GM details and notes", () => {
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        gmDetails: {
          descriptor: "A bell beneath the harbour",
          trouble: "The tide is rising",
          fields: { mood: "Uneasy" },
        },
        notes: { public: "Ring it once.", gmOnly: "Something answers." },
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("The Drowned Bell");
    expect(view.textContent).toContain("A bell beneath the harbour");
    expect(view.textContent).toContain("The tide is rising");
    expect(view.textContent).toContain("Uneasy");
    expect(view.textContent).toContain("Ring it once.");
    expect(view.textContent).toContain("Something answers.");
    expect(hasButton(view, "Apply")).toBe(true);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  async function flushCard(): Promise<void> {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("shows an error with no Apply for a location proposal naming a missing uploaded image (#383)", async () => {
    storageList.mockResolvedValue({
      data: [storedListingEntry("harbour-map.png")],
      error: null,
    });
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        mapBackgroundImageFilename: "missing-map.png",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      uid: "user-1",
      playsetId: "playset-1",
    });
    await flushCard();

    expect(view.textContent).toContain("missing-map.png");
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("previews the named uploaded image under a hex grid and offers Apply (#383)", async () => {
    storageList.mockResolvedValue({
      data: [storedListingEntry("harbour-map.png")],
      error: null,
    });
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        mapBackgroundImageFilename: "harbour-map.png",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      uid: "user-1",
      playsetId: "playset-1",
    });
    await flushCard();

    expect(hasButton(view, "Apply")).toBe(true);
    const preview = view.querySelector("svg[role='img']");
    expect(preview?.getAttribute("aria-label")).toContain("The Drowned Bell");
    const background = preview?.querySelector("image");
    expect(background?.getAttribute("href")).toContain("harbour-map.png");
    expect((preview?.querySelectorAll("polygon").length ?? 0) > 0).toBe(true);
  });

  it("offers Retry, not 'no longer available', when the image check fails, with no Apply (#682)", async () => {
    storageList.mockRejectedValue(new Error("network down"));
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        mapBackgroundImageFilename: "harbour-map.png",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      uid: "user-1",
      playsetId: "playset-1",
    });
    await flushCard();

    expect(view.textContent).not.toContain("no longer available");
    expect(hasButton(view, "Retry")).toBe(true);
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("brings the image and Apply back when Retry succeeds after a failed check (#682)", async () => {
    storageList.mockResolvedValue({
      data: [storedListingEntry("harbour-map.png")],
      error: null,
    });
    storageList.mockRejectedValueOnce(new Error("network down"));
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        mapBackgroundImageFilename: "harbour-map.png",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      uid: "user-1",
      playsetId: "playset-1",
    });
    await flushCard();

    expect(hasButton(view, "Retry")).toBe(true);
    expect(hasButton(view, "Apply")).toBe(false);

    clickButton(view, "Retry image check");
    await flushCard();

    expect(hasButton(view, "Retry")).toBe(false);
    expect(hasButton(view, "Apply")).toBe(true);
    const preview = view.querySelector("svg[role='img']");
    expect(preview?.getAttribute("aria-label")).toContain("The Drowned Bell");
    expect(
      preview?.querySelector("image")?.getAttribute("href")
    ).toContain("harbour-map.png");
  });

  it("finds a named image past the first 100 files in the folder (#682)", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) =>
      storedListingEntry(`notes-${String(index).padStart(3, "0")}.md`)
    );
    storageList.mockImplementation(
      async (_folder: string, options?: { offset?: number }) => {
        const offset = options?.offset ?? 0;
        return offset === 0
          ? { data: firstPage, error: null }
          : { data: [storedListingEntry("harbour-map.png")], error: null };
      }
    );
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        mapBackgroundImageFilename: "harbour-map.png",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      uid: "user-1",
      playsetId: "playset-1",
    });
    await flushCard();

    expect(hasButton(view, "Apply")).toBe(true);
    const preview = view.querySelector("svg[role='img']");
    expect(
      preview?.querySelector("image")?.getAttribute("href")
    ).toContain("harbour-map.png");
  });

  it("shows a named image as still being checked with no Apply when uid and playsetId are absent (#682)", async () => {
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        mapBackgroundImageFilename: "harbour-map.png",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    await flushCard();

    expect(view.textContent).toContain("Still checking");
    expect(view.textContent).toContain("harbour-map.png");
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(true);
    expect(storageList).not.toHaveBeenCalled();
  });

  it("previews a pending lore proposal with its notes", () => {
    const view = renderCard({
      proposal: {
        kind: "lore",
        name: "The Salt Tithe",
        notes: { public: "Every harbour pays in salt." },
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("The Salt Tithe");
    expect(view.textContent).toContain("Every harbour pays in salt.");
    expect(hasButton(view, "Apply")).toBe(true);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("previews a pending random table proposal with its name, die and rows (#393)", () => {
    const view = renderCard({
      proposal: {
        kind: "random-table",
        name: "Harbour weather",
        dieSize: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("New Random table");
    expect(view.textContent).toContain("Harbour weather");
    expect(view.textContent).toContain("d6");
    expect(view.textContent).toContain("1 - 3: Calm");
    expect(view.textContent).toContain("4 - 6: Storm");
    expect(hasButton(view, "Apply")).toBe(true);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("prints a single-face range as one number, as the oracle dialog does (#683)", () => {
    const view = renderCard({
      proposal: {
        kind: "random-table",
        name: "Harbour weather",
        dieSize: 6,
        rows: [
          { low: 1, high: 5, result: "Calm" },
          { low: 6, high: 6, result: "Storm" },
        ],
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("1 - 5: Calm");
    expect(view.textContent).toContain("6: Storm");
    expect(view.textContent).not.toContain("6 - 6");
    expect(view.textContent).not.toContain("6–6");
  });

  it("previews a pending plot step proposal with its title, summary and details (#393)", () => {
    const view = renderCard({
      proposal: {
        kind: "plot-step",
        title: "Reach the tide gate",
        summary: "Miri must open the gate at low tide.",
        details: "The winch chain is rusted through.",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("New Plot step");
    expect(view.textContent).toContain("Reach the tide gate");
    expect(view.textContent).toContain("Miri must open the gate at low tide.");
    expect(view.textContent).toContain("The winch chain is rusted through.");
    expect(hasButton(view, "Apply")).toBe(true);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("previews a pending introduction proposal with its text (#393)", () => {
    const view = renderCard({
      proposal: {
        kind: "introduction",
        introduction: "The harbour towns pay the salt tithe at dawn.",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("New Introduction");
    expect(view.textContent).toContain(
      "The harbour towns pay the salt tithe at dawn."
    );
    expect(hasButton(view, "Apply")).toBe(true);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("shows a random table with a gap in its ranges as an error card with no Apply (#380)", () => {
    const view = renderCard({
      proposal: {
        kind: "random-table",
        name: "Harbour weather",
        dieSize: 6,
        rows: [
          { low: 1, high: 2, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("Gap in ranges: no row covers 3.");
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  it("shows a proposal carrying a database-refused field as an error card with no Apply (#683)", () => {
    const withId = renderCard({
      proposal: {
        kind: "plot-step",
        title: "Arrive",
        id: "some-id",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(withId.textContent).toContain("id");
    expect(hasButton(withId, "Apply")).toBe(false);
    expect(hasButton(withId, "Dismiss")).toBe(true);

    const withParent = renderCard({
      proposal: {
        kind: "npc",
        name: "Mara",
        parentLocationId: "Old Tower",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(withParent.textContent).toContain("parentLocationId");
    expect(hasButton(withParent, "Apply")).toBe(false);
    expect(hasButton(withParent, "Dismiss")).toBe(true);

    const badLocationId = renderCard({
      proposal: {
        kind: "location",
        name: "Keep",
        id: "not-a-uuid",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(badLocationId.textContent).toContain("uuid");
    expect(hasButton(badLocationId, "Apply")).toBe(false);
    expect(hasButton(badLocationId, "Dismiss")).toBe(true);
  });

  it("shows an applied card as applied with no buttons, and a dismissed card as dismissed with no buttons", () => {
    const applied = renderCard({
      proposal: { kind: "npc", name: "Applied ferryman" },
      state: { status: "applied" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(applied.textContent).toContain("Applied ferryman");
    expect(applied.textContent).toContain("Applied");
    expect(hasButton(applied, "Apply")).toBe(false);
    expect(hasButton(applied, "Dismiss")).toBe(false);

    const dismissed = renderCard({
      proposal: { kind: "lore", name: "Dismissed tithe" },
      state: { status: "dismissed" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(dismissed.textContent).toContain("Dismissed tithe");
    expect(dismissed.textContent).toContain("Dismissed");
    expect(hasButton(dismissed, "Apply")).toBe(false);
    expect(hasButton(dismissed, "Dismiss")).toBe(false);
  });

  it("shows an invalid proposal's problem with no Apply", () => {
    const view = renderCard({
      proposal: { kind: "npc" },
      state: {
        status: "invalid",
        problem: "a npc proposal must have a name",
      },
    });

    expect(view.textContent).toContain("a npc proposal must have a name");
    expect(hasButton(view, "Apply")).toBe(false);
  });

  it("refuses a pending proposal it cannot read, naming the problem and offering only Dismiss", () => {
    const view = renderCard({
      proposal: { kind: "move", operation: "add" },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("unknown playset proposal kind");
    expect(hasButton(view, "Apply")).toBe(false);
    expect(hasButton(view, "Dismiss")).toBe(true);
  });

  function fieldByLabel(view: HTMLElement, label: string): HTMLElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((l) => l.textContent === label);
    if (!match) return null;
    const id = match.htmlFor;
    return id
      ? view.querySelector(`[id='${id}']`)
      : (match.parentElement?.querySelector("input, textarea") ?? null);
  }

  function setFieldValue(field: HTMLElement | null, value: string) {
    if (!field) throw new Error("field not found");
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function clickButton(view: HTMLElement, label: string) {
    const button = [...view.querySelectorAll("button")].find(
      (entry) => entry.getAttribute("aria-label") === label
    );
    if (!button) throw new Error(`button ${label} not found`);
    act(() => {
      button.click();
    });
  }

  it("offers Edit on a pending NPC proposal and hands the saved edit to the host (#381)", async () => {
    const onEdit = vi.fn(async () => undefined);
    const view = renderCard({
      proposal: {
        kind: "npc",
        name: "Miri Tidewalker",
        voice: "Low and quick",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit,
    });

    expect(hasButton(view, "Edit")).toBe(true);
    clickButton(view, "Edit proposal");
    setFieldValue(fieldByLabel(view, "Name"), "Miri of the Tide Gate");
    clickButton(view, "Save edited proposal");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onEdit).toHaveBeenCalledWith({
      kind: "npc",
      name: "Miri of the Tide Gate",
      voice: "Low and quick",
    });
  });

  it("offers Edit on pending random table, plot step and introduction proposals, and no Edit on an applied NPC proposal (#489)", () => {
    const table = renderCard({
      proposal: {
        kind: "random-table",
        name: "Harbour weather",
        dieSize: 6,
        rows: [{ low: 1, high: 6, result: "Calm" }],
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit: vi.fn(),
    });
    expect(hasButton(table, "Edit")).toBe(true);

    const plotStep = renderCard({
      proposal: {
        kind: "plot-step",
        title: "Open the tide gate",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit: vi.fn(),
    });
    expect(hasButton(plotStep, "Edit")).toBe(true);

    const introduction = renderCard({
      proposal: {
        kind: "introduction",
        introduction: "The harbour towns pay the salt tithe at dawn.",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit: vi.fn(),
    });
    expect(hasButton(introduction, "Edit")).toBe(true);

    const applied = renderCard({
      proposal: { kind: "npc", name: "Applied ferryman" },
      state: { status: "applied" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit: vi.fn(),
    });
    expect(hasButton(applied, "Edit")).toBe(false);
  });

  it("hands a saved plot step edit to the host from its card (#489)", async () => {
    const onEdit = vi.fn(async () => undefined);
    const view = renderCard({
      proposal: {
        kind: "plot-step",
        title: "Open the tide gate",
        summary: "Miri works the winch at low tide.",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit,
    });

    clickButton(view, "Edit proposal");
    setFieldValue(fieldByLabel(view, "Title"), "Row the ferry in");
    clickButton(view, "Save edited proposal");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onEdit).toHaveBeenCalledWith({
      kind: "plot-step",
      title: "Row the ferry in",
      summary: "Miri works the winch at low tide.",
    });
  });

  it("hands a saved location edit to the host from its card (#683)", async () => {
    const onEdit = vi.fn(async () => undefined);
    const view = renderCard({
      proposal: {
        kind: "location",
        name: "The Drowned Bell",
        gmDetails: { descriptor: "A bell beneath the harbour" },
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit,
    });

    clickButton(view, "Edit proposal");
    setFieldValue(fieldByLabel(view, "Name"), "The Sunken Bell");
    clickButton(view, "Save edited proposal");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onEdit).toHaveBeenCalledWith({
      kind: "location",
      name: "The Sunken Bell",
      gmDetails: { descriptor: "A bell beneath the harbour" },
    });
  });

  it("hands a saved lore edit to the host from its card (#683)", async () => {
    const onEdit = vi.fn(async () => undefined);
    const view = renderCard({
      proposal: {
        kind: "lore",
        name: "The Salt Tithe",
        notes: { public: "Every harbour pays in salt." },
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit,
    });

    clickButton(view, "Edit proposal");
    setFieldValue(fieldByLabel(view, "Name"), "The Salt Debt");
    clickButton(view, "Save edited proposal");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onEdit).toHaveBeenCalledWith({
      kind: "lore",
      name: "The Salt Debt",
      notes: { public: "Every harbour pays in salt." },
    });
  });

  it("hands a saved random table edit to the host from its card (#683)", async () => {
    const onEdit = vi.fn(async () => undefined);
    const view = renderCard({
      proposal: {
        kind: "random-table",
        name: "Harbour weather",
        dieSize: 6,
        rows: [{ low: 1, high: 6, result: "Calm" }],
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit,
    });

    clickButton(view, "Edit proposal");
    setFieldValue(fieldByLabel(view, "Name"), "Harbour omens");
    clickButton(view, "Save edited proposal");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onEdit).toHaveBeenCalledWith({
      kind: "random-table",
      name: "Harbour omens",
      dieSize: 6,
      rows: [{ low: 1, high: 6, result: "Calm" }],
    });
  });

  it("hands a saved introduction edit to the host from its card (#683)", async () => {
    const onEdit = vi.fn(async () => undefined);
    const view = renderCard({
      proposal: {
        kind: "introduction",
        introduction: "The harbour towns pay the salt tithe at dawn.",
      },
      state: { status: "pending" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
      onEdit,
    });

    clickButton(view, "Edit proposal");
    setFieldValue(
      fieldByLabel(view, "Introduction"),
      "The tide towns settle their debts at dusk."
    );
    clickButton(view, "Save edited proposal");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onEdit).toHaveBeenCalledWith({
      kind: "introduction",
      introduction: "The tide towns settle their debts at dusk.",
    });
  });

  it("shows a pending proposal's refusal on the card while it stays pending", () => {
    const view = renderCard({
      proposal: { kind: "lore", name: "Refused lore" },
      state: { status: "pending", problem: "the database refused this" },
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });

    expect(view.textContent).toContain("Refused lore");
    expect(view.textContent).toContain("the database refused this");
    expect(hasButton(view, "Apply")).toBe(true);
  });
});
