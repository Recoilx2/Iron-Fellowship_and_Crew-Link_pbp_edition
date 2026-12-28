import { afterEach, describe, expect, it, vi } from "vitest";

import { listRulesetChanges } from "api-calls/rulesets/listRulesetChanges";
import {
  apply,
  restore,
  snapshotFromRow,
  undo,
  type RulesetSnapshot,
} from "api-calls/rulesets/rulesetChangeModule";
import { getSupabaseClient } from "config/supabase.config";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

// The Datasworn schema check is the browser's and is covered by its own
// tests; this file proves the database side of retiring (#740): the
// creator-only apply function records the retired assets setting and its
// undo, a held asset is never deleted, and no one else can retire,
// restore or undo.
vi.mock("data/mountedRulesets", () => ({ dataswornPackageProblem: () => "" }));

const config = liveStackConfig();

const HAWK = "asset:hearth/companion/hawk";
const COLLECTION = "asset_collection:hearth/companion";
const removeHawk = {
  kind: "asset",
  operation: "remove",
  targetId: HAWK,
  parentId: COLLECTION,
} as const;

const content = {
  _id: "hearth",
  type: "ruleset",
  title: "Hearth",
  assets: {
    companion: {
      _id: COLLECTION,
      type: "asset_collection",
      name: "Companion",
      contents: { hawk: { _id: HAWK, type: "asset", name: "Hawk" } },
    },
  },
};

describe.skipIf(!config)("retiring and restoring an asset (#740)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let rulesetIds: string[] = [];

  afterEach(async () => {
    await getSupabaseClient().auth.signOut().catch(() => {});
    const admin = adminClient(cfg);
    if (people.length > 0) {
      await admin
        .from("characters")
        .delete()
        .in(
          "owner_id",
          people.map((person) => person.userId)
        );
    }
    if (rulesetIds.length > 0) {
      await admin.from("rulesets").delete().in("id", rulesetIds);
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
    rulesetIds = [];
  });

  async function signInAs(person: LivePerson) {
    const { error } = await getSupabaseClient().auth.signInWithPassword({
      email: person.email,
      password: person.password,
    });
    if (error) throw error;
  }

  /** Mara's character holds Hawk from the creator's ruleset. */
  async function setUp(settings: Record<string, unknown> = {}) {
    const creator = await createPerson(cfg, "retire-creator");
    const other = await createPerson(cfg, "retire-other");
    people.push(creator, other);
    const { data, error } = await creator.client
      .from("rulesets")
      .insert({
        name: "Hearth rules",
        creator: creator.userId,
        source: "user",
        content,
        settings,
      })
      .select("id")
      .single();
    if (error) throw error;
    const rulesetId = data.id as string;
    rulesetIds.push(rulesetId);

    const admin = adminClient(cfg);
    const character = await admin
      .from("characters")
      .insert({
        owner_id: creator.userId,
        name: "Mara",
        ruleset_id: rulesetId,
      })
      .select("id")
      .single();
    if (character.error) throw character.error;
    const held = await admin
      .from("character_assets")
      .insert({ character_id: character.data.id, datasworn_id: HAWK });
    if (held.error) throw held.error;
    return { creator, other, rulesetId };
  }

  async function readRuleset(id: string) {
    const { data, error } = await adminClient(cfg)
      .from("rulesets")
      .select("content,settings,updated_at")
      .eq("id", id)
      .single();
    if (error) throw error;
    return data as {
      content: Record<string, unknown>;
      settings: Record<string, unknown>;
      updated_at: string;
    };
  }

  async function snapshotOf(id: string): Promise<RulesetSnapshot> {
    const snapshot = snapshotFromRow(await readRuleset(id));
    if (!snapshot) throw new Error("no updated_at");
    return snapshot;
  }

  function unwrap<T extends object>(outcome: T | { refused: string }): T {
    if ("refused" in outcome) throw new Error(outcome.refused);
    return outcome;
  }

  it("records a retire of a held asset, keeps its definition, and the creator undoes it", { timeout: 120000 }, async () => {
    const { creator, rulesetId } = await setUp();
    await signInAs(creator);
    const options = { rulesetId, refresh: async () => {} };

    const retired = unwrap(
      await apply(await snapshotOf(rulesetId), removeHawk, options)
    );

    const row = await readRuleset(rulesetId);
    expect(row.settings).toEqual({ retiredAssets: [HAWK] });
    expect(row.content).toEqual(content);
    expect(retired.snapshot.settings).toEqual({ retiredAssets: [HAWK] });

    const recorded = (await listRulesetChanges({ rulesetId }))[0];
    expect(recorded).toMatchObject({
      id: retired.changeId,
      change: {
        kind: "setting",
        operation: "add",
        targetId: "retiredAssets",
        value: [HAWK],
      },
      before: null,
      after: [HAWK],
      undone: false,
    });

    unwrap(await undo(retired.snapshot, recorded, options));
    const undone = await readRuleset(rulesetId);
    expect(undone.settings).toEqual({});
    expect(undone.content).toEqual(content);
    expect((await listRulesetChanges({ rulesetId })).find(
      (change) => change.id === retired.changeId
    )?.undone).toBe(true);
  });

  it("restores a retired asset as a recorded change the creator undoes", { timeout: 120000 }, async () => {
    const { creator, rulesetId } = await setUp({ retiredAssets: [HAWK] });
    await signInAs(creator);
    const options = { rulesetId, refresh: async () => {} };

    const restored = unwrap(
      await restore(await snapshotOf(rulesetId), HAWK, options)
    );
    expect((await readRuleset(rulesetId)).settings).toEqual({
      retiredAssets: [],
    });

    const recorded = (await listRulesetChanges({ rulesetId }))[0];
    expect(recorded).toMatchObject({
      id: restored.changeId,
      before: [HAWK],
      after: [],
    });

    unwrap(await undo(restored.snapshot, recorded, options));
    expect((await readRuleset(rulesetId)).settings).toEqual({
      retiredAssets: [HAWK],
    });
  });

  it("refuses another user both the retire and the restore, and changes nothing", { timeout: 120000 }, async () => {
    const { other, rulesetId } = await setUp();
    const before = await snapshotOf(rulesetId);
    await signInAs(other);
    const options = { rulesetId, refresh: async () => {} };

    // The usage function that finds the holders answers only the creator,
    // so the remove is refused rather than read as an unheld asset.
    const retire = await apply(before, removeHawk, options);
    expect(retire).toHaveProperty("refused");

    // Restoring is a setting change, which the apply function refuses
    // anyone but the creator.
    const restoring = await restore(
      { ...before, settings: { retiredAssets: [HAWK] } },
      HAWK,
      options
    );
    expect(restoring).toEqual({
      refused: expect.stringMatching(/only the ruleset creator/i),
    });

    const after = await readRuleset(rulesetId);
    expect(after.content).toEqual(content);
    expect(after.settings).toEqual({});
    expect(after.updated_at).toBe(before.updatedAt);
    const changes = await adminClient(cfg)
      .from("ruleset_changes")
      .select("id")
      .eq("ruleset_id", rulesetId);
    expect(changes.data).toEqual([]);
  });
});
