/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { NameDialog } from "../NameDialog";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test (#1304): the one name dialog behind New adventure
// and Copy ruleset. It asks for a name, hands the trimmed name to the
// caller's submit, stays with a generic failure when that rejects,
// and starts again from the initial name each time it opens.

const theme = createTheme();

describe("NameDialog", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function mount(
    open: boolean,
    props: Partial<Parameters<typeof NameDialog>[0]> = {},
  ) {
    if (!root) {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
    }
    const onSubmit = props.onSubmit ?? vi.fn(async () => {});
    const onClose = props.onClose ?? vi.fn();
    act(() =>
      root!.render(
        <ThemeProvider theme={theme}>
          <NameDialog
            open={open}
            title={"Name it"}
            fieldLabel={"The name"}
            initialName={"Saltmere"}
            submitLabel={"Save name"}
            failureText={"That name was refused. (ref: XYZ789)"}
            onSubmit={onSubmit}
            onClose={onClose}
            {...props}
          />
        </ThemeProvider>,
      ),
    );
    return { onSubmit, onClose };
  }

  const nameField = () =>
    document.body.querySelector<HTMLInputElement>(
      'input[type="text"], input:not([type])',
    )!;
  const button = (label: string) =>
    Array.from(document.body.querySelectorAll("button")).find(
      (candidate) => candidate.textContent === label,
    ) as HTMLButtonElement;

  function type(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows its title, field label and submit label", () => {
    mount(true);

    const text = document.body.textContent ?? "";
    expect(text).toContain("Name it");
    expect(text).toContain("The name");
    expect(button("Save name")).toBeInstanceOf(HTMLButtonElement);
    expect(nameField().value).toBe("Saltmere");
  });

  it("keeps submit off while the name is blank or only spaces", () => {
    mount(true, { initialName: "" });

    expect(button("Save name").disabled).toBe(true);

    type(nameField(), "   ");
    expect(button("Save name").disabled).toBe(true);

    type(nameField(), "Saltmere");
    expect(button("Save name").disabled).toBe(false);
  });

  it("submits the name, trimmed", async () => {
    const { onSubmit } = mount(true);

    type(nameField(), "  Saltmere  ");
    await act(async () => {
      button("Save name").click();
    });

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("Saltmere");
  });

  it("shows the button busy while submit is pending", async () => {
    let settle!: () => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    mount(true, { onSubmit });

    expect(
      button("Save name").querySelector('[role="progressbar"]'),
    ).toBeNull();

    // Not awaited: the click leaves submit pending.
    act(() => {
      button("Save name").click();
    });

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(
      button("Save name").querySelector('[role="progressbar"]'),
    ).not.toBeNull();

    await act(async () => {
      settle();
    });

    expect(
      button("Save name").querySelector('[role="progressbar"]'),
    ).toBeNull();
  });

  it("stays open showing the failure text when submit rejects", async () => {
    const onSubmit = vi.fn(async () => {
      throw new Error("db down");
    });
    const { onClose } = mount(true, { onSubmit });

    await act(async () => {
      button("Save name").click();
    });

    const text = document.body.textContent ?? "";
    expect(text).toContain("That name was refused. (ref: XYZ789)");
    expect(text).not.toContain("db down");
    expect(onClose).not.toHaveBeenCalled();
    expect(nameField().value).toBe("Saltmere");
  });

  it("resets the name to the initial name on reopening", () => {
    mount(true);

    type(nameField(), "Something else entirely");
    mount(false);
    mount(true);

    expect(nameField().value).toBe("Saltmere");
  });
});
