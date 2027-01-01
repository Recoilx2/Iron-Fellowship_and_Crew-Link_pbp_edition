/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";

import { savePlaysetThreat } from "api-calls/playsets/savePlaysetThreat";
import { listPlaysetThreats } from "api-calls/playsets/listPlaysetThreats";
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
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Saving an adventure threat by hand through the client call (#840,
// spec #708, user stories 3 and 20): the singleton client is signed in
// as the person acting, as in the app, and every outcome is read back
// with the service key. One creator-only database function writes the
// threat and its GM details in one call under the id the form chose,
// so saving again with that id updates the one threat and its one GM
// details row rather than adding copies, and anyone but the adventure's
// creator is refused with nothing written. A threat's pictures and its
// place in the adventure's order are not this call's: an edit leaves
// them as they are.
describe.skipIf(!config)("saving an adventure threat by hand (#840)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpPeople() {
    const creator = await createPerson(cfg, "creator");
    const other = await createPerson(cfg, "other");
    people.push(creator, other);
    return { creator, other };
  }

  const drownedChoir = (id: string) => ({
    id,
    name: "The Drowned Choir",
    rank: "formidable",
    menaceTicks: 4,
    description: "A choir under the tide, singing the bell awake.",
    sharedWithPlayers: false,
    goal: "Ring the bell at the spring tide",
    whenFull: "The sea takes the high town too.",
    notes: "It answers to the drowned abbot.",
  });

  async function expectRefusal(
    params: Parameters<typeof savePlaysetThreat>[0],
    message: RegExp
  ): Promise<void> {
    let caught: unknown;
    try {
      await savePlaysetThreat(params);
    } catch (error) {
      caught = error;
    }
    expect(caught, `expected a refusal matching ${message}`).toBeTruthy();
    expect((caught as { message?: unknown }).message).toMatch(message);
  }

  it("writes the threat and its GM details in one call, keeps one of each on a repeat save by id, and leaves the pictures and order alone", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(creator, "Threat Save Adventure", playsetIds);
    await signSingletonInAs(creator);

    const threatId = crypto.randomUUID();
    const saved = await savePlaysetThreat({
      playsetId,
      threat: drownedChoir(threatId),
    });
    expect(saved).toEqual({ threatId });

    const threats = await readAsAdmin(cfg, "playset_threats", "playset_id", playsetId);
    expect(threats).toHaveLength(1);
    expect(threats[0]).toMatchObject({
      id: threatId,
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 4,
      description: "A choir under the tide, singing the bell awake.",
      shared_with_players: false,
      picture_ids: [],
    });
    const details = await readAsAdmin(
      cfg,
      "playset_threat_gm_details",
      "threat_id",
      threatId
    );
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({
      goal: "Ring the bell at the spring tide",
      when_full: "The sea takes the high town too.",
      notes: "It answers to the drowned abbot.",
    });

    // Pictures and the order arrive later (the library picker's and
    // the adventure's own writing); the save must carry both through
    // an edit untouched.
    const { error: stagedError } = await creator.client
      .from("playset_threats")
      .update({
        picture_ids: [],
        sort_order: 7,
      })
      .eq("id", threatId);
    if (stagedError) throw stagedError;

    // A second threat sorts after this one.
    const secondId = crypto.randomUUID();
    await savePlaysetThreat({
      playsetId,
      threat: { ...drownedChoir(secondId), name: "Orrin's debt", menaceTicks: 0 },
    });
    const both = await readAsAdmin(cfg, "playset_threats", "playset_id", playsetId);
    expect(both).toHaveLength(2);
    expect(
      both.find((row) => row.id === secondId)?.sort_order
    ).toBeGreaterThan(both.find((row) => row.id === threatId)?.sort_order);

    // A repeat save by the same id updates that one threat and its one
    // GM details row: still one of each, with the new values, and its
    // pictures and order as they were.
    await savePlaysetThreat({
      playsetId,
      threat: {
        ...drownedChoir(threatId),
        name: "The Drowned Choir of the Deep",
        menaceTicks: 40,
        sharedWithPlayers: true,
        goal: "Ring every bell at the spring tide",
        whenFull: "",
      },
    });

    const afterRepeat = (await readAsAdmin(
      cfg,
      "playset_threats",
      "playset_id",
      playsetId
    )).filter((row) => row.id === threatId);
    expect(afterRepeat).toHaveLength(1);
    expect(afterRepeat[0]).toMatchObject({
      name: "The Drowned Choir of the Deep",
      rank: "formidable",
      menace_ticks: 40,
      shared_with_players: true,
      picture_ids: [],
      sort_order: 7,
    });
    const detailsAfterRepeat = await readAsAdmin(
      cfg,
      "playset_threat_gm_details",
      "threat_id",
      threatId
    );
    expect(detailsAfterRepeat).toHaveLength(1);
    expect(detailsAfterRepeat[0]).toMatchObject({
      goal: "Ring every bell at the spring tide",
      // A blank GM detail is stored empty.
      when_full: null,
      notes: "It answers to the drowned abbot.",
    });
  });

  it("refuses anyone but the adventure's creator, writing nothing", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const playsetId = await insertPlaysetAs(creator, "Threat Refusal Adventure", playsetIds);
    // The same creator's second adventure: an id of the first one is
    // not that adventure's to take either.
    const secondOwnPlaysetId = await insertPlaysetAs(
      creator,
      "Second Threat Adventure",
      playsetIds
    );

    await signSingletonInAs(creator);
    const threatId = crypto.randomUUID();
    await savePlaysetThreat({ playsetId, threat: drownedChoir(threatId) });

    // Another signed-in user, saving a new threat into that adventure.
    await signSingletonInAs(other);
    await expectRefusal(
      { playsetId, threat: drownedChoir(crypto.randomUUID()) },
      /only the playset creator/i
    );
    // And saving over the creator's threat by its id.
    await expectRefusal(
      { playsetId, threat: { ...drownedChoir(threatId), name: "Taken over" } },
      /only the playset creator/i
    );

    const threats = await readAsAdmin(cfg, "playset_threats", "playset_id", playsetId);
    expect(threats).toHaveLength(1);
    expect(threats[0]).toMatchObject({
      id: threatId,
      name: "The Drowned Choir",
      playset_id: playsetId,
    });

    // A threat keeps the adventure its id was first saved under: the
    // creator cannot save it into another of their own adventures.
    await signSingletonInAs(creator);
    await expectRefusal(
      { playsetId: secondOwnPlaysetId, threat: drownedChoir(threatId) },
      /another playset/i
    );
    expect(
      await readAsAdmin(cfg, "playset_threats", "playset_id", secondOwnPlaysetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_threats", "id", threatId)
    ).toHaveLength(1);
  });

  it("refuses a threat shape it cannot write, writing nothing", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(creator, "Threat Shape Adventure", playsetIds);
    await signSingletonInAs(creator);

    await expectRefusal(
      { playsetId, threat: { ...drownedChoir(crypto.randomUUID()), name: "  " } },
      /needs a name/i
    );
    await expectRefusal(
      {
        playsetId,
        threat: { ...drownedChoir(crypto.randomUUID()), rank: "cosmic" },
      },
      /unknown threat rank/i
    );
    await expectRefusal(
      {
        playsetId,
        threat: { ...drownedChoir(crypto.randomUUID()), menaceTicks: 41 },
      },
      /menace/i
    );

    expect(
      await readAsAdmin(cfg, "playset_threats", "playset_id", playsetId)
    ).toEqual([]);
  });

  it("reads back this adventure's threats in order with their GM details, for its creator alone", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const playsetId = await insertPlaysetAs(creator, "Threat List Adventure", playsetIds);
    const strangerPlaysetId = await insertPlaysetAs(
      other,
      "Stranger Threat Adventure",
      playsetIds
    );
    await signSingletonInAs(creator);

    const choirId = crypto.randomUUID();
    await savePlaysetThreat({ playsetId, threat: drownedChoir(choirId) });
    const debtId = crypto.randomUUID();
    await savePlaysetThreat({
      playsetId,
      threat: {
        ...drownedChoir(debtId),
        name: "Orrin's debt",
        rank: "dangerous",
        menaceTicks: 0,
        whenFull: "",
        notes: "",
      },
    });
    // A threat of somebody else's adventure the reader must not see.
    await signSingletonInAs(other);
    const strangerThreatId = crypto.randomUUID();
    await savePlaysetThreat({
      playsetId: strangerPlaysetId,
      threat: { ...drownedChoir(strangerThreatId), name: "The Ember Court" },
    });

    // The creator reads this adventure's threats, in its order, each
    // with its GM details; another adventure's threat is not among
    // them.
    await signSingletonInAs(creator);
    const views = await listPlaysetThreats({ playsetId });
    expect(views.map((view) => view.threat.id)).toEqual([choirId, debtId]);
    expect(views[0].threat).toMatchObject({
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 4,
      shared_with_players: false,
    });
    expect(views[0].gmDetails).toMatchObject({
      goal: "Ring the bell at the spring tide",
      when_full: "The sea takes the high town too.",
      notes: "It answers to the drowned abbot.",
    });
    // A GM detail saved blank is absent rather than an empty string.
    expect(views[1].gmDetails).toMatchObject({
      goal: "Ring the bell at the spring tide",
      when_full: null,
      notes: null,
    });

    // Anyone else reads an empty list: the threats are the creator's.
    await signSingletonInAs(other);
    expect(await listPlaysetThreats({ playsetId })).toEqual([]);
    // And their own adventure's list holds only their threat.
    expect(
      (await listPlaysetThreats({ playsetId: strangerPlaysetId })).map(
        (view) => view.threat.name
      )
    ).toEqual(["The Ember Court"]);
  });
});
