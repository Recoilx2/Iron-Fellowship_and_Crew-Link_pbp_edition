import type { SupabaseClient } from "@supabase/supabase-js";

import type { Unsubscribe } from "api-calls/helpers.type";
import {
  subscribeBroadcast,
  type BroadcastMessage,
} from "api-calls/realtime/sharedBroadcastChannel";
import { rulesetTopic } from "api-calls/realtime/sharedTopics";

/**
 * Fires `onUpdate` when the given ruleset changes live (#290, decision
 * #276). A database trigger on ruleset updates sends an id-only message
 * on `ruleset:<id>`; this listener joins that exact private topic through
 * the shared broadcast channel and calls back only for a message naming
 * this ruleset. Clients only listen: no send policy exists on the topic,
 * so nobody can forge another campaign's reload.
 *
 * A failed or denied join (a signed-out reader) is not surfaced: the
 * initial catalogue load has already happened, and the next mount or
 * context change joins again.
 */
export function listenToRulesetUpdates(
  client: SupabaseClient,
  rulesetId: string,
  onUpdate: () => void
): Unsubscribe {
  return subscribeBroadcast(client, rulesetTopic(rulesetId), {
    optional: false,
    onMessage: (message) => {
      if (rulesetIdFromMessage(message) === rulesetId) onUpdate();
    },
    onStatus: () => {},
  });
}

function rulesetIdFromMessage(message: BroadcastMessage): string | null {
  const payload = message.payload;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }
  const id = (payload as Record<string, unknown>).id;
  return typeof id === "string" ? id : null;
}
