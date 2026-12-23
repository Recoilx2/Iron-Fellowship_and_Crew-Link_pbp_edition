/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { usePlaysetProposalActions } from "../usePlaysetProposalActions";
import type { BuilderMessageWithId } from "api-calls/builder/_builder.type";

// Seam under test: applying a location proposal that names an uploaded
// map image (#383, #673) against the apply and image-copy calls. A
// refusal the apply function returns (the database answered and wrote
// nothing) removes the copied image; a failure whose outcome is
// unknown (the response was lost after the request was sent) leaves
// the copy in place, because the location may already point at it.
// What this misses: the apply function's own live database behaviour.

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const applyPlaysetProposal = vi.hoisted(() => vi.fn());
const copyBuilderImageToPlaysetImage = vi.hoisted(() => vi.fn());
const removePlaysetImageFile = vi.hoisted(() => vi.fn());

vi.mock("api-calls/builder/applyPlaysetProposal", () => ({
  applyPlaysetProposal,
}));
vi.mock("api-calls/playsets/playsetImages", () => ({
  copyBuilderImageToPlaysetImage,
  removePlaysetImageFile,
}));
vi.mock("api-calls/builder/saveBuilderProposalEdit", () => ({
  saveBuilderProposalEdit: vi.fn(),
}));
vi.mock("api-calls/builder/saveBuilderProposalState", () => ({
  saveBuilderProposalState: vi.fn(),
}));

function locationMessage(): BuilderMessageWithId {
  return {
    id: "message-1",
    conversationId: "conversation-1",
    role: "assistant",
    content: "",
    stoppedPartway: false,
    proposal: {
      kind: "location",
      name: "The Drowned Bell",
      mapBackgroundImageFilename: "harbour-map.png",
    },
    proposalState: "pending",
    editedProposal: null,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

describe("usePlaysetProposalActions map image cleanup (#673)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;
  let applyProposal:
    | ((message: BuilderMessageWithId) => Promise<void>)
    | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    applyProposal = undefined;
    vi.clearAllMocks();
  });

  function renderActions() {
    applyPlaysetProposal.mockResolvedValue({
      itemId: "location-1",
      itemKind: "location",
    });
    copyBuilderImageToPlaysetImage.mockResolvedValue(undefined);
    removePlaysetImageFile.mockResolvedValue(undefined);

    function Harness() {
      const actions = usePlaysetProposalActions({
        showProposalState: () => undefined,
        showEditedProposal: () => undefined,
        uid: "user-1",
        playsetId: "playset-1",
      });
      applyProposal = actions.applyProposal;
      return null;
    }

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<Harness />);
    });
  }

  async function apply() {
    if (!applyProposal) throw new Error("actions were not captured");
    const run = applyProposal;
    await act(async () => {
      await run(locationMessage());
    });
  }

  it("leaves the copied map image in place when the apply outcome is unknown", async () => {
    renderActions();
    // The shape postgrest-js returns when the request itself failed
    // (no server answer, so the write may have committed): an empty
    // code, unlike a refusal's SQLSTATE.
    applyPlaysetProposal.mockRejectedValue({
      message: "TypeError: Failed to fetch",
      details: "TypeError: Failed to fetch",
      hint: "",
      code: "",
    });

    await apply();

    expect(copyBuilderImageToPlaysetImage).toHaveBeenCalledTimes(1);
    expect(removePlaysetImageFile).not.toHaveBeenCalled();
  });

  it("removes the copied map image when the apply function refuses the proposal", async () => {
    renderActions();
    applyPlaysetProposal.mockRejectedValue({
      message: "only the playset creator can apply a proposal",
      details: "",
      hint: "",
      code: "P0001",
    });

    await apply();

    const copyArgs = copyBuilderImageToPlaysetImage.mock.calls[0][0] as {
      playsetId: string;
      itemId: string;
      filename: string;
    };
    expect(removePlaysetImageFile).toHaveBeenCalledTimes(1);
    expect(removePlaysetImageFile).toHaveBeenCalledWith(
      "playset-1",
      copyArgs.itemId,
      "harbour-map.png"
    );
    expect(copyArgs.playsetId).toBe("playset-1");
  });

  it("removes the copied map image when the copy itself fails, before any apply", async () => {
    renderActions();
    copyBuilderImageToPlaysetImage.mockRejectedValue(
      new Error("image upload vanished")
    );

    await apply();

    expect(applyPlaysetProposal).not.toHaveBeenCalled();
    expect(removePlaysetImageFile).toHaveBeenCalledTimes(1);
  });
});
