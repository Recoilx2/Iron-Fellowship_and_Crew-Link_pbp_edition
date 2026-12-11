/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const setRuleset = vi.hoisted(() => vi.fn(async () => {}));

// The live-ruleset listener (#290) crosses the Supabase client boundary:
// a fake client stands in for realtime-js, and tests deliver the
// trigger's id-only messages through its channels.
const fakeRealtime = vi.hoisted(() => {
  type MessageCallback = (message: unknown) => void;
  interface FakeChannel {
    topic: string;
    messages: MessageCallback[];
    on(type: string, filter: unknown, cb: MessageCallback): FakeChannel;
    subscribe(cb: () => void): FakeChannel;
  }
  const open = new Map<string, FakeChannel>();
  const client = {
    channel(topic: string): FakeChannel {
      const existing = open.get(topic);
      if (existing) return existing;
      const channel: FakeChannel = {
        topic,
        messages: [],
        on(_type, _filter, cb) {
          this.messages.push(cb);
          return this;
        },
        subscribe() {
          return this;
        },
      };
      open.set(topic, channel);
      return channel;
    },
    removeChannel: vi.fn(async (channel: FakeChannel) => {
      if (open.get(channel.topic) === channel) open.delete(channel.topic);
      return "ok";
    }),
  };
  const deliver = (topic: string, payload: unknown) => {
    for (const cb of open.get(topic)?.messages ?? []) {
      cb({ event: "refresh", payload });
    }
  };
  return { client, open, deliver };
});
vi.mock("config/supabase.config", () => ({
  getSupabaseClient: () => fakeRealtime.client,
}));

const unsubscribeHomebrew = vi.hoisted(() => vi.fn(() => {}));
const subscribeToHomebrewContent = vi.hoisted(() =>
  vi.fn(() => unsubscribeHomebrew)
);

type TestState = {
  rules: { setRuleset: typeof setRuleset };
  homebrew: {
    subscribeToHomebrewContent: typeof subscribeToHomebrewContent;
  };
};

const state: TestState = {
  rules: { setRuleset },
  homebrew: { subscribeToHomebrewContent },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { usePlayContextRules } from "./usePlayContextRules";

type ProbeProps = {
  rulesetId?: string;
  expansionIds?: string[];
};

function PlayContextProbe(props: ProbeProps) {
  usePlayContextRules(props.rulesetId, props.expansionIds);
  return null;
}

describe("usePlayContextRules (#287)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderProbe(props: ProbeProps) {
    if (!root) {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
    }
    act(() => {
      root?.render(<PlayContextProbe {...props} />);
    });
  }

  it("loads the play context's ruleset and subscribes to its expansions, once", () => {
    renderProbe({ rulesetId: "starforged", expansionIds: ["delve"] });

    expect(setRuleset).toHaveBeenCalledTimes(1);
    expect(setRuleset).toHaveBeenCalledWith("starforged");
    expect(subscribeToHomebrewContent).toHaveBeenCalledTimes(1);
    expect(subscribeToHomebrewContent).toHaveBeenCalledWith(["delve"]);

    // The same context in a fresh array (a new store snapshot, a re-render)
    // does not rebuild: no second load and no resubscription.
    renderProbe({ rulesetId: "starforged", expansionIds: ["delve"] });

    expect(setRuleset).toHaveBeenCalledTimes(1);
    expect(subscribeToHomebrewContent).toHaveBeenCalledTimes(1);
    expect(unsubscribeHomebrew).not.toHaveBeenCalled();
  });

  it("rebuilds when the ruleset or the expansions change, and only then", () => {
    renderProbe({ rulesetId: "starforged", expansionIds: ["delve"] });

    // Switching the play context's ruleset rebuilds with the new ruleset;
    // the expansions subscription is untouched.
    renderProbe({ rulesetId: "classic", expansionIds: ["delve"] });

    expect(setRuleset).toHaveBeenCalledTimes(2);
    expect(setRuleset).toHaveBeenLastCalledWith("classic");
    expect(subscribeToHomebrewContent).toHaveBeenCalledTimes(1);
    expect(unsubscribeHomebrew).not.toHaveBeenCalled();

    // Changing the expansions resubscribes to the new set, without
    // reloading the ruleset.
    renderProbe({
      rulesetId: "classic",
      expansionIds: ["delve", "sundered-isles"],
    });

    expect(setRuleset).toHaveBeenCalledTimes(2);
    expect(unsubscribeHomebrew).toHaveBeenCalledTimes(1);
    expect(subscribeToHomebrewContent).toHaveBeenCalledTimes(2);
    expect(subscribeToHomebrewContent).toHaveBeenLastCalledWith([
      "delve",
      "sundered-isles",
    ]);

    // A context with no ruleset recorded loads none, and an empty
    // expansion set subscribes to nothing beyond the empty set.
    renderProbe({});

    expect(setRuleset).toHaveBeenCalledTimes(2);
    expect(unsubscribeHomebrew).toHaveBeenCalledTimes(2);
    expect(subscribeToHomebrewContent).toHaveBeenCalledTimes(3);
    expect(subscribeToHomebrewContent).toHaveBeenLastCalledWith([]);
  });

  it("loads no ruleset for a context with none recorded yet", () => {
    renderProbe({ expansionIds: ["delve"] });

    expect(setRuleset).not.toHaveBeenCalled();
    expect(subscribeToHomebrewContent).toHaveBeenCalledWith(["delve"]);
  });

  it("rebuilds when its own ruleset updates live, and not for another ruleset (#290)", () => {
    renderProbe({ rulesetId: "starforged", expansionIds: [] });

    expect(setRuleset).toHaveBeenCalledTimes(1);
    expect([...fakeRealtime.open.keys()]).toContain("ruleset:starforged");

    // The trigger's id-only message for this ruleset rebuilds it through
    // the catalogue load (setRuleset), with no context change.
    act(() =>
      fakeRealtime.deliver("ruleset:starforged", {
        kind: "refresh",
        id: "starforged",
      })
    );

    expect(setRuleset).toHaveBeenCalledTimes(2);
    expect(setRuleset).toHaveBeenLastCalledWith("starforged");

    // A message naming another ruleset rebuilds nothing, and neither
    // does a broadcast on a topic this context never joined.
    act(() =>
      fakeRealtime.deliver("ruleset:starforged", {
        kind: "refresh",
        id: "classic",
      })
    );
    act(() =>
      fakeRealtime.deliver("ruleset:classic", { kind: "refresh", id: "classic" })
    );

    expect(setRuleset).toHaveBeenCalledTimes(2);
  });

  it("unsubscribes from the expansions on unmount", () => {
    renderProbe({ rulesetId: "starforged", expansionIds: ["delve"] });

    act(() => root?.unmount());
    root = undefined;

    expect(unsubscribeHomebrew).toHaveBeenCalledTimes(1);
  });
});
