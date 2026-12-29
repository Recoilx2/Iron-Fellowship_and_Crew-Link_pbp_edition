/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const copyPlaysetStartImages = vi.hoisted(() => vi.fn());

vi.mock("api-calls/playsets/copyPlaysetStartImages", () => ({
  copyPlaysetStartImages,
}));

import { PlaysetImageCopyRetry } from "../PlaysetImageCopyRetry";
import { usePlaysetImageCopyRetry } from "../usePlaysetImageCopyRetry";

const theme = createTheme();

const portraitCopy = {
  sourcePath: "playset-1/npc-1/portrait.png",
  targetPath: "world-from-playset/npc-copy-1/portrait.png",
};
const mapCopy = {
  sourcePath: "playset-1/location-1/map.png",
  targetPath: "world-from-playset/location-copy-1/map.png",
};

describe("PlaysetImageCopyRetry", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function Harness(props: { onCompleted: (campaignId: string) => void }) {
    const { pendingCopy, copying, copyImages, retryCopy } =
      usePlaysetImageCopyRetry(props.onCompleted);
    return (
      <ThemeProvider theme={theme}>
        <button
          type={"button"}
          onClick={() =>
            copyImages({
              campaignId: "campaign-from-playset",
              playsetStartId: "start-1",
              failedCopies: [portraitCopy, mapCopy],
            })
          }
        >
          {"Start copy"}
        </button>
        {pendingCopy && (
          <PlaysetImageCopyRetry
            pendingCopy={pendingCopy}
            copying={copying}
            onRetry={retryCopy}
          />
        )}
      </ThemeProvider>
    );
  }

  async function renderHarness(onCompleted: (campaignId: string) => void) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<Harness onCompleted={onCompleted} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  async function clickButton(text: string) {
    const button = [...document.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === text
    ) as HTMLButtonElement | undefined;
    expect(button, `button ${text}`).toBeDefined();
    await act(async () => {
      button!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("names the missing pictures and Retry copies only those", async () => {
    const onCompleted = vi.fn();
    copyPlaysetStartImages
      .mockResolvedValueOnce({
        failedCopies: [portraitCopy],
        completed: false,
      })
      .mockResolvedValue({ failedCopies: [], completed: true });

    const view = await renderHarness(onCompleted);
    await clickButton("Start copy");

    // Only the portrait is now missing: named, and the map is not.
    expect(view.textContent).toContain("portrait.png");
    expect(view.textContent).not.toContain("map.png");
    expect(onCompleted).not.toHaveBeenCalled();

    await clickButton("Retry");

    expect(copyPlaysetStartImages).toHaveBeenLastCalledWith({
      playsetStartId: "start-1",
      imageCopies: [portraitCopy],
    });
    expect(onCompleted).toHaveBeenCalledWith("campaign-from-playset");
    expect(view.textContent).not.toContain("portrait.png");
  });

  it("names the recording failure when the copies landed but completion did not record", async () => {
    const onCompleted = vi.fn();
    copyPlaysetStartImages
      .mockResolvedValueOnce({ failedCopies: [], completed: false })
      .mockResolvedValue({ failedCopies: [], completed: true });

    const view = await renderHarness(onCompleted);
    await clickButton("Start copy");

    expect(view.textContent).toContain("recording that didn't finish");
    expect(onCompleted).not.toHaveBeenCalled();

    await clickButton("Retry");

    expect(copyPlaysetStartImages).toHaveBeenLastCalledWith({
      playsetStartId: "start-1",
      imageCopies: [],
    });
    expect(onCompleted).toHaveBeenCalledWith("campaign-from-playset");
  });
});
