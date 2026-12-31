import { act } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PlaysetProposalEditForm } from "../PlaysetProposalEditForm";
import type { PlaysetProposal } from "../../../../../supabase/functions/shared/playsetProposals";

/**
 * Shared scaffolding for the proposal edit form's hand-mode test
 * suites (#827): rendering the form in its dialog portal, finding
 * its fields and switch, and clicking its buttons. Suites mock
 * `savePlaysetItem` themselves (each suite's own `vi.mock`, so the
 * mock stays at that suite's boundary) and pass nothing here.
 */

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

export const HAND_FORM_PLAYSET_ID = "11111111-1111-4111-8111-111111111111";

export interface RenderedHandForm {
  /** The document body: the hand form renders in a portal there. */
  view: HTMLElement;
  unmount: () => void;
}

export function renderHandForm(
  proposal: PlaysetProposal,
  options?: { title?: string; onSaved?: () => void }
): RenderedHandForm {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={theme}>
        <PlaysetProposalEditForm
          proposal={proposal}
          onSave={async () => undefined}
          onCancel={() => undefined}
          handMode={{
            playsetId: HAND_FORM_PLAYSET_ID,
            title: options?.title ?? "Add item",
            ...(options?.onSaved ? { onSaved: options.onSaved } : {}),
          }}
        />
      </ThemeProvider>
    );
  });
  return {
    view: document.body,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

export function handFormSwitchInput(
  view: HTMLElement
): HTMLInputElement | null {
  return view.querySelector<HTMLInputElement>('input[type="checkbox"]');
}

export function handFormFieldByLabel(
  view: HTMLElement,
  label: string
): HTMLElement | null {
  const labels = [...view.querySelectorAll("label")];
  const match = labels.find((l) => l.textContent === label);
  if (!match) return null;
  const id = match.htmlFor;
  return id
    ? view.querySelector(`[id='${id}']`)
    : (match.parentElement?.querySelector("input, textarea, select") ?? null);
}

export function setHandFormFieldValue(
  field: HTMLElement | null,
  value: string
) {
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

export async function clickHandFormButton(
  view: HTMLElement,
  text: string
) {
  const button = [...view.querySelectorAll("button")].find(
    (entry) => entry.textContent?.trim() === text
  );
  if (!button) throw new Error(`"${text}" button not found`);
  act(() => {
    button.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
