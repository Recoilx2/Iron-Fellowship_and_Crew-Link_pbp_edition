import { afterEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { listenToRulesetUpdates } from "api-calls/rulesets/listenToRulesetUpdates";

/**
 * Seam: the ruleset-update listener (#290) over a fake Supabase client at
 * the realtime boundary. The trigger sends an id-only message on
 * `ruleset:<id>`; a listener for that ruleset fires, and one for another
 * ruleset (or a stray/malformed message) does not.
 */

type MessageCallback = (message: unknown) => void;

interface FakeChannel {
  topic: string;
  messages: MessageCallback[];
  on(
    type: string,
    filter: unknown,
    cb: MessageCallback
  ): FakeChannel;
  subscribe(cb: () => void): FakeChannel;
}

function makeClient() {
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
  } as unknown as SupabaseClient;

  const deliver = (topic: string, payload: unknown) => {
    for (const cb of open.get(topic)?.messages ?? []) {
      cb({ event: "refresh", payload });
    }
  };
  return { client, open, deliver };
}

describe("listenToRulesetUpdates (#290)", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("joins the ruleset's own topic and fires only for its id", () => {
    const { client, open, deliver } = makeClient();
    const onUpdate = vi.fn();
    const stop = listenToRulesetUpdates(client, "ruleset-r", onUpdate);

    expect([...open.keys()]).toEqual(["ruleset:ruleset-r"]);

    // The trigger's refresh payload: the kind marker plus only the id.
    deliver("ruleset:ruleset-r", { kind: "refresh", id: "ruleset-r" });
    expect(onUpdate).toHaveBeenCalledTimes(1);

    // A message naming another ruleset, or carrying no string id, is not
    // this ruleset's update.
    deliver("ruleset:ruleset-r", { kind: "refresh", id: "ruleset-s" });
    deliver("ruleset:ruleset-r", { id: 42 });
    deliver("ruleset:ruleset-r", null);
    expect(onUpdate).toHaveBeenCalledTimes(1);

    stop();
  });

  it("does not fire a listener on another ruleset", () => {
    const { client, deliver } = makeClient();
    const onR = vi.fn();
    const onS = vi.fn();
    const stopR = listenToRulesetUpdates(client, "ruleset-r", onR);
    const stopS = listenToRulesetUpdates(client, "ruleset-s", onS);

    deliver("ruleset:ruleset-r", { kind: "refresh", id: "ruleset-r" });
    expect(onR).toHaveBeenCalledTimes(1);
    expect(onS).not.toHaveBeenCalled();

    deliver("ruleset:ruleset-s", { kind: "refresh", id: "ruleset-s" });
    expect(onR).toHaveBeenCalledTimes(1);
    expect(onS).toHaveBeenCalledTimes(1);

    stopR();
    stopS();
  });

  it("stops firing after unsubscribe", () => {
    const { client, deliver } = makeClient();
    const onUpdate = vi.fn();
    const stop = listenToRulesetUpdates(client, "ruleset-r", onUpdate);

    stop();
    deliver("ruleset:ruleset-r", { kind: "refresh", id: "ruleset-r" });
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
