/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import { NewRulesetDialog } from "../NewRulesetDialog";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the New ruleset dialog's public behaviour (#735). It
// lists every ruleset to start from, grouped Built-in, Yours and Other
// GMs', asks for a name, keeps Create off until the name has a letter in
// it, and hands the chosen ruleset and trimmed name to the caller.

const theme = createTheme();

const ENTRIES: RulesetCatalogueEntry[] = [
  { id: "classic", name: "Ironsworn", source: "built-in", hasRow: true, creator: null },
  { id: "starforged", name: "Starforged", source: "built-in", hasRow: true, creator: null },
  { id: "frontier", name: "Frontier Ruleset", source: "mounted", hasRow: false, creator: null },
  { id: "mine-1", name: "Hearth rules", source: "user", hasRow: true, creator: "me" },
  { id: "theirs-1", name: "Tidewater rules", source: "user", hasRow: true, creator: "ada" },
  { id: "orphan-1", name: "Orphaned rules", source: "user", hasRow: true, creator: null },
];

describe("NewRulesetDialog", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function render(props: Partial<Parameters<typeof NewRulesetDialog>[0]> = {}) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const onCreate = props.onCreate ?? vi.fn(async () => {});
    const onClose = props.onClose ?? vi.fn();
    act(() =>
      root!.render(
        <ThemeProvider theme={theme}>
          <NewRulesetDialog
            open
            entries={ENTRIES}
            uid={"me"}
            onCreate={onCreate}
            onClose={onClose}
            {...props}
          />
        </ThemeProvider>
      )
    );
    return { onCreate, onClose };
  }

  const nameField = () =>
    document.body.querySelector<HTMLInputElement>('input[type="text"]')!;
  const button = (label: string) =>
    Array.from(document.body.querySelectorAll("button")).find(
      (candidate) => candidate.textContent === label
    ) as HTMLButtonElement;
  const radio = (name: string) =>
    Array.from(
      document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    ).find((candidate) => candidate.closest("label")?.textContent === name)!;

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

  it("lists every ruleset to start from, grouped Built-in, Yours and Other GMs'", () => {
    render();

    const groups = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="group"]')
    ).map((group) => ({
      label: group.querySelector("p")?.textContent,
      names: Array.from(group.querySelectorAll("label")).map(
        (label) => label.textContent
      ),
    }));
    expect(groups).toEqual([
      {
        label: "Built-in",
        names: ["Ironsworn", "Starforged", "Frontier Ruleset"],
      },
      { label: "Yours", names: ["Hearth rules"] },
      { label: "Other GMs'", names: ["Tidewater rules", "Orphaned rules"] },
    ]);
    expect(document.body.textContent).toContain("Start from");
  });

  it("leaves out a group with nothing in it", () => {
    render({ entries: [ENTRIES[0]] });

    const labels = Array.from(
      document.body.querySelectorAll('[role="group"] > p')
    ).map((heading) => heading.textContent);
    expect(labels).toEqual(["Built-in"]);
  });

  it("keeps Create disabled until a name is typed, and refuses a blank one", async () => {
    const { onCreate } = render();

    expect(button("Create").disabled).toBe(true);

    type(nameField(), "   ");
    expect(button("Create").disabled).toBe(true);
    await act(async () => {
      nameField().form!.requestSubmit();
    });
    expect(onCreate).not.toHaveBeenCalled();

    type(nameField(), "Saltmere rules");
    expect(button("Create").disabled).toBe(false);
  });

  it("creates from the first built-in ruleset when none else is chosen", async () => {
    const { onCreate } = render();
    expect(radio("Ironsworn").checked).toBe(true);

    type(nameField(), "Saltmere rules");
    await act(async () => {
      button("Create").click();
    });

    expect(onCreate).toHaveBeenCalledExactlyOnceWith(ENTRIES[0], "Saltmere rules");
  });

  it("creates from the chosen ruleset under the trimmed name", async () => {
    const { onCreate } = render();

    act(() => {
      radio("Starforged").click();
    });
    type(nameField(), "  Saltmere rules  ");
    await act(async () => {
      button("Create").click();
    });

    expect(onCreate).toHaveBeenCalledExactlyOnceWith(ENTRIES[1], "Saltmere rules");
  });

  it("stays open with the generic failure when the create fails", async () => {
    const onCreate = vi.fn(async () => {
      throw new Error("boom");
    });
    const { onClose } = render({
      onCreate,
      failureText: "Failed to create ruleset. (ref: ABC123)",
    });

    type(nameField(), "Saltmere rules");
    await act(async () => {
      button("Create").click();
    });

    expect(document.body.textContent).toContain(
      "Failed to create ruleset. (ref: ABC123)"
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(button("Create").disabled).toBe(false);
  });

  it("closes from Cancel without creating", () => {
    const { onCreate, onClose } = render();

    act(() => {
      button("Cancel").click();
    });

    expect(onClose).toHaveBeenCalledOnce();
    expect(onCreate).not.toHaveBeenCalled();
  });
});
