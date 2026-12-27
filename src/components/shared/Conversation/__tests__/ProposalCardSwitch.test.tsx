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
    const view = render(proposal({ kind: "dragon" }));
    expect(view.querySelector("section")).toBeNull();
  });

  // Location, lore and note proposals (#408): text items with their own
  // cards through the same switch.
  function itemProposal(
    kind: string,
    payload: Record<string, unknown>,
    overrides: Partial<AssistantProposalDocument> = {}
  ): AssistantProposalDocument {
    return {
      id: "proposal-3",
      messageId: "reply-1",
      kind,
      proposal: { kind, ...payload },
      state: "pending",
      problem: null,
      appliedAutomatically: false,
      createdAt: "2026-12-27T00:00:00Z",
      ...overrides,
    };
  }

  it("renders a location proposal's name, description and GM details with Apply and Dismiss", () => {
    const onApply = vi.fn();
    const onDismiss = vi.fn();
    const view = render(
      itemProposal("location", {
        name: "The Sunken Kee",
        description: "A drowned keep in the mere.",
        gmDetails: "The keeper still walks the walls at night.",
      }),
      { onApply, onDismiss }
    );
    expect(view.textContent).toContain("The Sunken Kee");
    expect(view.textContent).toContain("A drowned keep in the mere.");
    expect(view.textContent).toContain("The keeper still walks the walls at night.");
    expect(view.textContent).toMatch(/location/i);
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

  it("shows an applied location proposal's chip and no buttons", () => {
    const view = render(
      itemProposal(
        "location",
        { name: "The Sunken Kee", description: "A drowned keep." },
        { state: "applied" }
      ),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("Applied");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeUndefined();
  });

  it("shows an invalid location proposal's problem and no Apply", () => {
    const view = render(
      itemProposal(
        "location",
        { description: "A drowned keep." },
        { state: "invalid", problem: "a location proposal must have a name" }
      ),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("a location proposal must have a name");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
  });

  it("renders a lore proposal's name and text with Apply and Dismiss", () => {
    const view = render(
      itemProposal("lore", {
        name: "The Drowning of the Kee",
        text: "The keep sank in a single night, they say.",
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("The Drowning of the Kee");
    expect(view.textContent).toContain("The keep sank in a single night, they say.");
    expect(view.textContent).toMatch(/lore/i);
    expect(buttonByLabel(view, "Apply proposal")).toBeDefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeDefined();
  });

  it("shows a dismissed lore proposal's chip and no buttons", () => {
    const view = render(
      itemProposal(
        "lore",
        { name: "The Drowning of the Kee" },
        { state: "dismissed" }
      ),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("Dismissed");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
  });

  it("renders a note proposal's title and body, GM-only by default", () => {
    const view = render(
      itemProposal("note", {
        name: "Session secrets",
        body: "The harbourmaster knows more than he says.",
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("Session secrets");
    expect(view.textContent).toContain("The harbourmaster knows more than he says.");
    expect(view.textContent).toMatch(/note/i);
    expect(view.textContent).toMatch(/GM-only/i);
    expect(buttonByLabel(view, "Apply proposal")).toBeDefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeDefined();
  });

  it("names a note proposal shared with players", () => {
    const view = render(
      itemProposal("note", {
        name: "Party rumours",
        body: "Everyone saw the lights.",
        shared: true,
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toMatch(/shared with players/i);
  });

  it("shows an invalid note proposal's problem and no Apply", () => {
    const view = render(
      itemProposal(
        "note",
        { body: "Secrets." },
        { state: "invalid", problem: "a note proposal must have a name" }
      ),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("a note proposal must have a name");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
  });

  // NPC edit proposals (#418): the card previews each changed field
  // beside its current value, so the GM sees old and new before Apply.
  function editProposal(
    overrides: Partial<AssistantProposalDocument> = {}
  ): AssistantProposalDocument {
    return {
      id: "proposal-2",
      messageId: "reply-1",
      kind: "npc-edit",
      proposal: {
        kind: "npc-edit",
        name: "Mira Vale",
        npcId: "npc-1",
        changes: {
          voice: "Gruff and quick.",
          notes: "She now fears the harbourmaster.",
        },
        current: {
          voice: "Speaks softly, ends every sentence with a question.",
          notes: "She ferries travellers across the firth.",
        },
      },
      state: "pending",
      problem: null,
      appliedAutomatically: false,
      createdAt: "2026-12-27T00:00:00Z",
      ...overrides,
    };
  }

  it("lists an NPC edit's changed fields with their old and new values", () => {
    const view = render(editProposal(), { onApply: vi.fn(), onDismiss: vi.fn() });
    // The NPC's name and the edit's own heading.
    expect(view.textContent).toContain("Mira Vale");
    expect(view.textContent).toMatch(/edit/i);
    // Each changed field, old beside new.
    expect(view.textContent).toContain("Voice");
    expect(view.textContent).toContain("Speaks softly, ends every sentence with a question.");
    expect(view.textContent).toContain("Gruff and quick.");
    expect(view.textContent).toContain("Notes");
    expect(view.textContent).toContain("She ferries travellers across the firth.");
    expect(view.textContent).toContain("She now fears the harbourmaster.");
    // A field that did not change is not listed.
    expect(view.textContent).not.toContain("Pronouns");
    expect(buttonByLabel(view, "Apply proposal")).toBeDefined();
  });

  it("shows an applied NPC edit's chip and no buttons", () => {
    const view = render(editProposal({ state: "applied" }), {
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(view.textContent).toContain("Applied");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeUndefined();
  });

  it("shows an invalid NPC edit's problem and no Apply", () => {
    const view = render(
      editProposal({
        state: "invalid",
        problem: 'an NPC named "Mira Dunmore" was not found in this campaign\'s world',
        proposal: {
          kind: "npc-edit",
          name: "Mira Dunmore",
          changes: { voice: "Gruff." },
        },
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("Mira Dunmore");
    expect(view.textContent).toContain("was not found in this campaign's world");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
  });

  // Location, lore and note edit proposals (#419): the same
  // changed-fields preview as an NPC edit, on the text-item cards.
  it("lists a location edit's changed fields with their old and new values", () => {
    const view = render(
      itemProposal("location-edit", {
        name: "The Sunken Kee",
        locationId: "location-1",
        changes: {
          description: "A keep drowned in the mere.",
          gmDetails: "The keeper walks the walls at dawn.",
        },
        current: {
          description: "A drowned keep in the mere.",
          gmDetails: "The keeper still walks the walls at night.",
        },
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("The Sunken Kee");
    expect(view.textContent).toMatch(/edit/i);
    expect(view.textContent).toContain("Description");
    expect(view.textContent).toContain("A drowned keep in the mere.");
    expect(view.textContent).toContain("A keep drowned in the mere.");
    expect(view.textContent).toContain("GM details");
    expect(view.textContent).toContain("The keeper still walks the walls at night.");
    expect(view.textContent).toContain("The keeper walks the walls at dawn.");
    expect(buttonByLabel(view, "Apply proposal")).toBeDefined();
  });

  it("lists a lore edit's changed fields with their old and new values", () => {
    const view = render(
      itemProposal("lore-edit", {
        name: "The Drowning",
        loreId: "lore-1",
        changes: { text: "The keep sank in a single night, and rose again." },
        current: { text: "The keep sank in a single night." },
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("The Drowning");
    expect(view.textContent).toMatch(/edit/i);
    expect(view.textContent).toContain("The keep sank in a single night.");
    expect(view.textContent).toContain("The keep sank in a single night, and rose again.");
    expect(buttonByLabel(view, "Apply proposal")).toBeDefined();
  });

  it("lists a note edit's changed fields with their old and new values", () => {
    const view = render(
      itemProposal("note-edit", {
        name: "Session secrets",
        noteId: "note-1",
        changes: {
          body: "The harbourmaster knows far more than he says.",
          shared: true,
        },
        current: {
          body: "The harbourmaster knows more than he says.",
          shared: false,
        },
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("Session secrets");
    expect(view.textContent).toMatch(/edit/i);
    expect(view.textContent).toContain("The harbourmaster knows more than he says.");
    expect(view.textContent).toContain("The harbourmaster knows far more than he says.");
    // The shared flag reads as GM-only beside shared with players.
    expect(view.textContent).toMatch(/GM-only/i);
    expect(view.textContent).toMatch(/shared with players/i);
    expect(buttonByLabel(view, "Apply proposal")).toBeDefined();
  });

  it("shows an applied note edit's chip and no buttons", () => {
    const view = render(
      itemProposal(
        "note-edit",
        {
          name: "Session secrets",
          noteId: "note-1",
          changes: { body: "A new body." },
          current: { body: "An old body." },
        },
        { state: "applied" }
      ),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("Applied");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeUndefined();
  });

  it("shows an invalid location edit's problem and no Apply", () => {
    const view = render(
      itemProposal(
        "location-edit",
        {
          name: "The Drowned Keep",
          changes: { description: "A keep." },
        },
        {
          state: "invalid",
          problem: 'a location named "The Drowned Keep" was not found in this campaign\'s world',
        }
      ),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("The Drowned Keep");
    expect(view.textContent).toContain("was not found in this campaign's world");
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
  });

  // Post drafts (#409): the draft card names the channel and carries
  // the text, with Send to composer and Dismiss while pending.
  function draftProposal(
    overrides: Partial<AssistantProposalDocument> = {}
  ): AssistantProposalDocument {
    return {
      id: "proposal-4",
      messageId: "reply-1",
      kind: "post-draft",
      proposal: {
        kind: "post-draft",
        channel: "Out of character",
        text: "What do you make of the keeper's offer?",
        channelId: "channel-1",
      },
      state: "pending",
      problem: null,
      appliedAutomatically: false,
      createdAt: "2026-12-27T00:00:00Z",
      ...overrides,
    };
  }

  it("renders a post draft's channel and text with Send to composer and Dismiss", () => {
    const onApply = vi.fn();
    const onDismiss = vi.fn();
    const view = render(draftProposal(), { onApply, onDismiss });
    expect(view.textContent).toContain("Out of character");
    expect(view.textContent).toContain("What do you make of the keeper's offer?");
    expect(view.textContent).toMatch(/post draft/i);
    const send = buttonByLabel(view, "Send draft to composer");
    const dismiss = buttonByLabel(view, "Dismiss proposal");
    expect(send).toBeDefined();
    expect(dismiss).toBeDefined();
    // The draft card never offers an Apply: the assistant applies
    // nothing, it only drafts.
    expect(buttonByLabel(view, "Apply proposal")).toBeUndefined();
    act(() => {
      send?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      dismiss?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("shows a sent post draft's chip and no buttons", () => {
    const view = render(draftProposal({ state: "sent" }), {
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(view.textContent).toContain("Sent");
    expect(buttonByLabel(view, "Send draft to composer")).toBeUndefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeUndefined();
  });

  it("shows a dismissed post draft's chip and no buttons", () => {
    const view = render(draftProposal({ state: "dismissed" }), {
      onApply: vi.fn(),
      onDismiss: vi.fn(),
    });
    expect(view.textContent).toContain("Dismissed");
    expect(buttonByLabel(view, "Send draft to composer")).toBeUndefined();
    expect(buttonByLabel(view, "Dismiss proposal")).toBeUndefined();
  });

  it("shows an invalid post draft's problem and no Send to composer", () => {
    const view = render(
      draftProposal({
        state: "invalid",
        problem: 'a channel named "Harbour masters" was not found in this campaign',
        proposal: {
          kind: "post-draft",
          channel: "Harbour masters",
          text: "What do you make of the keeper's offer?",
        },
      }),
      { onApply: vi.fn(), onDismiss: vi.fn() }
    );
    expect(view.textContent).toContain("Harbour masters");
    expect(view.textContent).toContain("was not found in this campaign");
    expect(buttonByLabel(view, "Send draft to composer")).toBeUndefined();
  });
});
