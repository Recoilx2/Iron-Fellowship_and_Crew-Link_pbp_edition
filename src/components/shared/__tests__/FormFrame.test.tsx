/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider } from "@mui/material";
import { getTheme } from "providers/ThemeProvider/themes";
import { ThemeType, Themes } from "providers/ThemeProvider/themes/theme.types";
import { FormFrame, type FormFrameProps } from "../FormFrame";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = getTheme(Themes.Sunset, ThemeType.Light);

// Width-aware matchMedia stub (the AssetCardDialog.test.tsx pattern): MUI
// answers useMediaQuery from the query string.
function mockViewport(width: number) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const minWidth = query.match(/min-width:\s*([\d.]+)px/);
      const maxWidth = query.match(/max-width:\s*([\d.]+)px/);
      let matches = true;
      if (minWidth) {
        matches = width >= parseFloat(minWidth[1]);
      } else if (maxWidth) {
        matches = width <= parseFloat(maxWidth[1]);
      }
      return {
        matches,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      };
    },
  });
}

describe("FormFrame", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function render(ui: React.ReactElement) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
    });
  }

  function renderFrame(props: Partial<FormFrameProps> = {}) {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <FormFrame
        title={"Edit move"}
        open
        onSave={onSave}
        onCancel={onCancel}
        {...props}
      >
        <label>
          Name
          <input defaultValue={"Cross the pass"} />
        </label>
      </FormFrame>
    );
    return { onSave, onCancel };
  }

  const byTestId = (id: string) =>
    document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const button = (name: string) =>
    Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(name)
    );
  const paper = () => document.querySelector(".MuiDialog-paper");

  function click(el: Element | undefined | null) {
    expect(el).toBeTruthy();
    act(() => {
      el?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });
  }

  function pressEscape() {
    act(() => {
      document.querySelector('[role="dialog"]')?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    });
  }

  it("is a centred dialog at 1440 wide, titled, with no close button in the title", () => {
    mockViewport(1440);
    renderFrame();

    expect(paper()?.classList.contains("MuiDialog-paperFullScreen")).toBe(
      false
    );
    expect(paper()?.classList.contains("MuiDialog-paperWidthSm")).toBe(true);
    const dialog = document.querySelector('[role="dialog"]');
    const heading = document.getElementById(
      dialog?.getAttribute("aria-labelledby") ?? ""
    );
    expect(heading?.textContent).toBe("Edit move");
    expect(document.querySelector('[aria-label="Close Dialog"]')).toBeNull();
  });

  it("is full screen at 390 wide, with a close action in the title row", () => {
    mockViewport(390);
    renderFrame();

    expect(paper()?.classList.contains("MuiDialog-paperFullScreen")).toBe(true);
    expect(document.querySelector('[aria-label="Close Dialog"]')).not.toBeNull();
  });

  it("switches at the sm breakpoint", () => {
    const sm = theme.breakpoints.values.sm;
    mockViewport(sm - 1);
    renderFrame();
    expect(paper()?.classList.contains("MuiDialog-paperFullScreen")).toBe(true);
    act(() => root?.unmount());
    container?.remove();

    mockViewport(sm);
    renderFrame();
    expect(paper()?.classList.contains("MuiDialog-paperFullScreen")).toBe(
      false
    );
  });

  it.each([390, 1440])(
    "keeps Cancel and Save in a bar outside the scrolling content, refusal text directly above it, at %i wide",
    (width) => {
      mockViewport(width);
      renderFrame({ error: "That name is already used." });

      const content = byTestId("form-frame-content");
      const bar = byTestId("form-frame-bar");
      const cancel = button("Cancel");
      const save = button("Save");
      expect(content?.textContent).toContain("Name");
      expect(content?.contains(cancel as Node)).toBe(false);
      expect(content?.contains(save as Node)).toBe(false);
      expect(bar?.contains(cancel as Node)).toBe(true);
      expect(bar?.contains(save as Node)).toBe(true);
      // Content and bar are siblings in the dialog, not overlaid.
      expect(content?.parentElement).toBe(paper());
      expect(bar?.parentElement?.parentElement).toBe(paper());
      expect(getComputedStyle(content as Element).overflowY).toBe("auto");
      // Cancel sits left of Save.
      expect(
        cancel!.compareDocumentPosition(save!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();

      const refusal = document.querySelector('[role="alert"]');
      expect(refusal?.textContent).toBe("That name is already used.");
      expect(refusal?.nextElementSibling).toBe(bar);
      expect(content?.contains(refusal as Node)).toBe(false);
    }
  );

  it("shows no alert when there is no refusal", () => {
    mockViewport(1440);
    renderFrame();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("calls the save and cancel handlers", () => {
    mockViewport(1440);
    const { onSave, onCancel } = renderFrame();

    click(button("Save"));
    expect(onSave).toHaveBeenCalledTimes(1);
    click(button("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("closes through the caller on Escape, and not on a backdrop press", () => {
    mockViewport(1440);
    const { onCancel } = renderFrame();

    click(document.querySelector(".MuiBackdrop-root"));
    expect(onCancel).not.toHaveBeenCalled();
    pressEscape();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows a spinner on Save while busy and makes no second call", () => {
    mockViewport(1440);
    // A caller that goes busy on the first press, as a real save does.
    const onSave = vi.fn();
    function Caller() {
      const [busy, setBusy] = useState(false);
      return (
        <FormFrame
          title={"Edit move"}
          open
          busy={busy}
          onSave={() => {
            onSave();
            setBusy(true);
          }}
          onCancel={() => {}}
        >
          <input />
        </FormFrame>
      );
    }
    render(<Caller />);

    expect(button("Save")?.querySelector('[role="progressbar"]')).toBeNull();
    click(button("Save"));
    click(button("Save"));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(button("Save")?.querySelector('[role="progressbar"]')).not.toBeNull();
    expect((button("Save") as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not call save when busy from the start", () => {
    mockViewport(1440);
    const { onSave } = renderFrame({ busy: true });
    click(button("Save"));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("still closes through Cancel and Escape while busy", () => {
    mockViewport(1440);
    const { onCancel } = renderFrame({ busy: true });

    click(button("Cancel"));
    pressEscape();
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("keeps what was typed when a refusal appears", () => {
    mockViewport(1440);
    function Caller() {
      const [error, setError] = useState<string>();
      return (
        <FormFrame
          title={"Edit move"}
          open
          error={error}
          onSave={() => setError("Name is required.")}
          onCancel={() => {}}
        >
          <input aria-label={"Name"} defaultValue={""} />
        </FormFrame>
      );
    }
    render(<Caller />);

    const input = document.querySelector("input") as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set;
    act(() => {
      setValue?.call(input, "Cross the pass");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(button("Save"));

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Name is required."
    );
    expect((document.querySelector("input") as HTMLInputElement).value).toBe(
      "Cross the pass"
    );
  });
});
