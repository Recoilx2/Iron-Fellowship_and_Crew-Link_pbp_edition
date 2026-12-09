/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@mui/material";
import { getTheme } from "providers/ThemeProvider/themes";
import {
  Themes,
  ThemeType,
} from "providers/ThemeProvider/themes/theme.types";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("hooks/useIsMobile", () => ({ useIsMobile: () => false }));
vi.mock("components/features/ProgressTrack", () => ({
  ProgressTrack: (props: { label?: string }) => (
    <div data-testid="progress-track">{props.label}</div>
  ),
}));

const store = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("stores/store", () => ({
  useStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector(store.state),
}));

import { SpecialTracks } from "../SpecialTracks";

function state(
  rulesetId: string,
  specialTracks: Record<string, { label: string; shared: boolean }>,
) {
  return {
    rules: {
      baseRuleset: { _id: rulesetId, title: rulesetId },
      specialTracks,
      progressTracks: [],
      expansionIds: [],
      moveMaps: { moveMap: {} },
    },
    appState: { announce: vi.fn(), openDialog: vi.fn() },
    characters: {
      currentCharacter: {
        currentCharacter: undefined,
        updateCurrentCharacter: vi.fn(),
      },
    },
    campaigns: {
      currentCampaign: {
        currentCampaign: undefined,
        updateCampaign: vi.fn(),
      },
    },
  } as unknown as Record<string, unknown>;
}

function renderSection() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={getTheme(Themes.Sunset, ThemeType.Dark)}>
        <SpecialTracks />
      </ThemeProvider>,
    );
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("SpecialTracks", () => {
  it("renders only a generic ruleset's own special tracks, under the generic heading", () => {
    store.state = state("frontier", {
      oathbound: { label: "Oathbound", shared: false },
    });

    const { container } = renderSection();

    expect(container.textContent).toContain("Oathbound");
    expect(container.textContent).toContain("Special Tracks");
    expect(container.textContent).not.toContain("Bonds");
    expect(container.textContent).not.toContain("Quests");
    expect(container.textContent).not.toContain("Discoveries");
    expect(container.textContent).not.toContain("Experience");
    expect(container.textContent).not.toContain("Legacy Tracks");
  });

  it("keeps the shipped classic experience and legacy headings", () => {
    store.state = state("classic", {
      bonds: { label: "Bonds", shared: false },
    });

    const { container } = renderSection();

    expect(container.textContent).toContain("Experience");
    expect(container.textContent).toContain("Legacy Tracks");
    expect(container.textContent).toContain("Bonds");
  });
});
