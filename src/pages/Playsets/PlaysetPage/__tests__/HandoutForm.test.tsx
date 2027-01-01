/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import {
  HandoutForm,
  type HandoutFormAdapter,
  type HandoutFormHandout,
} from "../HandoutForm";

// Seam under test: the handout form's public boundary (#841), the
// shape both sides share -- `{ handout, adapter }`. The form shows a
// handout's title, its Markdown text and the "Revealed when a
// campaign starts" switch; saving hands the draft to the adapter it
// was given, under the id the form opened with, so a retry updates
// the same handout. A handout with neither text nor a picture writes
// nothing and says so. A failed save keeps every field and shows the
// generic message with its reference, never the failure's own words,
// so a second Save writes under the same id. What this misses: the
// adventure page hosting the form, the database writing the row and
// the handout's picture field (the library picker ticket): the
// browser spec and the handout calls cover those.

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const HANDOUT_ID = "6f1a2c3d-4b5e-4f60-8a71-92b3c4d5e6f7";

function newHandout(
  fields: Partial<HandoutFormHandout> = {}
): HandoutFormHandout {
  return {
    id: HANDOUT_ID,
    title: "",
    text: "",
    pictureId: null,
    hidden: true,
    ...fields,
  };
}

describe("HandoutForm (#841)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderForm(
    handout: HandoutFormHandout,
    adapter: HandoutFormAdapter,
    options: { title?: string; onSaved?: () => void } = {}
  ) {
    const onSaved = options.onSaved ?? vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <HandoutForm
            handout={handout}
            adapter={adapter}
            title={options.title ?? "Add handout"}
            onSaved={onSaved}
            onCancel={vi.fn()}
          />
        </ThemeProvider>
      );
    });
    // The form renders in the shared form frame's dialog, a portal
    // on the body rather than inside this container.
    return { view: document.body, onSaved };
  }

  function fieldByLabel(view: HTMLElement, label: string): HTMLElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((entry) => entry.textContent === label);
    if (!match) return null;
    const id = match.htmlFor;
    return id
      ? view.querySelector(`[id='${id}']`)
      : (match.parentElement?.querySelector("input, textarea, select") ??
          null);
  }

  function setFieldValue(field: HTMLElement | null, value: string) {
    if (!field) throw new Error("field not found");
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    act(() => {
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function buttonByText(view: HTMLElement, text: string): HTMLElement {
    const button = [...view.querySelectorAll("button")].find(
      (entry) => entry.textContent?.trim() === text
    );
    if (!button) throw new Error(`"${text}" button not found`);
    return button;
  }

  async function clickButton(view: HTMLElement, text: string) {
    act(() => {
      buttonByText(view, text).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function switchInput(view: HTMLElement): HTMLInputElement | null {
    return view.querySelector<HTMLInputElement>('input[type="checkbox"]');
  }

  function adapterOf(save: HandoutFormAdapter["save"]): HandoutFormAdapter {
    return { save };
  }

  it("opens with the stored handout, its switch off while it is hidden, and saves the typed handout under the id it opened with", async () => {
    const save = vi.fn(async () => undefined);
    const { view, onSaved } = renderForm(newHandout(), adapterOf(save));

    expect(view.textContent).toContain("Revealed when a campaign starts");
    expect(switchInput(view)?.checked).toBe(false);

    setFieldValue(fieldByLabel(view, "Title"), "A letter from the abbot");
    setFieldValue(
      fieldByLabel(view, "Text"),
      "Do not ring the bell.\n\nThe tide is not what it was."
    );

    await clickButton(view, "Save");

    expect(save).toHaveBeenCalledWith({
      id: HANDOUT_ID,
      title: "A letter from the abbot",
      text: "Do not ring the bell.\n\nThe tide is not what it was.",
      hidden: true,
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("opens an already-revealed handout with its switch on and saves it revealed", async () => {
    const save = vi.fn(async () => undefined);
    const { view } = renderForm(
      newHandout({
        title: "Wanted poster",
        text: "Alive, if anyone can manage it.",
        hidden: false,
      }),
      adapterOf(save)
    );

    expect(switchInput(view)?.checked).toBe(true);
    await clickButton(view, "Save");

    expect(save).toHaveBeenCalledWith({
      id: HANDOUT_ID,
      title: "Wanted poster",
      text: "Alive, if anyone can manage it.",
      hidden: false,
    });
  });

  it("refuses a handout with neither text nor a picture, writing nothing, and keeps what was typed", async () => {
    const save = vi.fn(async () => undefined);
    const { view, onSaved } = renderForm(newHandout(), adapterOf(save));

    setFieldValue(fieldByLabel(view, "Title"), "An empty page");
    setFieldValue(fieldByLabel(view, "Text"), "   ");

    await clickButton(view, "Save");

    expect(view.textContent).toContain(
      "A handout needs text, a picture or both."
    );
    expect(save).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(
      (fieldByLabel(view, "Title") as HTMLInputElement | null)?.value
    ).toBe("An empty page");
  });

  it("saves a picture-only handout with empty text, since a picture is content", async () => {
    const save = vi.fn(async () => undefined);
    const { view } = renderForm(
      newHandout({
        title: "The abbot's letter",
        pictureId: "11111111-1111-4111-8111-111111111111",
      }),
      adapterOf(save)
    );

    await clickButton(view, "Save");

    expect(view.textContent).not.toContain(
      "A handout needs text, a picture or both."
    );
    expect(save).toHaveBeenCalledWith({
      id: HANDOUT_ID,
      title: "The abbot's letter",
      text: "",
      hidden: true,
    });
  });

  it("keeps every field and the same id when the save fails, showing the generic message with a ref, then saves on retry", async () => {
    const save = vi
      .fn<HandoutFormAdapter["save"]>()
      .mockRejectedValueOnce(new Error("connection to db-internal-7 refused"))
      .mockResolvedValueOnce(undefined);
    const onSaved = vi.fn();
    const { view } = renderForm(
      newHandout({
        title: "The tide-wives' terms",
        text: "Three clauses, written in a hand that hurts to read.",
      }),
      adapterOf(save),
      { onSaved }
    );

    setFieldValue(
      fieldByLabel(view, "Text"),
      "Three clauses, written in a hand that hurts to read."
    );

    await clickButton(view, "Save");

    expect(view.textContent).toContain("Failed to save the handout. (ref: ");
    expect(view.textContent).not.toContain("db-internal-7");
    expect(onSaved).not.toHaveBeenCalled();
    expect(
      (fieldByLabel(view, "Title") as HTMLInputElement | null)?.value
    ).toBe("The tide-wives' terms");
    expect(
      (fieldByLabel(view, "Text") as HTMLTextAreaElement | null)?.value
    ).toBe("Three clauses, written in a hand that hurts to read.");

    await clickButton(view, "Save");

    expect(save).toHaveBeenCalledTimes(2);
    const firstId = save.mock.calls[0][0].id;
    const secondId = save.mock.calls[1][0].id;
    expect(secondId).toBe(HANDOUT_ID);
    expect(secondId).toBe(firstId);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
