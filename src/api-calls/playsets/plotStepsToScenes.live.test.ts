import { createHash } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  personClient,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  sha256CopyId,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

/** Inserts one row as the person; a refusal fails the test. */
async function insertRowAs(
  person: LivePerson,
  table: string,
  row: Record<string, unknown>
): Promise<string> {
  const { data, error } = await person.client
    .from(table)
    .insert(row)
    .select("id")
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error(`${table} insert returned no row`);
  return (data as { id: string }).id;
}

/**
 * The copy scope of an adventure (#821): an adventure's id is text,
 * so the conversion scopes its deterministic ids by the md5 uuid of
 * its namespaced id, recomputed here independently of Postgres.
 */
function playsetScopeId(playsetId: string): string {
  const hex = createHash("md5")
    .update(`playset:${playsetId}`, "utf8")
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Runs the service-role conversion wrapper as the service key. */
async function convertAsAdmin(cfg: LiveStackConfig) {
  const converted = await adminClient(cfg).rpc(
    "convert_plot_steps_to_scenes_for_tests"
  );
  expect(converted.error).toBeNull();
  return converted;
}

// Seam under test: the plot step conversion (#821) through the
// service-role wrapper on seeded steps -- an adventure's steps
// become scenes in a "Story" chapter added after its existing
// chapters (title to title, summary to intent, GM-only details to
// notes, deterministic ids), a world's done step becomes a done
// scene with no outcome and the rest upcoming, running the
// conversion again adds nothing while the plot step rows stay, and
// signed-in and signed-out callers cannot run the wrapper. They
// skip without a stack, like every other live test.
describe.skipIf(!config)("plot steps to scenes end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let worldIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    if (worldIds.length > 0) {
      await adminClient(cfg).from("worlds").delete().in("id", worldIds);
      worldIds = [];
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

  it("turns an adventure's three plot steps into three scenes in a Story chapter after its existing chapters, once only", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Plot Steps Playset",
      playsetIds
    );
    const scopeId = playsetScopeId(playsetId);

    await insertRowAs(creator, "playset_chapters", {
      playset_id: playsetId,
      title: "Arrival",
      summary: "The party reaches Saltmere.",
      sort_order: 10,
    });
    const firstStepId = await insertRowAs(creator, "playset_plot_steps", {
      playset_id: playsetId,
      title: "The bell tolls",
      summary: "The harbor bell rings at noon.",
      details: "The ferryman knows whose funeral it is.",
      sort_order: 10,
      done: true,
    });
    const secondStepId = await insertRowAs(creator, "playset_plot_steps", {
      playset_id: playsetId,
      title: "The harbor burns",
      summary: "Fire takes the ropewalk.",
      details: "The choir lit it to mark menace.",
      sort_order: 20,
    });
    const thirdStepId = await insertRowAs(creator, "playset_plot_steps", {
      playset_id: playsetId,
      title: "The fleet sails",
      summary: "The last ferry leaves at dusk.",
      details: "No one is aboard who was invited.",
      sort_order: 30,
    });

    // Neither a signed-in creator nor a signed-out caller may run
    // the conversion wrapper: only the service role may.
    const signedIn = await creator.client.rpc(
      "convert_plot_steps_to_scenes_for_tests"
    );
    expect(signedIn.error).not.toBeNull();
    const signedOut = await personClient(cfg).rpc(
      "convert_plot_steps_to_scenes_for_tests"
    );
    expect(signedOut.error).not.toBeNull();
    expect(
      await readAsAdmin(cfg, "playset_chapters", "playset_id", playsetId)
    ).toHaveLength(1);

    await convertAsAdmin(cfg);

    const storyChapterId = sha256CopyId(scopeId, "chapter", scopeId);
    const chapters = await readAsAdmin(
      cfg,
      "playset_chapters",
      "playset_id",
      playsetId
    );
    expect(chapters).toHaveLength(2);
    expect(chapters).toContainEqual(
      expect.objectContaining({
        id: storyChapterId,
        playset_id: playsetId,
        title: "Story",
        sort_order: 11,
      })
    );

    const scenes = await readAsAdmin(
      cfg,
      "playset_scenes",
      "playset_id",
      playsetId
    );
    const ordered = scenes
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order);
    expect(ordered).toEqual([
      expect.objectContaining({
        id: sha256CopyId(scopeId, "scene", firstStepId),
        playset_id: playsetId,
        chapter_id: storyChapterId,
        sort_order: 10,
        title: "The bell tolls",
        intent: "The harbor bell rings at noon.",
        notes: "The ferryman knows whose funeral it is.",
      }),
      expect.objectContaining({
        id: sha256CopyId(scopeId, "scene", secondStepId),
        chapter_id: storyChapterId,
        sort_order: 20,
        title: "The harbor burns",
        intent: "Fire takes the ropewalk.",
        notes: "The choir lit it to mark menace.",
      }),
      expect.objectContaining({
        id: sha256CopyId(scopeId, "scene", thirdStepId),
        chapter_id: storyChapterId,
        sort_order: 30,
        title: "The fleet sails",
        intent: "The last ferry leaves at dusk.",
        notes: "No one is aboard who was invited.",
      }),
    ]);

    // Running the conversion again adds nothing, and the plot
    // step table keeps every row.
    await convertAsAdmin(cfg);
    expect(
      await readAsAdmin(cfg, "playset_chapters", "playset_id", playsetId)
    ).toHaveLength(2);
    expect(
      await readAsAdmin(cfg, "playset_scenes", "playset_id", playsetId)
    ).toHaveLength(3);
    expect(
      await readAsAdmin(cfg, "playset_plot_steps", "playset_id", playsetId)
    ).toHaveLength(3);
  });

  it("turns a world's done plot step into a done scene with no outcome and the other upcoming, once only", { timeout: 120000 }, async () => {
    const owner = track(await createPerson(cfg, "owner"));
    const world = await adminClient(cfg)
      .from("worlds")
      .insert({ name: "Plot steps world", owner_ids: [owner.userId] })
      .select("id")
      .single();
    expect(world.error).toBeNull();
    if (!world.data) throw new Error("world insert returned no row");
    const worldId = (world.data as { id: string }).id;
    worldIds.push(worldId);

    const doneStepId = await insertRowAs(owner, "world_plot_steps", {
      world_id: worldId,
      title: "The bell tolls",
      summary: "The harbor bell rings at noon.",
      details: "The ferryman knows whose funeral it is.",
      sort_order: 10,
      done: true,
    });
    const upcomingStepId = await insertRowAs(owner, "world_plot_steps", {
      world_id: worldId,
      title: "The harbor burns",
      summary: "Fire takes the ropewalk.",
      details: "The choir lit it to mark menace.",
      sort_order: 20,
      done: false,
    });

    await convertAsAdmin(cfg);

    const storyChapterId = sha256CopyId(worldId, "chapter", worldId);
    expect(
      await readAsAdmin(cfg, "world_chapters", "world_id", worldId)
    ).toEqual([
      expect.objectContaining({
        id: storyChapterId,
        world_id: worldId,
        title: "Story",
        sort_order: 0,
      }),
    ]);

    const scenes = await readAsAdmin(cfg, "world_scenes", "world_id", worldId);
    const ordered = scenes
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order);
    expect(ordered).toEqual([
      expect.objectContaining({
        id: sha256CopyId(worldId, "scene", doneStepId),
        world_id: worldId,
        chapter_id: storyChapterId,
        sort_order: 10,
        title: "The bell tolls",
        intent: "The harbor bell rings at noon.",
        notes: "The ferryman knows whose funeral it is.",
        status: "done",
        outcome: "none",
        outcome_note: "",
      }),
      expect.objectContaining({
        id: sha256CopyId(worldId, "scene", upcomingStepId),
        chapter_id: storyChapterId,
        sort_order: 20,
        title: "The harbor burns",
        intent: "Fire takes the ropewalk.",
        notes: "The choir lit it to mark menace.",
        status: "upcoming",
        outcome: "none",
        outcome_note: "",
      }),
    ]);

    // Running the conversion again adds nothing, and the plot
    // step table keeps every row.
    await convertAsAdmin(cfg);
    expect(
      await readAsAdmin(cfg, "world_chapters", "world_id", worldId)
    ).toHaveLength(1);
    expect(
      await readAsAdmin(cfg, "world_scenes", "world_id", worldId)
    ).toHaveLength(2);
    expect(
      await readAsAdmin(cfg, "world_plot_steps", "world_id", worldId)
    ).toHaveLength(2);
  });
});
