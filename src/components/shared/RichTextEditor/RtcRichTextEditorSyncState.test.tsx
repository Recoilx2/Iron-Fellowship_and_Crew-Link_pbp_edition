/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";

import { RtcRichTextEditor } from "./RtcRichTextEditor";

// Seam under test: the shared live editor's "Saving…" state for an empty
// note (ticket #801, audit finding F14). The note-server provider is the
// system boundary; what is asserted is the `saving` prop the shared
// editor hands inward, which is the badge the editor draws.
//
// The fake provider below reproduces the real one's two callbacks, whose
// timing is the whole bug:
// - `onSynced` fires only on the false-to-true transition of the
//   provider's own synced flag (@hocuspocus/provider's `set synced` emits
//   only when the state changes), so a client sees it once per connection.
// - `onUnsyncedChanges` fires on every change of the provider's count of
//   unacknowledged changes, including the decrement back to zero when the
//   note server acknowledges them. That decrement does not re-emit
//   "synced", because the provider's flag never left true.
// A brand-new document always takes that path: `startSync` counts the
// handshake itself as one unacknowledged change, and the acknowledgement
// that brings the count back to zero is the last event the editor hears
// before someone types.
//
// "synced" therefore says only that the handshake's Step2 reply arrived
// (MessageReceiver.applySyncMessage sets the provider's flag on any
// Step2, empty note or not); it says nothing about the count, which can
// still be above zero when local changes are unacknowledged. The badge
// follows the count alone.
const providerCallbacks = vi.hoisted(() => ({
  configs: [] as Array<{
    onSynced?: (payload: { state: boolean }) => void;
    onUnsyncedChanges?: (payload: { number: number }) => void;
  }>,
}));

vi.mock("@hocuspocus/provider", () => ({
  HocuspocusProvider: class {
    constructor(config: {
      onSynced?: (payload: { state: boolean }) => void;
      onUnsyncedChanges?: (payload: { number: number }) => void;
    }) {
      providerCallbacks.configs.push(config);
    }
    destroy() {}
  },
}));

const handedIn = vi.hoisted(() => ({ saving: [] as boolean[] }));

vi.mock("./RtcEditorComponent", () => ({
  RtcEditorComponent: (props: { saving: boolean }) => {
    handedIn.saving.push(props.saving);
    return <div data-testid="rtc-editor" />;
  },
}));

vi.mock("config/hocuspocus.config", () => ({
  getHocuspocusUrl: () => "ws://localhost/hocuspocus",
  getHocuspocusToken: async () => "",
}));

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("RtcRichTextEditor sync state", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    providerCallbacks.configs.length = 0;
    handedIn.saving.length = 0;
  });

  function renderEditor() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <RtcRichTextEditor
          id="world-1"
          documentName="world-descriptions/world-1"
          editable
          serverPersisted
        />
      );
    });
    return providerCallbacks.configs.at(-1);
  }

  function showSaving(): boolean {
    return handedIn.saving.at(-1) ?? false;
  }

  function serverSynced() {
    act(() => {
      providerCallbacks.configs.at(-1)?.onSynced?.({ state: true });
    });
  }

  function serverUnacknowledgedCount(number: number) {
    act(() => {
      providerCallbacks.configs.at(-1)?.onUnsyncedChanges?.({ number });
    });
  }

  /** The handshake of a document nobody has typed into yet. */
  function connect() {
    serverUnacknowledgedCount(1);
    serverSynced();
    serverUnacknowledgedCount(0);
  }

  it("clears the badge on an empty note once the server acknowledges the handshake", () => {
    renderEditor();

    connect();

    expect(showSaving()).toBe(false);
  });

  it("shows the badge while the note server has not answered yet", () => {
    renderEditor();

    expect(showSaving()).toBe(true);
  });

  it("shows the badge for a change and clears it when the server acknowledges it", () => {
    renderEditor();
    connect();

    serverUnacknowledgedCount(1);
    expect(showSaving()).toBe(true);

    serverUnacknowledgedCount(0);
    expect(showSaving()).toBe(false);
  });

  it("keeps the badge on when the handshake is acknowledged while a change is still pending", () => {
    renderEditor();

    // The handshake counts as one change; typing before the server has
    // answered makes two.
    serverUnacknowledgedCount(1);
    serverUnacknowledgedCount(2);

    // The handshake's Step2 reply arrives and the provider reports
    // "synced", but the note server has applied neither change yet, so
    // the text is not saved.
    serverSynced();
    expect(showSaving()).toBe(true);

    serverUnacknowledgedCount(1);
    expect(showSaving()).toBe(true);

    serverUnacknowledgedCount(0);
    expect(showSaving()).toBe(false);
  });

  it("keeps the badge on after a reconnect until the edits made offline are acknowledged", () => {
    renderEditor();
    connect();
    expect(showSaving()).toBe(false);

    // The socket drops. The provider clears its own synced flag and says
    // nothing about the count, so nothing changes on screen yet.
    //
    // Text typed now is queued for the server and counts as one pending
    // change.
    serverUnacknowledgedCount(1);
    expect(showSaving()).toBe(true);

    // Reconnecting counts the handshake as one pending change, and its
    // Step2 reply reports "synced" again because the provider's flag was
    // false. The queued edit is still unacknowledged.
    serverUnacknowledgedCount(1);
    serverSynced();
    expect(showSaving()).toBe(true);

    serverUnacknowledgedCount(0);
    expect(showSaving()).toBe(false);
  });

  it("clears the badge again when the text is cleared and the server acknowledges it", () => {
    renderEditor();
    connect();

    // Typing, then clearing: two changes, each acknowledged in turn.
    serverUnacknowledgedCount(1);
    serverUnacknowledgedCount(0);
    serverUnacknowledgedCount(1);
    expect(showSaving()).toBe(true);

    serverUnacknowledgedCount(0);
    expect(showSaving()).toBe(false);
  });
});
