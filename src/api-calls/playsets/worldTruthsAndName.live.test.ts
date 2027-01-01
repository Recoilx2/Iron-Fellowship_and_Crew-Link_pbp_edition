import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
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
  insertPlaysetAs,
  readAsAdmin,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: a started campaign's world takes the campaign's
// name and shows setting truths only when the adventure uses them
// (#812, spec #708). Starting "Saltmere Nights" from "The Drowned
// Bell" makes a world named "Saltmere Nights" showing no truths
// while the adventure's switch is off (its default), and showing
// truths once the creator turns the switch on; a world made
// without an adventure keeps showing truths. The setting follows
// the campaign ruleset's family: Starforged, Starforged with
// Sundered Isles, a copy and a copy of a copy all start in the
// Forge, and Ironsworn in the Ironlands.
describe.skipIf(!config)("a started world's name and truths switch", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];
  let rulesetIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  const trackStart = <T extends { campaignId: string; worldId: string }>(
    result: T
  ) => {
    campaignIds.push(result.campaignId);
    worldIds.push(result.worldId);
    return result;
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
    if (rulesetIds.length > 0) {
      await adminClient(cfg).from("rulesets").delete().in("id", rulesetIds);
      rulesetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  // One user ruleset row, as a copy made in the app would land:
  // generated id, the given package in content, copied_from naming
  // the source row (#314).
  const insertRuleset = async (
    creator: LivePerson,
    name: string,
    content: Record<string, unknown>,
    copiedFrom: string | null
  ) => {
    const { data, error } = await adminClient(cfg)
      .from("rulesets")
      .insert({
        name,
        creator: creator.userId,
        source: "user",
        content,
        settings: {},
        copied_from: copiedFrom,
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    if (!data) throw new Error("ruleset insert returned no row");
    const id = (data as { id: string }).id;
    rulesetIds.push(id);
    return id;
  };

  const startedWorld = async (worldId: string) => {
    const worlds = await readAsAdmin(cfg, "worlds", "id", worldId);
    expect(worlds).toHaveLength(1);
    return worlds[0];
  };

  it("names the world after the campaign and copies the adventure's truths switch, off by default", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await insertPlaysetAs(
      creator,
      "The Drowned Bell",
      playsetIds
    );
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);

    // The adventure's switch is off by default, so the started
    // world shows no setting truths -- and takes the campaign's
    // name, not the adventure's.
    await signSingletonInAs(gm);
    const first = trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "Saltmere Nights",
        campaignType: CampaignType.Guided,
        rulesetId: "classic",
      })
    );
    const firstWorld = await startedWorld(first.worldId);
    expect(firstWorld.name).toBe("Saltmere Nights");
    expect(firstWorld.show_truths).toBe(false);
    expect(firstWorld.setting_key).toBe("ironlands");

    // The creator turns the adventure's switch on through the same
    // update the adventure page makes; the returned row reads it
    // back (#812).
    await signSingletonInAs(creator);
    const updated = await updatePlayset({
      playsetId,
      useSettingTruths: true,
    });
    expect(updated.use_setting_truths).toBe(true);

    // A campaign started now gets a world showing truths, under
    // its own campaign name; the first world is unchanged.
    await signSingletonInAs(gm);
    const second = trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "Saltmere Nights: Ashore",
        campaignType: CampaignType.Guided,
        rulesetId: "classic",
      })
    );
    const secondWorld = await startedWorld(second.worldId);
    expect(secondWorld.name).toBe("Saltmere Nights: Ashore");
    expect(secondWorld.show_truths).toBe(true);
    expect((await startedWorld(first.worldId)).show_truths).toBe(false);

    // A world made without an adventure keeps showing truths: the
    // column's default is on, and no insert here names it. The id
    // is generated and no RETURNING is asked for, as in
    // worldPlaysetLink.live.test.ts (#74).
    const soloWorldId = crypto.randomUUID();
    worldIds.push(soloWorldId);
    const { error } = await gm.client.from("worlds").insert({
      id: soloWorldId,
      name: "A World Of One's Own",
      setting_key: "ironlands",
      owner_ids: [gm.userId],
    });
    expect(error).toBeNull();
    expect((await startedWorld(soloWorldId)).show_truths).toBe(true);
  });

  it("starts Starforged, Sundered Isles, a copy and a copy of a copy in the Forge, and Ironsworn in the Ironlands", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await insertPlaysetAs(
      creator,
      "The Drowned Bell",
      playsetIds
    );
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);

    // A copy of Starforged: content still carries the source
    // package (#314, #684).
    const starforgedCopyId = await insertRuleset(
      creator,
      "Copy of Starforged",
      { _id: "starforged", title: "Starforged" },
      "starforged"
    );
    // A copy of that copy, saved by the builder under its own new
    // package id: only the copied_from chain still leads back to
    // Starforged (#812).
    const starforgedCopyOfCopyId = await insertRuleset(
      creator,
      "Saltmere Forge",
      { _id: "saltmere_forge", title: "Saltmere Forge" },
      starforgedCopyId
    );
    // Starforged with Sundered Isles: a ruleset row carrying the
    // expansion package, whose own ruleset field names Starforged.
    const sunderedId = await insertRuleset(
      creator,
      "Starforged: Sundered Isles",
      { _id: "sundered_isles", ruleset: "starforged", title: "Sundered Isles" },
      "starforged"
    );
    // The mirror image: a renamed copy of a copy of Ironsworn
    // stays in the Ironlands.
    const classicCopyId = await insertRuleset(
      creator,
      "Copy of Ironsworn",
      { _id: "classic", title: "Ironsworn" },
      "classic"
    );
    const classicCopyOfCopyId = await insertRuleset(
      creator,
      "Saltmere Iron",
      { _id: "saltmere_iron", title: "Saltmere Iron" },
      classicCopyId
    );

    const cases: Array<[string, string]> = [
      ["starforged", "the_forge"],
      [sunderedId, "the_forge"],
      [starforgedCopyId, "the_forge"],
      [starforgedCopyOfCopyId, "the_forge"],
      ["classic", "ironlands"],
      [classicCopyOfCopyId, "ironlands"],
    ];

    await signSingletonInAs(gm);
    for (const [index, [rulesetId, settingKey]] of cases.entries()) {
      const result = trackStart(
        await startFromPlayset({
          playsetId,
          campaignName: `Family Case ${index}`,
          campaignType: CampaignType.Guided,
          rulesetId,
        })
      );
      const world = await startedWorld(result.worldId);
      expect(world.setting_key).toBe(settingKey);
      expect(world.name).toBe(`Family Case ${index}`);
    }
  });
});
