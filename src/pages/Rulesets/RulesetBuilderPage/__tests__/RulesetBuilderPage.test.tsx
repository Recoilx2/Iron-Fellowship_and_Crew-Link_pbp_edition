/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const getRulesetRow = vi.hoisted(() => vi.fn());
const listRulesetChanges = vi.hoisted(() => vi.fn());
const listBuilderDocuments = vi.hoisted(() => vi.fn());
const listBuilderConversations = vi.hoisted(() => vi.fn());
const fetchBuilderModels = vi.hoisted(() => vi.fn());
const fetchBuilderSettings = vi.hoisted(() => vi.fn());
const getRulesetUsage = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", () => ({
  useParams: () => ({ rulesetId: "copy-1" }),
  Link: (props: {
    to?: string;
    className?: string;
    children?: React.ReactNode;
  }) => (
    <a href={props.to ?? ""} className={props.className}>
      {props.children}
    </a>
  ),
}));
vi.mock("api-calls/rulesets/getRulesetRow", () => ({
  getRulesetRow,
}));
// The ruleset view reads the recorded-change history on open; this
// suite proves the page's creator gate, so the read is an empty
// boundary stub.
vi.mock("api-calls/rulesets/listRulesetChanges", () => ({
  listRulesetChanges,
}));
// The summary's usage notice reads where the ruleset is used on
// open; this suite proves the page's creator gate, so the read is
// an empty boundary stub (the notice's own suite covers it).
vi.mock("api-calls/rulesets/getRulesetUsage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/rulesets/getRulesetUsage")>();
  return {
    ...actual,
    getRulesetUsage,
  };
});
// The documents area lists storage on open; this suite proves the page's
// creator gate, so the listing is an empty boundary stub.
vi.mock("api-calls/rulesets/builderDocuments", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("api-calls/rulesets/builderDocuments")
    >();
  return {
    ...actual,
    listBuilderDocuments,
    uploadBuilderDocument: vi.fn(),
    removeBuilderDocument: vi.fn(),
  };
});
// The conversation area lists the creator's conversations on open;
// this suite proves the page's creator gate, so the listing is an
// empty boundary stub.
vi.mock("api-calls/builder/listBuilderConversations", () => ({
  listBuilderConversations,
}));
// The conversation area also loads the server's model list and the
// creator's saved pick on open; this suite proves the page's creator
// gate, so both are empty boundary stubs too.
vi.mock("api-calls/builder/builderClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/builder/builderClient")>();
  return {
    ...actual,
    fetchBuilderModels,
  };
});
vi.mock("api-calls/builder/builderSettings", () => ({
  fetchBuilderSettings,
  saveBuilderSettings: vi.fn(),
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: {
    label?: React.ReactNode;
    subLabel?: React.ReactNode;
  }) => (
    <div>
      {props.label}
      {props.subLabel}
    </div>
  ),
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: {
    children?: React.ReactNode;
    setup?: boolean;
  }) => <div data-setup={String(!!props.setup)}>{props.children}</div>,
}));

type TestState = {
  auth: { uid: string };
};

const state: TestState = {
  auth: { uid: "me" },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { RulesetBuilderPage } from "../RulesetBuilderPage";

const theme = createTheme();

function ownCopyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "copy-1",
    name: "Copy of Starforged",
    creator: "me",
    source: "user",
    content: { _id: "starforged", type: "ruleset" },
    settings: {},
    copied_from: "starforged",
    updated_at: "2026-12-15T12:00:00.000Z",
    ...overrides,
  };
}

describe("RulesetBuilderPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.auth.uid = "me";
    vi.clearAllMocks();
  });

  async function renderPage() {
    listRulesetChanges.mockResolvedValue([]);
    listBuilderDocuments.mockResolvedValue([]);
    listBuilderConversations.mockResolvedValue([]);
    fetchBuilderModels.mockResolvedValue({ endpointHost: null, models: [] });
    fetchBuilderSettings.mockResolvedValue(null);
    getRulesetUsage.mockResolvedValue({
      campaigns: { named: [], others: 0 },
      characters: { named: [], others: 0 },
      asset: null,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <RulesetBuilderPage />
        </ThemeProvider>
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  it("shows the conversation, documents and ruleset view areas to the creator", async () => {
    getRulesetRow.mockResolvedValue(ownCopyRow());

    const view = await renderPage();

    expect(getRulesetRow).toHaveBeenCalledWith({ rulesetId: "copy-1" });
    expect(view.textContent).toContain("Builder");
    expect(view.textContent).toContain("Ruleset: Copy of Starforged");
    expect(view.textContent).not.toContain("Ruleset builder");
    const backLink = view.querySelector('a[href="/rulesets/copy-1"]');
    expect(backLink?.textContent).toContain("Back to the ruleset");
    expect(view.querySelector('[data-setup="true"]')).not.toBeNull();
    expect(view.textContent).toContain("Copy of Starforged");
    expect(view.textContent).toContain("Conversation");
    expect(view.textContent).toContain("Documents");
    expect(view.textContent).toContain("Ruleset view");
    expect(view.textContent).toContain("Moves (0)");
    expect(getRulesetUsage).toHaveBeenCalledWith({ rulesetId: "copy-1" });
    expect(view.textContent).not.toContain(
      "Only this ruleset's creator can open its builder."
    );
  });

  it("refuses another signed-in user with the plain creator message", async () => {
    state.auth.uid = "someone-else";
    getRulesetRow.mockResolvedValue(ownCopyRow());

    const view = await renderPage();

    expect(view.textContent).toContain(
      "Only this ruleset's creator can open its builder."
    );
    expect(view.textContent).not.toContain("Conversation");
    expect(view.textContent).not.toContain("Documents");
    expect(view.textContent).not.toContain("Ruleset view");
  });

  it("shows the error state when the row read fails, with no areas", async () => {
    getRulesetRow.mockRejectedValue(new Error("rulesets request failed: boom"));

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading this ruleset.");
    expect(view.textContent).not.toContain("Conversation");
    expect(view.textContent).not.toContain(
      "Only this ruleset's creator can open its builder."
    );
  });

  it("treats a row without updated_at as an incomplete read, with no areas", async () => {
    // The builder page applies proposals against the row's
    // updated_at (#321); a row read that lacks it (a listing row, say)
    // must not be handed to the apply function as an empty timestamp.
    getRulesetRow.mockResolvedValue(ownCopyRow({ updated_at: undefined }));

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading this ruleset.");
    expect(view.textContent).not.toContain("Conversation");
    expect(view.textContent).not.toContain(
      "Only this ruleset's creator can open its builder."
    );
  });

  it("refuses anyone when the ruleset has no row to create them", async () => {
    getRulesetRow.mockResolvedValue(undefined);

    const view = await renderPage();

    expect(view.textContent).toContain(
      "Only this ruleset's creator can open its builder."
    );
  });
});
