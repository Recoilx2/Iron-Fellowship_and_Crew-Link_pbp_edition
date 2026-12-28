import { afterEach, describe, expect, it } from "vitest";

import {
  createPlaysetPlotStep,
  deletePlaysetPlotStep,
  listPlaysetPlotSteps,
  reorderPlaysetPlotSteps,
  updatePlaysetPlotStep,
} from "api-calls/playsets/playsetPlotSteps";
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

// Seam under test: the playset plot steps table and its API calls
// (#367). The creator writes and reads plot steps (title, summary,
// GM-only details, story order, done flag) and reorders them keeping
// every step; another signed-in user -- here a GM of a campaign
// elsewhere -- reads none of them. Deleting a plot step removes its
// row.
describe.skipIf(!config)("playset plot steps table", () => {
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

  it("lets the creator write and read plot steps, and another user read none", { timeout: 60000 }, async () => {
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
      "Plot Steps Playset",
      playsetIds
    );

    await signSingletonInAs(creator);
    const first = await createPlaysetPlotStep({
      playsetId,
      title: "The tide floods",
      summary: "Water takes the lower streets.",
      details: "Miri knows a way up to the lighthouse.",
      sortOrder: 0,
    });
    expect(first).toMatchObject({
      playset_id: playsetId,
      title: "The tide floods",
      summary: "Water takes the lower streets.",
      details: "Miri knows a way up to the lighthouse.",
      sort_order: 0,
      done: false,
    });

    const second = await createPlaysetPlotStep({
      playsetId,
      title: "The lights go out",
      summary: "The harbour darkens.",
      sortOrder: 1,
    });
    const third = await createPlaysetPlotStep({
      playsetId,
      title: "Miri's confession",
      summary: "She was once a pirate.",
      sortOrder: 2,
    });

    // Reordering keeps every step and changes only positions: the
    // third step moves to first.
    await reorderPlaysetPlotSteps({
      playsetId,
      orderedPlotStepIds: [third.id, first.id, second.id],
    });
    const listed = await listPlaysetPlotSteps({ playsetId });
    expect(listed.map((step) => step.title)).toEqual([
      "Miri's confession",
      "The tide floods",
      "The lights go out",
    ]);
    expect(listed.map((step) => step.sort_order)).toEqual([0, 1, 2]);

    const ticked = await updatePlaysetPlotStep({
      plotStepId: first.id,
      done: true,
    });
    expect(ticked.done).toBe(true);

    // Another signed-in user (a GM elsewhere) reads none of the
    // steps, directly or through the API.
    const { data, error } = await outsider.client
      .from("playset_plot_steps")
      .select("*")
      .eq("id", first.id);
    expect(error).toBeNull();
    expect(data ?? []).toEqual([]);

    await signSingletonInAs(outsider);
    expect(await listPlaysetPlotSteps({ playsetId })).toEqual([]);
    await expect(
      createPlaysetPlotStep({
        playsetId,
        title: "Outsider step",
        sortOrder: 3,
      })
    ).rejects.toThrow();
    await expect(
      updatePlaysetPlotStep({ plotStepId: first.id, done: false })
    ).rejects.toThrow();
    await expect(
      reorderPlaysetPlotSteps({
        playsetId,
        orderedPlotStepIds: [third.id, first.id, second.id],
      })
    ).rejects.toThrow();
    await expect(
      deletePlaysetPlotStep({ plotStepId: first.id })
    ).rejects.toThrow();
    expect(
      await readAsAdmin(cfg, "playset_plot_steps", "id", first.id)
    ).toHaveLength(1);
  });

  it("deleting a plot step removes its row", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Plot Steps Playset",
      playsetIds
    );

    await signSingletonInAs(creator);
    const step = await createPlaysetPlotStep({
      playsetId,
      title: "Doomed step",
      summary: "This step will not survive.",
    });

    await deletePlaysetPlotStep({ plotStepId: step.id });

    expect(
      await readAsAdmin(cfg, "playset_plot_steps", "id", step.id)
    ).toEqual([]);
  });

  it("accepts an empty reorder for a playset with no plot steps (#988)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Empty Steps Playset",
      playsetIds
    );

    await signSingletonInAs(creator);
    await expect(
      reorderPlaysetPlotSteps({ playsetId, orderedPlotStepIds: [] })
    ).resolves.toBeUndefined();

    // An empty order on a playset holding a step still refuses.
    const step = await createPlaysetPlotStep({
      playsetId,
      title: "The only step",
      summary: "One step stands here.",
    });
    await expect(
      reorderPlaysetPlotSteps({ playsetId, orderedPlotStepIds: [] })
    ).rejects.toThrow();
    await expect(
      reorderPlaysetPlotSteps({ playsetId, orderedPlotStepIds: [step.id] })
    ).resolves.toBeUndefined();
  });
});
