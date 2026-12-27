/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { CopyRulesetDialog } from "../CopyRulesetDialog";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the copy-with-a-name dialog's public behaviour (#726).
// It asks for a name filled in as "Copy of <source>", hands the chosen
// trimmed name to the caller's copy, and stays open with a generic
// failure when the copy fails.

const theme = createTheme();

describe("CopyRulesetDialog", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function render(props: Partial<Parameters<typeof CopyRulesetDialog>[0]>) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const onCopy = props.onCopy ?? vi.fn(async () => {});
    const onClose = props.onClose ?? vi.fn();
    act(() =>
      root!.render(
        <ThemeProvider theme={theme}>
          <CopyRulesetDialog
            open
            sourceName={"Ironsworn"}
            onCopy={onCopy}
            onClose={onClose}
            {...props}
          />
        </ThemeProvider>
      )
    );
    return { onCopy, onClose };
  }

  const nameField = () =>
    document.body.querySelector<HTMLInputElement>(
      'input[type="text"], input:not([type])'
    )!;
  const button = (label: string) =>
    Array.from(document.body.querySelectorAll("button")).find(
      (candidate) => candidate.textContent === label
    ) as HTMLButtonElement;

  function type(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("asks for the name, filled in as Copy of the source", () => {
    render({});

    expect(nameField().value).toBe("Copy of Ironsworn");
    expect(document.body.textContent).toContain("Copy ruleset");
  });

  it("copies under the kept name", async () => {
    const { onCopy } = render({});

    await act(async () => {
      button("Copy").click();
    });

    expect(onCopy).toHaveBeenCalledExactlyOnceWith("Copy of Ironsworn");
  });

  it("copies under a typed name, trimmed", async () => {
    const { onCopy } = render({});

    type(nameField(), "  Hearth rules ");
    await act(async () => {
      button("Copy").click();
    });

    expect(onCopy).toHaveBeenCalledExactlyOnceWith("Hearth rules");
  });

  it("keeps Copy off while the name is blank", () => {
    render({});

    type(nameField(), "   ");

    expect(button("Copy").disabled).toBe(true);
  });

  it("stays open and says so, generically, when the copy fails", async () => {
    const onCopy = vi.fn(async () => {
      throw new Error("db down");
    });
    const { onClose } = render({
      onCopy,
      failureText: "Failed to copy ruleset. (ref: ABC123)",
    });

    await act(async () => {
      button("Copy").click();
    });

    expect(document.body.textContent).toContain(
      "Failed to copy ruleset. (ref: ABC123)"
    );
    expect(document.body.textContent).not.toContain("db down");
    expect(onClose).not.toHaveBeenCalled();
    expect(nameField().value).toBe("Copy of Ironsworn");
  });

  it("Cancel closes without copying", () => {
    const { onCopy, onClose } = render({});

    act(() => button("Cancel").click());

    expect(onClose).toHaveBeenCalledOnce();
    expect(onCopy).not.toHaveBeenCalled();
  });
});
