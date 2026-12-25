import { afterEach, describe, expect, it } from "vitest";

import {
  createPlaysetRandomTable,
  deletePlaysetRandomTable,
  listPlaysetRandomTables,
  updatePlaysetRandomTable,
} from "api-calls/playsets/playsetRandomTables";
import {
  adminClient,
  createPerson,
  deletePerson,
  ensureCampaign,
  grantMembership,
  liveStackConfig,
  randomCampaignId,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: the playset random tables table and its API calls
// (#366). The creator writes and reads random tables (name, sharing
// flag, die size, rows as a JSON array); another signed-in user --
// here a GM of a campaign elsewhere -- reads none of them. Deleting a
// random table removes its row.
describe.skipIf(!config)("playset random tables table", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];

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
    if (campaignIds.length > 0) {
      await adminClient(cfg)
        .from("campaigns")
        .delete()
        .in("id", campaignIds);
      campaignIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  it("lets the creator write and read random tables, and another user read none", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider-gm"));
    // The outsider is a GM of a campaign elsewhere: still not this
    // playset's creator, so none of its content reaches them.
    const campaignId = randomCampaignId();
    campaignIds.push(campaignId);
    await ensureCampaign(cfg, campaignId, "Outsider campaign");
    await grantMembership(cfg, campaignId, outsider.userId, "gm");

    const playsetId = await insertPlaysetAs(
      creator,
      "Random Tables Playset",
      playsetIds
    );

    await signSingletonInAs(creator);
    const weather = await createPlaysetRandomTable({
      playsetId,
      name: "Weather",
      sharedWithPlayers: false,
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
    expect(weather).toMatchObject({
      playset_id: playsetId,
      name: "Weather",
      shared_with_players: false,
      die_size: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });

    // No die size set: the table stands as a d100.
    const omens = await createPlaysetRandomTable({
      playsetId,
      name: "Omens",
      rows: [{ low: 1, high: 100, result: "Something" }],
    });
    expect(omens.die_size).toBeNull();

    const renamed = await updatePlaysetRandomTable({
      randomTableId: weather.id,
      name: "Harbour Weather",
      sharedWithPlayers: true,
      dieSize: 6,
      rows: [
        { low: 1, high: 6, result: "Sea air" },
      ],
    });
    expect(renamed).toMatchObject({
      name: "Harbour Weather",
      shared_with_players: true,
      rows: [{ low: 1, high: 6, result: "Sea air" }],
    });

    const listed = await listPlaysetRandomTables({ playsetId });
    expect(listed.map((table) => table.name)).toEqual([
      "Harbour Weather",
      "Omens",
    ]);
    expect(listed[0].rows).toEqual([{ low: 1, high: 6, result: "Sea air" }]);

    // Another signed-in user (a GM elsewhere) reads none of the table,
    // directly or through the API.
    const { data, error } = await outsider.client
      .from("playset_random_tables")
      .select("*")
      .eq("id", weather.id);
    expect(error).toBeNull();
    expect(data ?? []).toEqual([]);

    await signSingletonInAs(outsider);
    expect(await listPlaysetRandomTables({ playsetId })).toEqual([]);
    await expect(
      createPlaysetRandomTable({
        playsetId,
        name: "Outsider Weather",
        dieSize: 6,
        rows: [{ low: 1, high: 6, result: "Calm" }],
      })
    ).rejects.toThrow();
    await expect(
      updatePlaysetRandomTable({
        randomTableId: weather.id,
        name: "Taken Over",
      })
    ).rejects.toThrow();
    await expect(
      deletePlaysetRandomTable({ randomTableId: weather.id })
    ).rejects.toThrow();
    expect(
      await readAsAdmin(cfg, "playset_random_tables", "id", weather.id)
    ).toHaveLength(1);
  });

  it("deleting a random table removes its row", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Random Tables Playset",
      playsetIds
    );

    await signSingletonInAs(creator);
    const table = await createPlaysetRandomTable({
      playsetId,
      name: "Doomed Table",
      dieSize: 6,
      rows: [{ low: 1, high: 6, result: "Once" }],
    });

    await deletePlaysetRandomTable({ randomTableId: table.id });

    expect(
      await readAsAdmin(cfg, "playset_random_tables", "id", table.id)
    ).toEqual([]);
  });
});
