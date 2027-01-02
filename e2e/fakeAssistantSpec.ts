import { test } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { type FakeAssistantUpstream } from "../src/api-calls/testing/fakeAssistantUpstream";
import { startStandIn } from "./standIn";

/**
 * The shared fake-assistant setup for the builder specs (ticket
 * #1296): the specs that point the stack's functions container at
 * the stand-in model server used to repeat the same
 * beforeAll/afterAll/afterEach block, differing only in the person
 * tag and the adventure they seed. This helper registers those
 * hooks once -- call it inside the spec's `test.describe`, then read
 * the seeded people and ids from the returned state. `seedExtra`
 * runs after the shared playset and its two NPCs are inserted and
 * before the stand-in is leased, so a spec can add its own rows
 * without reordering the setup. The stand-in is the run's one shared
 * model server (ticket #1380, `e2e/standIn.ts`): nothing here
 * recreates a container.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 * The copy's name is fixed by the copy flow, so stale copies are
 * cleared first, and each test's copy (recorded in `state.copyId`)
 * is deleted after it.
 */

export interface FakeAssistantSpecState {
  config: StackConfig;
  creator: E2EPerson;
  playsetId: string;
  copyId: string;
  fake: FakeAssistantUpstream | null;
}

export interface FakeAssistantSpecOptions {
  /** The creator person's tag, unique to the calling spec. */
  personTag: string;
  /** The seeded adventure's name. */
  adventureName: string;
  /** Extra rows to seed after the shared playset and NPCs. */
  seedExtra?: (state: FakeAssistantSpecState) => Promise<void>;
}

export function fakeAssistantSpec(
  options: FakeAssistantSpecOptions
): FakeAssistantSpecState {
  const state: FakeAssistantSpecState = {
    config: undefined as unknown as StackConfig,
    creator: undefined as unknown as E2EPerson,
    playsetId: "",
    copyId: "",
    fake: null,
  };

  test.beforeAll(async () => {
    state.config = stackConfig();
    await adminClient(state.config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    state.creator = await createPerson(state.config, options.personTag);

    const playset = await state.creator.client
      .from("playsets")
      .insert({ name: options.adventureName, creator: state.creator.userId })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    state.playsetId = playset.data.id;

    for (const name of ["Harbour master Ilse", "Old Tam"]) {
      const npc = await state.creator.client.from("playset_npcs").insert({
        playset_id: state.playsetId,
        name,
        shared_with_players: false,
        image_filenames: [],
      });
      if (npc.error) {
        throw new Error(`e2e: could not insert the NPC: ${npc.error.message}`);
      }
    }

    if (options.seedExtra) {
      await options.seedExtra(state);
    }

    state.fake = await startStandIn(options.personTag);
  });

  test.afterAll(async () => {
    await state.fake?.close().catch(() => undefined);
    state.fake = null;
    if (state.playsetId) {
      await adminClient(state.config)
        .from("playsets")
        .delete()
        .eq("id", state.playsetId)
        .then(() => undefined, () => undefined);
    }
    await adminClient(state.config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged")
      .then(() => undefined, () => undefined);
    if (state.creator) {
      await deletePerson(state.config, state.creator.userId).catch(
        () => undefined
      );
    }
  });

  // Each ruleset test's copy goes afterwards (cascading to its
  // conversations), so the fixed copy name holds one copy at a time.
  test.afterEach(async () => {
    if (!state.copyId) {
      return;
    }
    const id = state.copyId;
    state.copyId = "";
    await adminClient(state.config)
      .from("rulesets")
      .delete()
      .eq("id", id)
      .then(
        () => undefined,
        () => undefined
      );
  });

  return state;
}
