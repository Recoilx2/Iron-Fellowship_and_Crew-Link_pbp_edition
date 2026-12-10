/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import { RollValues } from "./RollValues";
import {
  registerCurrentRulesetReader,
  type RulesetSettingsSource,
} from "config/rulesetSettings";

const theme = createTheme();

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the expanded roll card's action-die values (`RollValues`).
// The displayed total is capped at the current ruleset's `actionTotalCap`
// setting -- 12 for a cap-12 ruleset, 10 by default -- matching how
// `scoreStatRoll` scored the roll, so the card never disagrees with it.
describe("expanded roll values", () => {
  const cap12: RulesetSettingsSource = {
    settings: { actionTotalCap: 12 },
  };

  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    document.body.innerHTML = "";
    root = undefined;
    container = undefined;
    registerCurrentRulesetReader(() => undefined);
  });

  function render(action: number, modifier: number, rollTotal: number) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <RollValues
            d6Result={{ action, modifier, rollTotal }}
            isExpanded={true}
          />
        </ThemeProvider>,
      );
    });
    return container as HTMLDivElement;
  }

  it("shows a total of 12 under a cap-12 ruleset instead of 10 (Max)", () => {
    registerCurrentRulesetReader(() => cap12);

    const view = render(8, 4, 12);

    expect(view.textContent).toContain("8 + 4 = 12");
    expect(view.textContent).not.toContain("10 (Max)");
  });

  it("caps at 12 (Max) above a cap-12 ruleset's cap", () => {
    registerCurrentRulesetReader(() => cap12);

    const view = render(9, 4, 13);

    expect(view.textContent).toContain("9 + 4 = 12 (Max)");
  });

  it("still caps at the default 10 when no current ruleset is loaded", () => {
    const view = render(8, 4, 12);

    expect(view.textContent).toContain("8 + 4 = 10 (Max)");
    expect(view.textContent).not.toContain("= 12");
  });
});
