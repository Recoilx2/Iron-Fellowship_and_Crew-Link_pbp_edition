import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createWorld } from "api-calls/world/createWorld";
import { createNPC } from "api-calls/world/npcs/createNPC";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

async function signInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

/**
 * Live database tests for the writes a GM assistant proposal makes
 * (ticket #412, spec #251): an auto-applied proposal writes through the
 * same call the Apply button uses — createNPC — under the GM's own
 * session, so the world's access rules stay the only gate. A world the GM
 * does not run refuses that call and gains no NPC, which is what makes an
 * auto apply safe to run without a click; a world they do run accepts it.
 *
 * These run against a real stack copy (supabase/tests/live.sh); with no
 * stack they skip, and that script fails on a skip.
 */
describe.skipIf(!config)("gm assistant proposal writes", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  const worldIds: string[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    const admin = adminClient(cfg);
    for (const worldId of worldIds.splice(0)) {
      await admin
        .from("worlds")
        .delete()
        .eq("id", worldId)
        .then(
          () => undefined,
          () => undefined
        );
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  /** A world one person owns, created through their own session. */
  async function worldOwnedBy(person: LivePerson, name: string): Promise<string> {
    await signOut().catch(() => {});
    await signInAs(person);
    const worldId = await createWorld({ name });
    worldIds.push(worldId);
    await signOut();
    return worldId;
  }

  it(
    "refuses the NPC create Apply uses for a world the GM does not run, and writes nothing there",
    { timeout: 120000 },
    async () => {
      const gm = await createPerson(cfg, "gm");
      const other = await createPerson(cfg, "other-gm");
      people.push(gm, other);

      const gmWorldId = await worldOwnedBy(gm, "The GM's own world");
      const otherWorldId = await worldOwnedBy(other, "Another GM's world");

      // The GM's own world accepts the call: the refusal below is about
      // access, not a broken call.
      await signInAs(gm);
      const npcName = "Mara Fenwick";
      const ownNpcId = await createNPC({
        worldId: gmWorldId,
        npc: { name: npcName, voice: "Low and unhurried." },
      });
      expect(ownNpcId).toBeTruthy();

      // Another GM's world, which no campaign this GM runs links: the
      // same call refuses, exactly as it would refuse them on the world
      // page.
      await expect(
        createNPC({
          worldId: otherWorldId,
          npc: { name: "Intruder", voice: "Uninvited." },
        })
      ).rejects.toThrow();

      // Nothing was written into that world: its owner reads no NPCs.
      await signOut();
      const { data: otherNpcs, error: readError } = await other.client
        .from("world_npcs")
        .select("id,name")
        .eq("world_id", otherWorldId);
      expect(readError).toBeNull();
      expect(otherNpcs ?? []).toEqual([]);

      // The GM's own world kept exactly the one NPC their own call made.
      await signInAs(gm);
      const { data: ownNpcs, error: ownError } = await getSupabaseClient()
        .from("world_npcs")
        .select("name,voice")
        .eq("world_id", gmWorldId);
      expect(ownError).toBeNull();
      expect(ownNpcs ?? []).toEqual([
        { name: npcName, voice: "Low and unhurried." },
      ]);
    }
  );
});
