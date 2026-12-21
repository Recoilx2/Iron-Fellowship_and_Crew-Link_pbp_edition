/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { useIsOnCampaignPage } from "./useIsOnCampaignPage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ onValue }: { onValue: (value: boolean) => void }) {
  onValue(useIsOnCampaignPage());
  return null;
}

describe("useIsOnCampaignPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function renderAt(pathname: string): boolean {
    let value: boolean | undefined;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <MemoryRouter initialEntries={[pathname]}>
          <Probe
            onValue={(next) => {
              value = next;
            }}
          />
        </MemoryRouter>
      );
    });
    return value ?? false;
  }

  it("matches the campaign page route", () => {
    expect(renderAt("/campaigns/campaign-1")).toBe(true);
  });

  it("does not match a world opened on its own page", () => {
    expect(renderAt("/worlds/world-1")).toBe(false);
  });

  it("does not match a character sheet opened from a campaign", () => {
    expect(renderAt("/characters/character-1")).toBe(false);
  });

  it("does not match the campaign list", () => {
    expect(renderAt("/campaigns")).toBe(false);
  });
});
