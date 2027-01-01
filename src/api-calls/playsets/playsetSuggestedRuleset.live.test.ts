import { afterEach, describe, expect, it } from "vitest";

import { updatePlayset } from "api-calls/playsets/updatePlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: the playsets table's suggested_ruleset_id column
// and the updatePlayset call (#742). The creator writes it, every
// signed-in user reads it, another user's write is refused by the
// row rules, and deleting the suggested ruleset clears it
// (ON DELETE SET NULL).
describe.skipIf(!config)("playset suggested ruleset", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let rulesetIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    if (rulesetIds.length > 0) {
      await adminClient(cfg).from("rulesets").delete().in("id", rulesetIds);
      rulesetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function readRowAsAdmin(id: string) {
    const { data, error } = await adminClient(cfg)
      .from("playsets")
      .select("id,name,creator,suggested_ruleset_id")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async function createPlayset(creator: LivePerson, name: string) {
    const { data: inserted, error: insertError } = await creator.client
      .from("playsets")
      .insert({ name, creator: creator.userId })
      .select()
      .single();
    expect(insertError).toBeNull();
    playsetIds.push(inserted.id);
    // A new adventure is private to its creator (#828), so the
    // creator shares it before another signed-in user reads it.
    await shareAdventure(cfg, inserted.id);
    return inserted;
  }

  it("lets the creator suggest Starforged, every signed-in user read it, and refuses another user's write", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const reader = track(await createPerson(cfg, "reader"));

    const inserted = await createPlayset(creator, "The Drowned Coast");
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      suggested_ruleset_id: null,
    });

    // Another signed-in user reads no suggestion yet and cannot set
    // one, directly or through the API call the page uses.
    const readerRead = await reader.client
      .from("playsets")
      .select("suggested_ruleset_id")
      .eq("id", inserted.id)
      .maybeSingle();
    expect(readerRead.data).toMatchObject({ suggested_ruleset_id: null });

    const readerUpdate = await reader.client
      .from("playsets")
      .update({ suggested_ruleset_id: "starforged" })
      .eq("id", inserted.id)
      .select();
    expect(readerUpdate.data).toEqual([]);

    await signSingletonInAs(reader);
    await expect(
      updatePlayset({
        playsetId: inserted.id,
        suggestedRulesetId: "starforged",
      })
    ).rejects.toThrow(expect.objectContaining({ code: "PGRST116" }));
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      suggested_ruleset_id: null,
    });

    // The creator's suggestion lands through the API call, and
    // another signed-in user then reads it back.
    await signSingletonInAs(creator);
    const updated = await updatePlayset({
      playsetId: inserted.id,
      suggestedRulesetId: "starforged",
    });
    expect(updated.suggested_ruleset_id).toBe("starforged");
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      suggested_ruleset_id: "starforged",
    });

    const readerReadAfter = await reader.client
      .from("playsets")
      .select("suggested_ruleset_id")
      .eq("id", inserted.id)
      .maybeSingle();
    expect(readerReadAfter.data?.suggested_ruleset_id).toBe("starforged");
  });

  it("reads no suggestion after the suggested ruleset is deleted", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));

    const inserted = await createPlayset(creator, "Saltmere Coast");

    // The creator's own ruleset, suggested by the adventure.
    const { data: ruleset, error: rulesetError } = await creator.client
      .from("rulesets")
      .insert({
        name: "Saltmere rules",
        creator: creator.userId,
        source: "user",
        content: { _id: "saltmere", type: "ruleset" },
        settings: {},
      })
      .select()
      .single();
    expect(rulesetError).toBeNull();
    rulesetIds.push(ruleset.id);

    await signSingletonInAs(creator);
    const updated = await updatePlayset({
      playsetId: inserted.id,
      suggestedRulesetId: ruleset.id,
    });
    expect(updated.suggested_ruleset_id).toBe(ruleset.id);

    // Nothing uses the ruleset (no campaign plays by it), so its
    // creator deletes it; the adventure's suggestion clears to none.
    const deleted = await creator.client
      .from("rulesets")
      .delete()
      .eq("id", ruleset.id);
    expect(deleted.error).toBeNull();
    rulesetIds = rulesetIds.filter((id) => id !== ruleset.id);

    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      suggested_ruleset_id: null,
    });
  });
});
