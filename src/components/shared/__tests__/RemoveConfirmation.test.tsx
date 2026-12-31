/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider } from "@mui/material";
import { getTheme } from "providers/ThemeProvider/themes";
import { ThemeType, Themes } from "providers/ThemeProvider/themes/theme.types";
import { RemoveConfirmation } from "../RemoveConfirmation";

// Seam under test (#737): the shared remove confirmation names the item,
// lists who uses the ruleset in the shared usage wording, says what
// removing it means, and removes only on Confirm. The oracle table and
// asset tickets reuse it.

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = getTheme(Themes.Sunset, ThemeType.Light);

describe("RemoveConfirmation", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function render(props: Partial<Parameters<typeof RemoveConfirmation>[0]>) {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <RemoveConfirmation
            open
            itemName={"Read the Tides"}
            usage={{
              campaigns: {
                named: [{ name: "Saltmere sessions" }],
                others: 0,
              },
              characters: { named: [], others: 0 },
            }}
            consequence={
              "Read the Tides leaves their games. Past rolls keep their text."
            }
            onConfirm={onConfirm}
            onCancel={onCancel}
            {...props}
          />
        </ThemeProvider>,
      );
    });
    return { onConfirm, onCancel };
  }

  const button = (name: string) =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === name,
    ) as HTMLButtonElement | undefined;

  it("names the item, the campaign on the ruleset and the consequence", () => {
    render({});
    const text = document.body.textContent ?? "";
    expect(text).toContain("Read the Tides");
    expect(text).toContain("Saltmere sessions uses this ruleset.");
    expect(text).toContain("Past rolls keep their text.");
  });

  it("confirms and cancels through its buttons", () => {
    const { onConfirm, onCancel } = render({});
    act(() => button("Remove")?.click());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    act(() => button("Cancel")?.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("refuses with the refusal sentences and nothing to confirm when held (#739)", () => {
    const { onConfirm, onCancel } = render({
      itemName: "Hawk",
      refusalSentences: ["Mara holds Hawk."],
      consequence: "",
    });
    const text = document.body.textContent ?? "";
    expect(text).toContain("Can't remove Hawk");
    expect(text).toContain("Mara holds Hawk.");
    expect(button("Remove")).toBeUndefined();
    act(() => button("OK")?.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows no usage sentences when nothing uses the ruleset", () => {
    render({
      usage: {
        campaigns: { named: [], others: 0 },
        characters: { named: [], others: 0 },
      },
    });
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("use this ruleset");
    expect(text).toContain("Past rolls keep their text.");
  });
});
