import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
  personClient,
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

// Seam under test: marking menace on a world threat through the
// mark_threat_menace database function as signed-in people -- a world
// GM marking by rank (troublesome 12, dangerous 8, formidable 4,
// extreme 2, epic 1), an explicit tick count overriding the rank, the
// forty-tick cap achieving the goal in the same call, and a player, a
// stranger and a signed-out caller refused. They skip without a
// stack, like every other live test.
describe.skipIf(!config)("marking menace end to end", () => {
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

  /** A started world whose GM, a player member and a stranger are tracked. */
  async function setUpWorld(label: string) {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const playsetId = await insertPlaysetAs(creator, label, playsetIds);
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: label,
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");
    return { gm, player, stranger, worldId: started.worldId };
  }

  async function insertThreatAs(
    gm: LivePerson,
    worldId: string,
    row: { name: string; rank: string; menace_ticks?: number; status?: string }
  ): Promise<string> {
    const { data, error } = await gm.client
      .from("world_threats")
      .insert({ world_id: worldId, ...row })
      .select("id")
      .single();
    expect(error).toBeNull();
    if (!data) throw new Error("threat insert returned no row");
    return (data as { id: string }).id;
  }

  it("adds each rank's amount and lets given ticks override the rank", { timeout: 120000 }, async () => {
    const { gm, worldId } = await setUpWorld("Menace Ranks Campaign");

    const amounts: Array<[string, number]> = [
      ["troublesome", 12],
      ["dangerous", 8],
      ["formidable", 4],
      ["extreme", 2],
      ["epic", 1],
    ];
    for (const [rank, amount] of amounts) {
      const threatId = await insertThreatAs(gm, worldId, {
        name: `A ${rank} threat`,
        rank,
      });
      const marked = await gm.client.rpc("mark_threat_menace", {
        p_threat_id: threatId,
      });
      expect(marked.error).toBeNull();
      expect(marked.data).toEqual([{ menace_ticks: amount, status: "active" }]);
      const stored = await readAsAdmin(cfg, "world_threats", "id", threatId);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        menace_ticks: amount,
        status: "active",
      });
    }

    // A given tick count adds that many whatever the rank: an epic
    // threat marked with 3 gains 3, not the epic amount of 1.
    const epicId = await insertThreatAs(gm, worldId, {
      name: "An epic threat marked by hand",
      rank: "epic",
    });
    const byHand = await gm.client.rpc("mark_threat_menace", {
      p_threat_id: epicId,
      p_ticks: 3,
    });
    expect(byHand.error).toBeNull();
    expect(byHand.data).toEqual([{ menace_ticks: 3, status: "active" }]);
  });

  it("caps at forty with the goal achieved in the same call, and refuses players, strangers and signed-out callers", { timeout: 120000 }, async () => {
    const { gm, player, stranger, worldId } = await setUpWorld(
      "Menace Goal Campaign"
    );

    // A formidable threat at 38: its rank amount of 4 would overrun
    // the track, so the mark caps at 40 and achieves the goal.
    const threatId = await insertThreatAs(gm, worldId, {
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 38,
    });
    const filled = await gm.client.rpc("mark_threat_menace", {
      p_threat_id: threatId,
    });
    expect(filled.error).toBeNull();
    expect(filled.data).toEqual([
      { menace_ticks: 40, status: "goal_achieved" },
    ]);
    // The stored row is never full and still active.
    const stored = await readAsAdmin(cfg, "world_threats", "id", threatId);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      menace_ticks: 40,
      status: "goal_achieved",
    });

    // Filling a defeated threat's track caps its ticks but never
    // overwrites the defeat with the goal achieved.
    const defeatedId = await insertThreatAs(gm, worldId, {
      name: "The Ember Court, already beaten",
      rank: "formidable",
      menace_ticks: 38,
      status: "defeated",
    });
    const defeatedMarked = await gm.client.rpc("mark_threat_menace", {
      p_threat_id: defeatedId,
    });
    expect(defeatedMarked.error).toBeNull();
    expect(defeatedMarked.data).toEqual([
      { menace_ticks: 40, status: "defeated" },
    ]);

    // A player in the campaign and a stranger are both refused, and
    // the threat is unchanged by either attempt.
    const waitingId = await insertThreatAs(gm, worldId, {
      name: "The Pale Auditor",
      rank: "dangerous",
    });
    for (const caller of [player, stranger]) {
      const refused = await caller.client.rpc("mark_threat_menace", {
        p_threat_id: waitingId,
      });
      expect(refused.data).toBeNull();
      expect(refused.error?.code).toBe("42501");
    }
    const anon = await personClient(cfg).rpc("mark_threat_menace", {
      p_threat_id: waitingId,
    });
    expect(anon.data).toBeNull();
    expect(anon.error).not.toBeNull();
    const unchanged = await readAsAdmin(cfg, "world_threats", "id", waitingId);
    expect(unchanged).toHaveLength(1);
    expect(unchanged[0]).toMatchObject({
      menace_ticks: 0,
      status: "active",
    });

    // Negative ticks are refused as a bad shape (undoing is later)
    // and write nothing either.
    const undone = await gm.client.rpc("mark_threat_menace", {
      p_threat_id: waitingId,
      p_ticks: -1,
    });
    expect(undone.data).toBeNull();
    expect(undone.error?.code).toBe("23514");
    const stillUnchanged = await readAsAdmin(
      cfg,
      "world_threats",
      "id",
      waitingId
    );
    expect(stillUnchanged[0]).toMatchObject({
      menace_ticks: 0,
      status: "active",
    });
  });
});
