import { afterEach, describe, expect, it } from "vitest";

import { getRulesetUsage } from "api-calls/rulesets/getRulesetUsage";
import { getSupabaseClient } from "config/supabase.config";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  personClient,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

// Where a ruleset is used (#728): the creator-only database function
// reports the campaigns playing by a ruleset and the characters on it
// and, with an asset id, those holding the asset. It answers only the
// ruleset's creator -- not a player in a campaign on it, not a signed-out
// caller, not a built-in ruleset -- and names only the campaigns the
// caller belongs to and the caller's own characters, counting the rest.
// Setup and clean-up use the service key; every answer is read as the
// person asking.

const ASSET = "test_ruleset/assets/path/ritualist";

describe.skipIf(!config)("where a ruleset is used (#728)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let rulesetIds: string[] = [];
  let campaignIds: string[] = [];

  afterEach(async () => {
    await getSupabaseClient().auth.signOut().catch(() => {});
    const admin = adminClient(cfg);
    // Rows that reference the ruleset go first: characters, then the
    // campaigns, then the ruleset and last the people.
    if (people.length > 0) {
      await admin
        .from("characters")
        .delete()
        .in(
          "owner_id",
          people.map((person) => person.userId)
        );
    }
    if (campaignIds.length > 0) {
      await admin.from("campaigns").delete().in("id", campaignIds);
    }
    if (rulesetIds.length > 0) {
      await admin.from("rulesets").delete().in("id", rulesetIds);
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
    rulesetIds = [];
    campaignIds = [];
  });

  async function createUserRuleset(creator: LivePerson): Promise<string> {
    const { data, error } = await creator.client
      .from("rulesets")
      .insert({
        name: "Hearth rules",
        creator: creator.userId,
        source: "user",
        content: { _id: "hearth", type: "ruleset", title: "Hearth", moves: {} },
        settings: {},
      })
      .select("id")
      .single();
    if (error) throw error;
    rulesetIds.push(data.id as string);
    return data.id as string;
  }

  async function createCampaign(
    person: LivePerson,
    name: string,
    rulesetId: string
  ): Promise<string> {
    const { data, error } = await person.client.rpc("create_campaign", {
      cname: name,
      ctype: "co-op",
      cruleset: rulesetId,
    });
    if (error) throw error;
    const id = (Array.isArray(data) ? data[0] : data) as string;
    campaignIds.push(id);
    return id;
  }

  async function createCharacter(
    owner: LivePerson,
    name: string,
    rulesetId: string,
    campaignId: string | null,
    withAsset: boolean
  ): Promise<string> {
    const admin = adminClient(cfg);
    const { data, error } = await admin
      .from("characters")
      .insert({
        owner_id: owner.userId,
        name,
        ruleset_id: rulesetId,
        campaign_id: campaignId,
      })
      .select("id")
      .single();
    if (error) throw error;
    if (withAsset) {
      const held = await admin
        .from("character_assets")
        .insert({ character_id: data.id, datasworn_id: ASSET });
      if (held.error) throw held.error;
    }
    return data.id as string;
  }

  async function holdAsset(campaignId: string) {
    const held = await adminClient(cfg)
      .from("campaign_assets")
      .insert({ campaign_id: campaignId, datasworn_id: ASSET });
    if (held.error) throw held.error;
  }

  /**
   * Ayla's player (the creator) is in "Saltmere sessions" and has a second
   * character outside any campaign; another GM runs two campaigns on the
   * ruleset the creator is not in, each with a character of theirs.
   */
  async function setUp() {
    const creator = await createPerson(cfg, "usage-creator");
    const other = await createPerson(cfg, "usage-other");
    people.push(creator, other);
    const rulesetId = await createUserRuleset(creator);

    const saltmere = await createCampaign(creator, "Saltmere sessions", rulesetId);
    const lantern = await createCampaign(other, "Lantern Hill", rulesetId);
    const harbour = await createCampaign(other, "Harbour nights", rulesetId);
    // A campaign on a ruleset the creator did not make never counts.
    await createCampaign(creator, "Elsewhere", "classic");

    await createCharacter(creator, "Ayla", rulesetId, saltmere, true);
    await createCharacter(creator, "Wren", rulesetId, null, false);
    await createCharacter(other, "Bram", rulesetId, lantern, true);
    await createCharacter(other, "Corin", rulesetId, null, false);
    await createCharacter(creator, "Classic Cass", "classic", null, true);

    await holdAsset(saltmere);
    await holdAsset(lantern);
    return { creator, other, rulesetId, saltmere, lantern, harbour };
  }

  it("answers the creator: the campaigns and characters on the ruleset, the creator's own named and the rest counted", { timeout: 120000 }, async () => {
    const { creator, rulesetId, saltmere } = await setUp();

    const { data, error } = await creator.client.rpc("ruleset_usage", {
      p_ruleset_id: rulesetId,
    });

    expect(error).toBeNull();
    expect(data).toEqual({
      campaigns: {
        named: [{ id: saltmere, name: "Saltmere sessions" }],
        other_count: 2,
      },
      characters: {
        named: [
          { id: expect.any(String), name: "Ayla", campaign_id: saltmere },
          { id: expect.any(String), name: "Wren", campaign_id: null },
        ],
        other_count: 2,
      },
      asset: null,
    });
  });

  it("with an asset id, reports the campaigns and characters holding that asset the same way", { timeout: 120000 }, async () => {
    const { creator, rulesetId, saltmere } = await setUp();

    const { data, error } = await creator.client.rpc("ruleset_usage", {
      p_ruleset_id: rulesetId,
      p_asset_id: ASSET,
    });

    expect(error).toBeNull();
    // Two campaigns hold the asset: the creator's own, named, and the
    // other GM's, counted. Two characters on the ruleset hold it: Ayla,
    // named, and Bram, counted. Wren and Corin hold nothing, and the
    // classic character is on another ruleset.
    expect((data as { asset: unknown }).asset).toEqual({
      campaigns: {
        named: [{ id: saltmere, name: "Saltmere sessions" }],
        other_count: 1,
      },
      characters: {
        named: [{ id: expect.any(String), name: "Ayla", campaign_id: saltmere }],
        other_count: 1,
      },
    });

    const none = await creator.client.rpc("ruleset_usage", {
      p_ruleset_id: rulesetId,
      p_asset_id: "test_ruleset/assets/path/nobody",
    });
    expect((none.data as { asset: unknown }).asset).toEqual({
      campaigns: { named: [], other_count: 0 },
      characters: { named: [], other_count: 0 },
    });
  });

  it("refuses everyone but the creator, including a player in a campaign on the ruleset", { timeout: 120000 }, async () => {
    const { other, rulesetId } = await setUp();

    // The other GM belongs to two campaigns on the ruleset and still
    // is no creator.
    const member = await other.client.rpc("ruleset_usage", {
      p_ruleset_id: rulesetId,
    });
    expect(member.data).toBeNull();
    expect(member.error?.code).toBe("42501");

    // Signed out, the call is not even granted.
    const anon = await personClient(cfg).rpc("ruleset_usage", {
      p_ruleset_id: rulesetId,
    });
    expect(anon.data).toBeNull();
    expect(anon.error).not.toBeNull();
  });

  it("refuses a built-in ruleset and an id that names no ruleset, even to a signed-in person", { timeout: 120000 }, async () => {
    const { creator } = await setUp();

    for (const id of ["classic", "no-such-ruleset"]) {
      const refused = await creator.client.rpc("ruleset_usage", {
        p_ruleset_id: id,
      });
      expect(refused.data).toBeNull();
      expect(refused.error?.code).toBe("42501");
    }
  });

  it("reads through the client call as the creator and counts no campaign for a ruleset nobody plays by", { timeout: 120000 }, async () => {
    const { creator, rulesetId } = await setUp();
    const unused = await createUserRuleset(creator);
    const signIn = await getSupabaseClient().auth.signInWithPassword({
      email: creator.email,
      password: creator.password,
    });
    expect(signIn.error).toBeNull();

    const used = await getRulesetUsage({ rulesetId });
    expect(used.campaigns.named.map((c) => c.name)).toEqual([
      "Saltmere sessions",
    ]);
    expect(used.campaigns.others).toBe(2);
    expect(used.characters.named.map((c) => c.name)).toEqual(["Ayla", "Wren"]);
    expect(used.asset).toBeNull();

    const idle = await getRulesetUsage({ rulesetId: unused });
    expect(idle.campaigns).toEqual({ named: [], others: 0 });
    expect(idle.characters).toEqual({ named: [], others: 0 });
  });
});
