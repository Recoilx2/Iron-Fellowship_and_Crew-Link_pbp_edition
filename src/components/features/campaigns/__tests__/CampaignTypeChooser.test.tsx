/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { CampaignType } from "api-calls/campaign/_campaign.type";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

import { CampaignTypeChooser } from "../CampaignTypeChooser";

const theme = createTheme();

describe("CampaignTypeChooser", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderChooser(onChange = vi.fn()) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CampaignTypeChooser type={CampaignType.Guided} onChange={onChange} />
        </ThemeProvider>
      );
    });
    return { view: container, onChange };
  }

  function cardFor(title: string): HTMLElement {
    const heading = [...document.querySelectorAll("span")].find(
      (el) => el.textContent?.trim() === title
    );
    const card = heading?.closest("button");
    expect(card, `a whole-card choice titled ${title}`).not.toBeNull();
    return card as HTMLElement;
  }

  it("shows With a GM, Co-op and Solo, with With a GM pressed at the start", () => {
    const { view } = renderChooser();

    expect(view.textContent).toContain("With a GM");
    expect(view.textContent).toContain("Co-op");
    expect(view.textContent).toContain("Solo");
    expect(cardFor("With a GM").getAttribute("aria-pressed")).toBe("true");
    expect(cardFor("Co-op").getAttribute("aria-pressed")).toBe("false");
    expect(cardFor("Solo").getAttribute("aria-pressed")).toBe("false");
  });

  it("still reports the stored values guided, co-op and solo", async () => {
    const { onChange } = renderChooser();

    await act(async () => {
      cardFor("Solo").dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
    expect(onChange).toHaveBeenCalledWith(CampaignType.Solo);
    expect(onChange).toHaveBeenCalledWith("solo");

    await act(async () => {
      cardFor("With a GM").dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
    expect(onChange).toHaveBeenCalledWith(CampaignType.Guided);
    expect(onChange).toHaveBeenCalledWith("guided");

    await act(async () => {
      cardFor("Co-op").dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
    expect(onChange).toHaveBeenCalledWith(CampaignType.Coop);
    expect(onChange).toHaveBeenCalledWith("co-op");
  });

  it("says GM everywhere and never guide", () => {
    const { view } = renderChooser();

    expect(view.textContent).not.toMatch(/\bguides?\b/i);
    expect(view.textContent).not.toMatch(/\bguided\b/i);
    expect(view.textContent).toContain("GM");
  });
});
