/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { BuilderMessageWithId } from "api-calls/builder/_builder.type";

// Seam under test: the playset proposal actions (#379, #383, #673)
// against the apply and image-copy data calls. A location naming an
// uploaded map image copies the image first; when applying then
// fails, the copy is removed only when the failure is a refusal the
// apply returned (nothing was written) — never when the outcome is
// unknown, since the location may already point at the copy. What
// this misses: the copy and apply calls themselves (their live
// tests) and the card rendering them.

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const applyPlaysetProposal = vi.hoisted(() => vi.fn());
const copyBuilderImageToPlaysetImage = vi.hoisted(() =>
  vi.fn(async () => undefined)
);
const removePlaysetImageFile = vi.hoisted(() =>
  vi.fn(async () => undefined)
);

vi.mock(
  "api-calls/builder/applyPlaysetProposal",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("api-calls/builder/applyPlaysetProposal")
      >();
    return { ...actual, applyPlaysetProposal };
  }
);
vi.mock("api-calls/playsets/playsetImages", () => ({
  copyBuilderImageToPlaysetImage,
  removePlaysetImageFile,
}));
vi.mock("api-calls/builder/saveBuilderProposalEdit", () => ({
  saveBuilderProposalEdit: vi.fn(async () => undefined),
}));
vi.mock("api-calls/builder/saveBuilderProposalState", () => ({
  saveBuilderProposalState: vi.fn(async () => undefined),
}));
vi.mock("api-calls/rulesets/applyRulesetChange", () => ({
  applyRulesetChange: vi.fn(),
}));
vi.mock("data/mountedRulesets", () => ({
  dataswornPackageProblem: () => undefined,
}));

import { usePlaysetProposalActions } from "../usePlaysetProposalActions";

type ProposalActions = ReturnType<typeof usePlaysetProposalActions>;

let captured: ProposalActions | undefined;

function Harness() {
  captured = usePlaysetProposalActions({
    showProposalState: () => undefined,
    showEditedProposal: () => undefined,
    uid: "user-1",
    playsetId: "playset-1",
  });
  return null;
}

function locationMessage(): BuilderMessageWithId {
  return {
    id: "message-1",
    conversationId: "conv-1",
    role: "assistant",
    content: "Here is a location.",
    stoppedPartway: false,
    proposal: {
      change: {
        kind: "location",
        name: "The Drowned Bell",
        mapBackgroundImageFilename: "harbour-map.png",
      },
    },
    proposalState: "pending",
    editedProposal: null,
    createdAt: "2026-12-15T12:00:00.000Z",
  };
}

describe("usePlaysetProposalActions map image cleanup (#673)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    captured = undefined;
    vi.clearAllMocks();
  });

  function renderActions() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<Harness />);
    });
    if (!captured) {
      throw new Error("the actions were not captured");
    }
    return captured;
  }

  async function applyLocation() {
    const actions = renderActions();
    await act(async () => {
      await actions.applyProposal(locationMessage());
    });
    return captured as ProposalActions;
  }

  it("leaves the copied map image when the apply outcome is unknown", async () => {
    copyBuilderImageToPlaysetImage.mockResolvedValue(undefined);
    // The request was sent but its response was lost: the location
    // may already exist pointing at the copied image.
    applyPlaysetProposal.mockRejectedValue(
      new TypeError("Failed to fetch")
    );

    const actions = await applyLocation();

    expect(copyBuilderImageToPlaysetImage).toHaveBeenCalledTimes(1);
    expect(applyPlaysetProposal).toHaveBeenCalledTimes(1);
    expect(removePlaysetImageFile).not.toHaveBeenCalled();
    // A network failure is not a database refusal: the card shows the
    // builder's fixed failure wording with its reference (#592).
    expect(actions.proposalProblems["message-1"]).toMatch(
      /^The builder request failed\. \(ref: .+\)$/
    );
  });

  it("removes the copied map image when the apply returns a refusal", async () => {
    copyBuilderImageToPlaysetImage.mockResolvedValue(undefined);
    // A refusal the database returned: it wrote nothing, so the
    // copy under the location's would-be id is safe to remove. A
    // Postgrest refusal carries the database error's code.
    applyPlaysetProposal.mockRejectedValue({
      code: "42501",
      message: "only the playset's creator can apply a proposal",
      details: "",
      hint: "",
    });

    const actions = await applyLocation();

    expect(copyBuilderImageToPlaysetImage).toHaveBeenCalledTimes(1);
    expect(applyPlaysetProposal).toHaveBeenCalledTimes(1);
    const appliedItem = applyPlaysetProposal.mock.calls[0]?.[0]?.item as {
      id?: string;
    };
    expect(appliedItem?.id).toBeTruthy();
    // The removed copy is the one the copy call made, under the id
    // the apply wrote the location with.
    const copyCalls = copyBuilderImageToPlaysetImage.mock
      .calls as unknown as Array<[{ itemId?: string }]>;
    const copiedItem = copyCalls[0]?.[0];
    expect(copiedItem?.itemId).toBe(appliedItem?.id);
    expect(removePlaysetImageFile).toHaveBeenCalledTimes(1);
    expect(removePlaysetImageFile).toHaveBeenCalledWith(
      "playset-1",
      copiedItem?.itemId,
      "harbour-map.png"
    );
    expect(actions.proposalProblems["message-1"]).toBe(
      "only the playset's creator can apply a proposal"
    );
  });
});
