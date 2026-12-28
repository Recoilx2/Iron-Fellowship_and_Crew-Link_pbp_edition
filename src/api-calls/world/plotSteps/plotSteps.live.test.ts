import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import {
  createPerson,
  deletePerson,
  liveStackConfig,
  waitFor,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { updateCampaignWorld } from "api-calls/campaign/updateCampaignWorld";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { createWorld } from "api-calls/world/createWorld";
import { deleteWorld } from "api-calls/world/deleteWorld";
import { createPlotStep } from "api-calls/world/plotSteps/createPlotStep";
import { listenToPlotSteps } from "api-calls/world/plotSteps/listenToPlotSteps";
import { reorderPlotSteps } from "api-calls/world/plotSteps/reorderPlotSteps";
import { updatePlotStep } from "api-calls/world/plotSteps/updatePlotStep";
import type { PlotStep } from "types/PlotStep.type";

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

describe.skipIf(!config)("world plot steps end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  const unsubscribes: Array<() => void> = [];

  afterEach(async () => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  /** Owner creates a world; the campaign GM links it and the player joins. */
  async function setUpLinkedWorld(): Promise<{
    owner: LivePerson;
    campaignGM: LivePerson;
    player: LivePerson;
    outsider: LivePerson;
    worldId: string;
    campaignId: string;
  }> {
    const owner = await createPerson(cfg, "owner");
    const campaignGM = await createPerson(cfg, "campaignGM");
    const player = await createPerson(cfg, "player");
    const outsider = await createPerson(cfg, "outsider");
    people.push(owner, campaignGM, player, outsider);

    await signInAs(owner);
    const worldId = await createWorld({ name: "Plot steps world" });
    await signOut();
    await signInAs(campaignGM);
    const campaignId = await createCampaign({
      uid: campaignGM.userId,
      campaignName: "Plot steps campaign",
      campaignType: CampaignType.Coop,
    });
    await updateCampaignWorld({ campaignId, gmIds: [], worldId });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { owner, campaignGM, player, outsider, worldId, campaignId };
  }

  it("lets world GMs tick and reorder plot steps while players read none", { timeout: 120000 }, async () => {
    const { owner, campaignGM, player, outsider, worldId } =
      await setUpLinkedWorld();

    // The owner stocks three steps in story order.
    await signInAs(owner);
    const firstId = await createPlotStep({
      worldId,
      step: {
        title: "The bell tolls",
        summary: "The harbor bell rings at noon.",
        details: "The ferryman knows whose funeral it is.",
        sortOrder: 10,
      },
    });
    const secondId = await createPlotStep({
      worldId,
      step: {
        title: "The harbor burns",
        summary: "Fire takes the ropewalk.",
        sortOrder: 20,
      },
    });
    const thirdId = await createPlotStep({
      worldId,
      step: { title: "The fleet sails", sortOrder: 30 },
    });

    // The campaign GM (never a world owner) follows the steps live,
    // ticks the first one done and moves it after the second.
    await signOut();
    await signInAs(campaignGM);
    const streamed: Array<{ id: string; step: PlotStep }> = [];
    // Listener errors never throw here: the channel closes when the
    // singleton's identity later switches, and a throw from onError
    // escapes as an unhandled error that fails the whole run. The
    // row assertions below are the proof; a dead channel fails them
    // by timeout instead.
    const stopGMListener = listenToPlotSteps(
      worldId,
      (id, step) => {
        const entry = streamed.find((item) => item.id === id);
        if (entry) entry.step = step;
        else streamed.push({ id, step });
      },
      (id) => {
        const index = streamed.findIndex((item) => item.id === id);
        if (index >= 0) streamed.splice(index, 1);
      },
      () => {}
    );
    unsubscribes.push(stopGMListener);
    await waitFor(() => (streamed.length >= 3 ? streamed : null));
    expect(
      streamed
        .slice()
        .sort((a, b) => a.step.sortOrder - b.step.sortOrder)
        .map((entry) => entry.id)
    ).toEqual([firstId, secondId, thirdId]);

    await updatePlotStep({
      worldId,
      plotStepId: firstId,
      plotStep: { done: true },
    });
    await reorderPlotSteps({
      worldId,
      orderedPlotStepIds: [secondId, firstId, thirdId],
    });
    // Sub-10s waits prove the broadcast arrives live: the 10 s
    // reconcile alone cannot satisfy them.
    await waitFor(
      () =>
        streamed.find((entry) => entry.id === firstId)?.step.done &&
        streamed.find((entry) => entry.id === secondId)?.step.sortOrder ===
          streamed.find((entry) => entry.id === firstId)!.step.sortOrder - 1
          ? streamed
          : null,
      8000
    );
    // Stop listening before the singleton switches identity below:
    // a channel riding a mid-stream switch closes and reports it.
    stopGMListener();

    // The owner reads the same rows back: done tick and new order hold.
    const ownerRows = await owner.client
      .from("world_plot_steps")
      .select("id, title, done, sort_order")
      .eq("world_id", worldId)
      .order("sort_order", { ascending: true });
    expect(ownerRows.error).toBeNull();
    expect((ownerRows.data ?? []).map((row) => row.id)).toEqual([
      secondId,
      firstId,
      thirdId,
    ]);
    expect(
      (ownerRows.data ?? []).find((row) => row.id === firstId)?.done
    ).toBe(true);

    // The player in the linked campaign reads no rows, receives none
    // live, and cannot write.
    const playerRows = await player.client
      .from("world_plot_steps")
      .select("id, title, details")
      .eq("world_id", worldId);
    expect(playerRows.error).toBeNull();
    expect(playerRows.data ?? []).toEqual([]);
    const outsiderRows = await outsider.client
      .from("world_plot_steps")
      .select("id, title, details")
      .eq("world_id", worldId);
    expect(outsiderRows.error).toBeNull();
    expect(outsiderRows.data ?? []).toEqual([]);

    await signOut();
    await signInAs(player);
    await expect(
      updatePlotStep({
        worldId,
        plotStepId: secondId,
        plotStep: { done: true },
      })
    ).rejects.toBeTruthy();
    await expect(createPlotStep({ worldId })).rejects.toBeTruthy();
    await expect(
      reorderPlotSteps({ worldId, orderedPlotStepIds: [firstId, secondId] })
    ).rejects.toBeTruthy();

    // The write policies themselves, not just the API wrappers'
    // pre-reads: as the player, a direct update and delete match no
    // rows, and the rows are unchanged afterwards.
    const playerUpdate = await player.client
      .from("world_plot_steps")
      .update({ done: true })
      .eq("id", secondId)
      .select("id");
    expect(playerUpdate.error).toBeNull();
    expect(playerUpdate.data ?? []).toEqual([]);
    const playerDelete = await player.client
      .from("world_plot_steps")
      .delete()
      .eq("id", firstId)
      .select("id");
    expect(playerDelete.error).toBeNull();
    expect(playerDelete.data ?? []).toEqual([]);
    const unchanged = await owner.client
      .from("world_plot_steps")
      .select("id, done, sort_order")
      .eq("world_id", worldId)
      .order("sort_order", { ascending: true });
    expect(unchanged.error).toBeNull();
    expect((unchanged.data ?? []).map((row) => row.id)).toEqual([
      secondId,
      firstId,
      thirdId,
    ]);
    expect(
      (unchanged.data ?? []).find((row) => row.id === secondId)?.done
    ).toBe(false);
    expect(
      (unchanged.data ?? []).find((row) => row.id === firstId)?.done
    ).toBe(true);

    // Positive control: a campaign GM's listener hears a live
    // insert and a live delete on the GM broadcast topics.
    await signOut();
    await signInAs(campaignGM);
    const gmHeard: string[] = [];
    const gmRemoved: string[] = [];
    const stopLiveGMListener = listenToPlotSteps(
      worldId,
      (id) => gmHeard.push(id),
      (id) => gmRemoved.push(id),
      () => {}
    );
    unsubscribes.push(stopLiveGMListener);
    await waitFor(() => (gmHeard.length >= 3 ? gmHeard : null));
    const liveInsert = await owner.client
      .from("world_plot_steps")
      .insert({
        world_id: worldId,
        title: "A step only GMs hear about",
        summary: "",
        details: "",
        sort_order: 40,
      })
      .select("id")
      .single();
    expect(liveInsert.error).toBeNull();
    if (!liveInsert.data) throw new Error("live insert returned no row");
    const liveId = liveInsert.data.id;
    await waitFor(() => (gmHeard.includes(liveId) ? gmHeard : null), 8000);
    const liveDelete = await owner.client
      .from("world_plot_steps")
      .delete()
      .eq("id", liveId);
    expect(liveDelete.error).toBeNull();
    await waitFor(() => (gmRemoved.includes(liveId) ? gmRemoved : null), 8000);
    stopLiveGMListener();

    // The player's listener never sees a step the owner adds and
    // deletes live -- not the row, not even the deleted row's id.
    // The probe waits for the listener's first successful read, which
    // lands only once its topic join has succeeded or been refused
    // (#685); the fixed two-second sleep it replaces could let the
    // insert land before the player's listener had even joined, so the
    // test could pass without proving anything.
    await signOut();
    await signInAs(player);
    const heard: string[] = [];
    const removed: string[] = [];
    let fetched = false;
    const stopPlayerListener = listenToPlotSteps(
      worldId,
      (id) => heard.push(id),
      (id) => removed.push(id),
      () => {},
      () => {
        fetched = true;
      }
    );
    unsubscribes.push(stopPlayerListener);
    await waitFor(() => (fetched ? true : null));
    const playerProbeInsert = await owner.client
      .from("world_plot_steps")
      .insert({
        world_id: worldId,
        title: "A step players must never hear about",
        summary: "",
        details: "",
        sort_order: 50,
      })
      .select("id")
      .single();
    expect(playerProbeInsert.error).toBeNull();
    if (!playerProbeInsert.data)
      throw new Error("player-probe insert returned no row");
    const playerProbeDelete = await owner.client
      .from("world_plot_steps")
      .delete()
      .eq("id", playerProbeInsert.data.id);
    expect(playerProbeDelete.error).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(heard).toEqual([]);
    expect(removed).toEqual([]);
    stopPlayerListener();

    // Cleanup: the owner deletes the world; the steps cascade away.
    await signOut();
    await signInAs(owner);
    await deleteWorld(worldId);
    const gone = await owner.client
      .from("world_plot_steps")
      .select("id")
      .eq("world_id", worldId);
    expect(gone.error).toBeNull();
    expect(gone.data ?? []).toEqual([]);
  });

  it("accepts an empty reorder for a world with no plot steps (#988)", { timeout: 90000 }, async () => {
    const { owner, worldId } = await setUpLinkedWorld();

    // No steps stand in the world, so an empty order names every
    // step there is: it passes and moves nothing.
    await signInAs(owner);
    await expect(
      reorderPlotSteps({ worldId, orderedPlotStepIds: [] })
    ).resolves.toBeUndefined();

    // An empty order on a world holding a step still refuses: the
    // reorder must name every step exactly once.
    const stepId = await createPlotStep({
      worldId,
      step: { title: "The only step", sortOrder: 0 },
    });
    await expect(
      reorderPlotSteps({ worldId, orderedPlotStepIds: [] })
    ).rejects.toBeTruthy();
    await expect(
      reorderPlotSteps({ worldId, orderedPlotStepIds: [stepId] })
    ).resolves.toBeUndefined();

    await deleteWorld(worldId);
  });
});
