/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";

import { RtcRichTextEditor } from "./RtcRichTextEditor";

// Seam under test: the shared live editor's editability decision
// (ticket #428). The note-server provider and the inner editor component
// are the system boundaries here; what is asserted is the readOnly prop
// the shared editor hands inward. World item editors pass `editable`
// with no save callback (their saves never ran); editors that still
// carry a save (character and campaign notes, the outline) pass none.
const seen = vi.hoisted(() => ({ readOnly: [] as boolean[] }));

vi.mock("@hocuspocus/provider", () => ({
  HocuspocusProvider: class {
    destroy() {}
  },
}));

vi.mock("./RtcEditorComponent", () => ({
  RtcEditorComponent: (props: { readOnly: boolean }) => {
    seen.readOnly.push(props.readOnly);
    return (
      <div data-testid="rtc-editor" data-readonly={String(props.readOnly)} />
    );
  },
}));

vi.mock("config/hocuspocus.config", () => ({
  getHocuspocusUrl: () => "ws://localhost/hocuspocus",
  getHocuspocusToken: async () => "",
}));

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("RtcRichTextEditor editability", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    seen.readOnly.length = 0;
  });

  function renderEditor(extraProps: {
    editable?: boolean;
    onSave?: () => Promise<void>;
  }) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <RtcRichTextEditor
          id="doc-1"
          documentName="world-notes/doc-1"
          serverPersisted
          {...extraProps}
        />
      );
    });
    return container.querySelector("[data-testid='rtc-editor']");
  }

  it("is editable with the editable prop and no save callback", () => {
    const editor = renderEditor({ editable: true });

    expect(editor?.getAttribute("data-readonly")).toBe("false");
    expect(seen.readOnly.at(-1)).toBe(false);
  });

  it("is read-only without the editable prop and no save callback", () => {
    const editor = renderEditor({});

    expect(editor?.getAttribute("data-readonly")).toBe("true");
    expect(seen.readOnly.at(-1)).toBe(true);
  });

  it("stays editable for existing editors that pass a save callback", () => {
    const editor = renderEditor({ onSave: async () => {} });

    expect(editor?.getAttribute("data-readonly")).toBe("false");
  });
});
