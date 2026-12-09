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

const store = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("stores/store", () => ({
  useStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector(store.state),
}));

import { DebilitiesOrImpacts } from "../DebilitiesOrImpacts";

function state(rulesetId: string) {
  return {
    rules: {
      baseRuleset: { _id: rulesetId, title: rulesetId },
      impacts: {},
    },
    characters: {
      currentCharacter: {
        currentCharacter: undefined,
        updateCurrentCharacter: vi.fn(),
      },
    },
  } as unknown as Record<string, unknown>;
}

function renderSection(rulesetId: string) {
  store.state = state(rulesetId);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={getTheme(Themes.Sunset, ThemeType.Dark)}>
        <DebilitiesOrImpacts />
      </ThemeProvider>,
    );
  });
  const text = container.textContent;
  act(() => root.unmount());
  container.remove();
  return text;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("DebilitiesOrImpacts", () => {
  it("heads the section with the classic profile's impacts label", () => {
    expect(renderSection("classic")).toContain("Debilities");
  });

  it("heads the section with the starforged profile's impacts label", () => {
    const text = renderSection("starforged");
    expect(text).toContain("Impacts");
    expect(text).not.toContain("Debilities");
  });
});
