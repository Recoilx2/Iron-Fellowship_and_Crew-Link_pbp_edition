import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { advanceCharacter } from "api-calls/advancement/advanceCharacter";
import { undoCharacterAdvance } from "api-calls/advancement/undoCharacterAdvance";
import { fetchCharacterAdvances } from "api-calls/advancement/fetchCharacterAdvances";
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

const config = liveStackConfig();

// Seam under test: the advance_character and undo_character_advance database
// functions (#1389 task 5), called through the data layer as signed-in
// people: the owner advancing (experience spent, asset added with its
// abilities, the asset advanced from kept and completed, a note posted),
// the refusals, and who may undo: a player, an outsider and a GM of another
// campaign may not; a GM of the character's campaign may; a lone
// character's owner may undo the latest advance only. Invented ids only.
const SCOUT = "asset:trail_craft/path/scout";
const RANGER = "asset:trail_craft/path/ranger";
const WARDEN = "asset:trail_craft/path/warden";

describe.skipIf(!config)("advancing a character end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let campaignIds: string[] = [];
  let characterIds: string[] = [];

  afterEach(async () => {
    await getSupabaseClient().auth.signOut().catch(() => {});
    const admin = adminClient(cfg);
    if (characterIds.length > 0) {
      await admin.from("characters").delete().in("id", characterIds);
      characterIds = [];
    }
    if (campaignIds.length > 0) {
      await admin.from("campaigns").delete().in("id", campaignIds);
      campaignIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {})),
    );
    people = [];
  });

  async function person(tag: string): Promise<LivePerson> {
    const made = await createPerson(cfg, tag);
    people.push(made);
    return made;
  }

  async function signInAs(who: LivePerson): Promise<void> {
    const { error } = await getSupabaseClient().auth.signInWithPassword({
      email: who.email,
      password: who.password,
    });
    if (error) throw error;
  }

  /** A campaign with its two starting channels; returns the IC channel's id. */
  async function campaignWithChannel(): Promise<{
    campaignId: string;
    channelId: string;
  }> {
    const campaignId = randomCampaignId();
    await ensureCampaign(cfg, campaignId, "Advance campaign");
    campaignIds.push(campaignId);
    const { data, error } = await adminClient(cfg)
      .from("chat_channels")
      .insert({
        campaign_id: campaignId,
        name: "In character",
        kind: "IC",
        is_starting: true,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`channel: ${error?.message}`);
    return { campaignId, channelId: data.id as string };
  }

  /** A character holding a fully upgraded Scout, with earned experience. */
  async function characterHoldingScout(
    owner: LivePerson,
    campaignId: string | null,
    earned = 8,
  ): Promise<{ characterId: string; scoutRowId: string }> {
    const admin = adminClient(cfg);
    const characterId = crypto.randomUUID();
    const { error } = await admin.from("characters").insert({
      id: characterId,
      owner_id: owner.userId,
      name: "Liesel",
      campaign_id: campaignId,
      experience: { earned, spent: 1 },
    });
    if (error) throw new Error(`character: ${error.message}`);
    characterIds.push(characterId);
    const { data, error: assetError } = await admin
      .from("character_assets")
      .insert({
        character_id: characterId,
        datasworn_id: SCOUT,
        enabled_abilities: { 0: true, 1: true, 2: true },
        sort_order: 0,
      })
      .select("id")
      .single();
    if (assetError || !data) throw new Error(`asset: ${assetError?.message}`);
    return { characterId, scoutRowId: data.id as string };
  }

  const advanceParams = (
    characterId: string,
    fromRowIds: string[],
    overrides: Partial<Parameters<typeof advanceCharacter>[0]> = {},
  ) => ({
    characterId,
    assetId: RANGER,
    assetName: "Ranger",
    fromRowIds,
    xp: 5,
    enabledAbilities: { 0: true, 1: false, 2: false },
    order: 1,
    ...overrides,
  });

  async function readCharacter(characterId: string) {
    const admin = adminClient(cfg);
    const { data: character } = await admin
      .from("characters")
      .select("experience")
      .eq("id", characterId)
      .single();
    const { data: assets } = await admin
      .from("character_assets")
      .select("id,datasworn_id,enabled_abilities,completed,sort_order")
      .eq("character_id", characterId)
      .order("sort_order");
    return {
      experience: (character?.experience ?? {}) as Record<string, number>,
      assets: (assets ?? []) as {
        id: string;
        datasworn_id: string;
        enabled_abilities: Record<string, boolean>;
        completed: boolean;
        sort_order: number;
      }[],
    };
  }

  async function notes(channelId: string): Promise<string[]> {
    const { data } = await adminClient(cfg)
      .from("chat_posts")
      .select("text")
      .eq("channel_id", channelId)
      .order("created_at");
    return (data ?? []).map((row) => row.text as string);
  }

  it("spends the experience, adds the asset, completes the one advanced from and posts a note", { timeout: 60000 }, async () => {
    const gm = await person("gm");
    const owner = await person("owner");
    const { campaignId, channelId } = await campaignWithChannel();
    await grantMembership(cfg, campaignId, gm.userId, "gm");
    await grantMembership(cfg, campaignId, owner.userId, "player");
    const { characterId, scoutRowId } = await characterHoldingScout(owner, campaignId);

    // Before: an ordinary row reads as not completed.
    expect((await readCharacter(characterId)).assets[0].completed).toBe(false);

    await signInAs(owner);
    const advanceId = await advanceCharacter(advanceParams(characterId, [scoutRowId]));
    expect(advanceId).toBeTruthy();

    const after = await readCharacter(characterId);
    expect(after.experience).toEqual({ earned: 8, spent: 6 });
    expect(after.assets.map((asset) => asset.datasworn_id)).toEqual([SCOUT, RANGER]);
    const [scout, ranger] = after.assets;
    expect(scout.id).toBe(scoutRowId);
    expect(scout.completed).toBe(true);
    // Kept with its abilities.
    expect(scout.enabled_abilities).toEqual({ 0: true, 1: true, 2: true });
    expect(ranger.completed).toBe(false);
    expect(ranger.enabled_abilities).toEqual({ 0: true, 1: false, 2: false });
    expect(await notes(channelId)).toEqual(["Liesel advanced to Ranger (5 XP)"]);

    // The owner and the GM read the advance; the owner's own rows update freely.
    const listed = await fetchCharacterAdvances({ characterId });
    expect(listed).toMatchObject([
      { id: advanceId, assetId: RANGER, assetName: "Ranger", xp: 5, fromRowIds: [scoutRowId] },
    ]);
    await signInAs(gm);
    expect(await fetchCharacterAdvances({ characterId })).toHaveLength(1);
  });

  it("refuses what the database can know is wrong", { timeout: 60000 }, async () => {
    const gm = await person("gm");
    const owner = await person("owner");
    const outsider = await person("outsider");
    const { campaignId } = await campaignWithChannel();
    await grantMembership(cfg, campaignId, gm.userId, "gm");
    await grantMembership(cfg, campaignId, owner.userId, "player");
    const { characterId, scoutRowId } = await characterHoldingScout(owner, campaignId, 4);
    const other = await characterHoldingScout(outsider, null, 9);

    await signInAs(owner);
    // 4 earned, 1 spent: 3 unspent, and the path costs 5.
    await expect(advanceCharacter(advanceParams(characterId, [scoutRowId]))).rejects.toMatchObject({
      code: "23514",
    });
    // Another character's row is not the owner's to advance from.
    await expect(
      advanceCharacter(advanceParams(characterId, [other.scoutRowId], { xp: 1 })),
    ).rejects.toMatchObject({ code: "23514" });
    // Holding the asset already.
    await expect(
      advanceCharacter(advanceParams(characterId, [scoutRowId], { xp: 1, assetId: SCOUT })),
    ).rejects.toMatchObject({ code: "23514" });
    // Somebody else's character.
    await expect(
      advanceCharacter(advanceParams(other.characterId, [other.scoutRowId], { xp: 1 })),
    ).rejects.toMatchObject({ code: "42501" });

    // A GM does not advance another person's character either.
    await signInAs(gm);
    await expect(
      advanceCharacter(advanceParams(characterId, [scoutRowId], { xp: 1 })),
    ).rejects.toMatchObject({ code: "42501" });

    // Nothing changed.
    const after = await readCharacter(characterId);
    expect(after.experience).toEqual({ earned: 4, spent: 1 });
    expect(after.assets).toHaveLength(1);
    expect(after.assets[0].completed).toBe(false);

    // And a completed asset cannot be advanced from a second time.
    await signInAs(owner);
    await advanceCharacter(advanceParams(characterId, [scoutRowId], { xp: 1 }));
    await expect(
      advanceCharacter(advanceParams(characterId, [scoutRowId], { xp: 1, assetId: WARDEN })),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("lets only a GM of the character's campaign undo an advance", { timeout: 60000 }, async () => {
    const gm = await person("gm");
    const otherGm = await person("other-gm");
    const owner = await person("owner");
    const friend = await person("friend");
    const outsider = await person("outsider");
    const { campaignId, channelId } = await campaignWithChannel();
    const elsewhere = await campaignWithChannel();
    await grantMembership(cfg, campaignId, gm.userId, "gm");
    await grantMembership(cfg, campaignId, owner.userId, "player");
    await grantMembership(cfg, campaignId, friend.userId, "player");
    await grantMembership(cfg, elsewhere.campaignId, otherGm.userId, "gm");
    const { characterId, scoutRowId } = await characterHoldingScout(owner, campaignId);

    await signInAs(owner);
    const advanceId = await advanceCharacter(advanceParams(characterId, [scoutRowId]));
    const advanced = await readCharacter(characterId);

    for (const refused of [owner, friend, outsider, otherGm]) {
      await signInAs(refused);
      await expect(undoCharacterAdvance({ advanceId })).rejects.toMatchObject({ code: "42501" });
    }
    expect(await readCharacter(characterId)).toEqual(advanced);
    expect(await notes(channelId)).toHaveLength(1);

    await signInAs(gm);
    await undoCharacterAdvance({ advanceId });

    const undone = await readCharacter(characterId);
    expect(undone.experience).toEqual({ earned: 8, spent: 1 });
    expect(undone.assets.map((asset) => asset.datasworn_id)).toEqual([SCOUT]);
    expect(undone.assets[0].completed).toBe(false);
    expect(undone.assets[0].enabled_abilities).toEqual({ 0: true, 1: true, 2: true });
    expect(await notes(channelId)).toEqual([
      "Liesel advanced to Ranger (5 XP)",
      "The GM undid Liesel's advance to Ranger: 5 XP returned",
    ]);
    expect(await fetchCharacterAdvances({ characterId })).toEqual([]);

    // Once undone it is gone: no second undo, and the owner may advance again.
    await expect(undoCharacterAdvance({ advanceId })).rejects.toMatchObject({ code: "23514" });
    await signInAs(owner);
    await advanceCharacter(advanceParams(characterId, [scoutRowId]));
    expect((await readCharacter(characterId)).experience).toEqual({ earned: 8, spent: 6 });
  });

  it("lets the GM undo a chain from the latest advance back", { timeout: 60000 }, async () => {
    const gm = await person("gm");
    const owner = await person("owner");
    const { campaignId } = await campaignWithChannel();
    await grantMembership(cfg, campaignId, gm.userId, "gm");
    await grantMembership(cfg, campaignId, owner.userId, "player");
    const { characterId, scoutRowId } = await characterHoldingScout(owner, campaignId, 20);

    await signInAs(owner);
    const first = await advanceCharacter(advanceParams(characterId, [scoutRowId], { xp: 3 }));
    const rangerRow = (await readCharacter(characterId)).assets[1].id;
    const second = await advanceCharacter(
      advanceParams(characterId, [rangerRow], { xp: 4, assetId: WARDEN, assetName: "Warden", order: 2 }),
    );

    await signInAs(gm);
    // The Ranger has been advanced from: undo the Warden first.
    await expect(undoCharacterAdvance({ advanceId: first })).rejects.toMatchObject({ code: "23514" });
    await undoCharacterAdvance({ advanceId: second });
    await undoCharacterAdvance({ advanceId: first });
    const after = await readCharacter(characterId);
    expect(after.experience).toEqual({ earned: 20, spent: 1 });
    expect(after.assets.map((asset) => asset.datasworn_id)).toEqual([SCOUT]);
    expect(after.assets[0].completed).toBe(false);
  });

  it("lets the owner of a character outside any campaign undo its latest advance, and nobody else", { timeout: 60000 }, async () => {
    const owner = await person("owner");
    const stranger = await person("stranger");
    const { characterId, scoutRowId } = await characterHoldingScout(owner, null, 20);

    await signInAs(owner);
    const first = await advanceCharacter(advanceParams(characterId, [scoutRowId], { xp: 3 }));
    const rangerRow = (await readCharacter(characterId)).assets[1].id;
    const second = await advanceCharacter(
      advanceParams(characterId, [rangerRow], { xp: 4, assetId: WARDEN, assetName: "Warden", order: 2 }),
    );

    await signInAs(stranger);
    await expect(undoCharacterAdvance({ advanceId: second })).rejects.toMatchObject({ code: "42501" });

    await signInAs(owner);
    // Only the latest.
    await expect(undoCharacterAdvance({ advanceId: first })).rejects.toMatchObject({ code: "23514" });
    await undoCharacterAdvance({ advanceId: second });
    await undoCharacterAdvance({ advanceId: first });
    const after = await readCharacter(characterId);
    expect(after.experience).toEqual({ earned: 20, spent: 1 });
    expect(after.assets.map((asset) => asset.datasworn_id)).toEqual([SCOUT]);
  });

  it("does not let a player write an advance or the table directly", { timeout: 60000 }, async () => {
    const owner = await person("owner");
    const { characterId } = await characterHoldingScout(owner, null);
    await signInAs(owner);
    const { error } = await getSupabaseClient().from("character_advances").insert({
      character_id: characterId,
      asset_id: RANGER,
      asset_name: "Ranger",
      xp: 0,
      advanced_by: owner.userId,
    });
    expect(error).not.toBeNull();
  });
});
