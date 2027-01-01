import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: a campaign's world records the adventure
// (playset) it started from (#811, spec #708). Starting a campaign
// from a playset links the new world to that playset; no client may
// set the link: the starting GM inserting a world with the link set,
// or updating their world's link, is refused, and a world made
// without an adventure has no link. Later tickets read through the
// link; here only who may write it is proved.
describe.skipIf(!config)("a world's playset link", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (worldIds.length > 0) {
      await adminClient(cfg).from("worlds").delete().in("id", worldIds);
      worldIds = [];
    }
    if (campaignIds.length > 0) {
      await adminClient(cfg)
        .from("campaigns")
        .delete()
        .in("id", campaignIds);
      campaignIds = [];
    }
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  it("links the started world to its playset and refuses the GM setting or changing the link themselves", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Linked Harbour Playset",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Other Harbour Playset",
      playsetIds
    );
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);

    await signSingletonInAs(gm);
    const result = await startFromPlayset({
      playsetId,
      campaignName: "Linked Harbour Campaign",
      campaignType: CampaignType.Guided,
    });
    campaignIds.push(result.campaignId);
    worldIds.push(result.worldId);

    // Starting links the world to the adventure it started from.
    const worlds = await readAsAdmin(cfg, "worlds", "id", result.worldId);
    expect(worlds).toHaveLength(1);
    expect(worlds[0].playset_id).toBe(playsetId);

    // The world's own GM may not insert a world with the link set:
    // pointing a world at another adventure would let them read its
    // book, so the database refuses the insert outright.
    const { error: insertError } = await gm.client
      .from("worlds")
      .insert({
        name: "Forged Link World",
        setting_key: "ironlands",
        owner_ids: [gm.userId],
        playset_id: otherPlaysetId,
      })
      .select("id")
      .single();
    expect(insertError?.code).toBe("42501");

    // Nor may they update their world's link, to another playset or
    // away altogether.
    const { error: moveError } = await gm.client
      .from("worlds")
      .update({ playset_id: otherPlaysetId })
      .eq("id", result.worldId);
    expect(moveError?.code).toBe("42501");
    const { error: clearError } = await gm.client
      .from("worlds")
      .update({ playset_id: null })
      .eq("id", result.worldId);
    expect(clearError?.code).toBe("42501");

    const unchanged = await readAsAdmin(cfg, "worlds", "id", result.worldId);
    expect(unchanged[0].playset_id).toBe(playsetId);
  });

  it("leaves a world made without an adventure with no link", { timeout: 60000 }, async () => {
    const gm = track(await createPerson(cfg, "world-owner"));

    // The id is generated here and the insert asks for no RETURNING:
    // the worlds SELECT policy cannot see a just-inserted row in the
    // same statement, so insert-then-select always fails RLS (#74,
    // as in createWorld). The link is read back as the service key.
    const worldId = crypto.randomUUID();
    worldIds.push(worldId);
    const { error } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "Unlinked World",
      setting_key: "ironlands",
      owner_ids: [gm.userId],
    });
    expect(error).toBeNull();
    const worlds = await readAsAdmin(cfg, "worlds", "id", worldId);
    expect(worlds).toHaveLength(1);
    expect(worlds[0].playset_id).toBeNull();
  });
});
