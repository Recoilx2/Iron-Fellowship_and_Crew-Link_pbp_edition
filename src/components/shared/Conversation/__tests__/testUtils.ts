import { act } from "react";

/** Types this text into the conversation composer, as a GM would. */
export function typeMessage(view: HTMLDivElement, text: string): void {
  const box = view.querySelector("textarea");
  if (!box) {
    throw new Error("no conversation input");
  }
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value"
  )?.set;
  act(() => {
    setter?.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
