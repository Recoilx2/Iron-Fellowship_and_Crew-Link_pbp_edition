/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { RulesetUsageNotice } from "../RulesetUsageNotice";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the shared usage notice's public behaviour (#728).
// Given the campaign count it shows the one-campaign and N-campaign
// sentences and nothing for none; given the creator's campaigns by name
// it also says which, counting the rest.

describe("RulesetUsageNotice", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function render(props: Parameters<typeof RulesetUsageNotice>[0]) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        <ThemeProvider theme={createTheme()}>
          <RulesetUsageNotice {...props} />
        </ThemeProvider>
      )
    );
    return container;
  }

  it("shows the one-campaign sentence", () => {
    const view = render({ campaignCount: 1 });
    expect(view.textContent).toContain(
      "1 campaign uses this ruleset; changes apply to it"
    );
  });

  it("shows the N-campaign sentence", () => {
    const view = render({ campaignCount: 3 });
    expect(view.textContent).toContain(
      "3 campaigns use this ruleset; changes apply to them"
    );
  });

  it("shows nothing for no campaign", () => {
    const view = render({ campaignCount: 0 });
    expect(view.textContent).toBe("");
  });

  it("names the creator's campaign and counts the others", () => {
    const view = render({
      campaignCount: 3,
      campaignNames: ["Saltmere sessions"],
      otherCampaigns: 2,
    });
    expect(view.textContent).toContain("Saltmere sessions and 2 other campaigns");
  });
});
