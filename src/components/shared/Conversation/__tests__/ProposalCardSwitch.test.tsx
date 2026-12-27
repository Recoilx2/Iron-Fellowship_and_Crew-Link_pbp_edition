/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import { ProposalCardSwitch } from "../ProposalCardSwitch";

const theme = createTheme();

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the proposal card switch — one proposal in, the card
// for its kind out, with the state the server saved and the host's
// Apply and Dismiss. What this misses: the server's check and save
// (the gm-assistant server tests) and applying (the live and browser
// tests).
describe("ProposalCardSwitch", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function proposal(
    overrides: Partial<AssistantProposalDocument> = {}
  ): AssistantProposalDocument {
    return {
      id: "proposal-1",
      messageId: "reply-1",
      kind: "npc",
      proposal: { kind: "npc", name: "Mara Fenwick", voice: "Low and unhurried." },
      state: "pending",
      problem: null,
      appliedAutomatically: false,
      createdAt: "2026-12-27T00:00:00Z",
      ...overrides,
    };
  }

  function render(proposalDoc: AssistantProposalDocument, extra: {
    onApply?: () => void;
    onDismiss?: () => void;
    applyProblem?: string | null;
  } = {}) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ProposalCardSwitch
            proposal={proposalDoc}
            onApply={extra.onApply}
            onDismiss={extra.onDismiss}
            applyProblem={extra.applyProblem}
          />
        </ThemeProvider>
      );
    });
    return container;
  }

  function buttonByLabel(view: HTMLDivElement, label: string) {
    return Array.from(view.querySelectorAll("button")).find(
      (entry) => entry.getAttribute("aria-label") === label
    );
  }

  it("renders an NPC proposal's name and voice with Apply and Dismiss", () => {
    const onApply = vi.fn();
    const onDismiss = vi.fn();
    const view = render(proposal(), { onApply, onDismiss });
    expect(view.textContent).toContain("Mara Fenwick");
    expect(view.textContent).toContain("Low and unhurried.");
    const apply = buttonByLabel(view, "Apply proposal");
    const dismiss = buttonByLabel(view, "Dismiss proposal");
    expect(apply).toBeDefined();
    expect(dismiss).toBeDefined();
    act(() => {
      apply?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      dismiss?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("shows an invalid proposal's problem and no Apply", () => {
    const view = render(
      proposal({
        state: "invalid",
        problem: "an NPC proposal must have a voice",
        proposal: { kind: "npc", name: "Mara Fenwick" },
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("an NPC proposal must have a voice");
    // The refused proposal's name still shows, so the GM sees which
    // proposal the check refused.
    expect(view.textContent).toContain("Mara Fenwick");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
  });

  it("shows an applied proposal's chip and no buttons", () => {
    const view = render(proposal({ state: "applied" }), {
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(view.textContent).toContain("Applied");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeUndefined();
  });

  it("names an automatically applied proposal", () => {
    const view = render(
      proposal({ state: "applied", appliedAutomatically: true })
    );
    expect(view.textContent).toContain("Applied automatically");
  });

  it("shows a dismissed proposal's chip and no buttons", () => {
    const view = render(proposal({ state: "dismissed" }), {
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(view.textContent).toContain("Dismissed");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
  });

  it("shows an Apply refusal while the proposal stays pending", () => {
    const view = render(proposal(), {
      onApply: vi.fn(),
      applyProblem: "This campaign has no linked world.",
    });
    expect(view.textContent).toContain("This campaign has no linked world.");
    expect(buttonByLabel(view, "Apply proposal")).toBeDefined();
  });

  it("renders nothing for a kind with no card yet", () => {
    const view = render(proposal({ kind: "location" }));
    expect(view.querySelector("section")).toBeNull();
  });
});
