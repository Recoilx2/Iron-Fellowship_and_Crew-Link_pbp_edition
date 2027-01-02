import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { importRuleset } from "api-calls/rulesets/importRuleset";
import { parseRulesetFile, writeRulesetFile } from "data/rulesetFile";
import { getSupabaseClient } from "config/supabase.config";
import { load as loadCatalogueRuleset } from "data/rulesetCatalogue";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

// The default catalogue reads through the data-layer singleton, so the
// live resolve below signs that client in as the row's creator, as the
// app's signed-in client would.
async function signSingletonInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signSingletonOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

describe.skipIf(!config)("rulesets table", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let rowIds: string[] = [];
  let campaignIds: string[] = [];
  let characterIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    // Campaigns and characters using a ruleset refuse its deletion, so
    // they go first; the ruleset rows follow.
    if (campaignIds.length > 0) {
      await adminClient(cfg).from("campaigns").delete().in("id", campaignIds);
      campaignIds = [];
    }
    if (characterIds.length > 0) {
      await adminClient(cfg).from("characters").delete().in("id", characterIds);
      characterIds = [];
    }
    if (rowIds.length > 0) {
      await adminClient(cfg).from("rulesets").delete().in("id", rowIds);
      rowIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function createUserRuleset(creator: LivePerson) {
    const { data, error } = await creator.client
      .from("rulesets")
      .insert({
        name: "My Ruleset",
        creator: creator.userId,
        source: "user",
        content: { _id: "mine", type: "ruleset" },
        settings: { actionTotalCap: 12 },
      })
      .select()
      .single();
    if (error) throw error;
    rowIds.push(data.id);
    return data;
  }

  async function readRowAsAdmin(id: string) {
    const { data } = await adminClient(cfg)
      .from("rulesets")
      .select("id,name,creator,source,settings")
      .eq("id", id)
      .maybeSingle();
    return data;
  }

  it("lets a second signed-in user read a row another user created", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const reader = track(await createPerson(cfg, "reader"));

    // No id is sent: the database generates the user row's id (#299).
    const row = await createUserRuleset(creator);
    expect(typeof row.id).toBe("string");
    expect(row.id.length).toBeGreaterThan(0);

    const { data, error } = await reader.client
      .from("rulesets")
      .select("id,name,creator,source,content,settings")
      .eq("id", row.id)
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({
      id: row.id,
      name: "My Ruleset",
      creator: creator.userId,
      source: "user",
      settings: { actionTotalCap: 12 },
    });

    // The built-in rows the migration inserts read the same way.
    const builtIn = await reader.client
      .from("rulesets")
      .select("id,name,creator,source")
      .eq("id", "classic")
      .single();
    expect(builtIn.error).toBeNull();
    expect(builtIn.data).toMatchObject({
      id: "classic",
      name: "Ironsworn",
      creator: null,
      source: "builtin",
    });
  });

  it("lets only the creator update or delete a user row, keeping its source and creator", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const row = await createUserRuleset(creator);

    // Another signed-in user changes nothing.
    const outsiderUpdate = await outsider.client
      .from("rulesets")
      .update({ name: "Taken Over" })
      .eq("id", row.id)
      .select();
    expect(outsiderUpdate.data).toEqual([]);
    expect(await readRowAsAdmin(row.id)).toMatchObject({
      name: "My Ruleset",
      source: "user",
      creator: creator.userId,
    });

    // The creator cannot move the row to another source or creator.
    const sourceChange = await creator.client
      .from("rulesets")
      .update({ source: "mounted" })
      .eq("id", row.id);
    expect(sourceChange.error).toBeTruthy();
    const creatorChange = await creator.client
      .from("rulesets")
      .update({ creator: outsider.userId })
      .eq("id", row.id);
    expect(creatorChange.error).toBeTruthy();
    expect(await readRowAsAdmin(row.id)).toMatchObject({
      source: "user",
      creator: creator.userId,
    });

    // The creator's own update lands, and only the creator deletes.
    const ownUpdate = await creator.client
      .from("rulesets")
      .update({ name: "Renamed Ruleset" })
      .eq("id", row.id)
      .select()
      .single();
    expect(ownUpdate.error).toBeNull();
    expect(ownUpdate.data).toMatchObject({ name: "Renamed Ruleset" });

    await outsider.client.from("rulesets").delete().eq("id", row.id);
    expect(await readRowAsAdmin(row.id)).not.toBeNull();

    await creator.client.from("rulesets").delete().eq("id", row.id);
    expect(await readRowAsAdmin(row.id)).toBeNull();
  });

  it("refuses browser inserts of built-in or mounted rows, or a row naming another creator", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));

    for (const [name, source] of [
      ["Sneaky Built-in", "builtin"],
      ["Sneaky Mounted", "mounted"],
    ] as const) {
      const attempt = await creator.client.from("rulesets").insert({
        name,
        creator: null,
        source,
      });
      expect(attempt.error).toBeTruthy();
      const { data } = await adminClient(cfg)
        .from("rulesets")
        .select("id")
        .eq("name", name);
      expect(data).toEqual([]);
    }

    const wrongCreator = await creator.client.from("rulesets").insert({
      name: "Sneaky User Ruleset",
      creator: outsider.userId,
      source: "user",
      content: { _id: "sneaky", type: "ruleset" },
    });
    expect(wrongCreator.error).toBeTruthy();
    const { data } = await adminClient(cfg)
      .from("rulesets")
      .select("id")
      .eq("name", "Sneaky User Ruleset");
    expect(data).toEqual([]);
  });

  it("clears the creator link when the creator is deleted, and the row stays", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const row = await createUserRuleset(creator);

    await deletePerson(cfg, creator.userId);
    people = people.filter((person) => person.userId !== creator.userId);

    expect(await readRowAsAdmin(row.id)).toMatchObject({
      id: row.id,
      name: "My Ruleset",
      creator: null,
      source: "user",
    });
  });

  it("lets the creator delete an unused ruleset and refuses another user (#288)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const row = await createUserRuleset(creator);

    await outsider.client.from("rulesets").delete().eq("id", row.id);
    expect(await readRowAsAdmin(row.id)).not.toBeNull();

    const ownDelete = await creator.client
      .from("rulesets")
      .delete()
      .eq("id", row.id);
    expect(ownDelete.error).toBeNull();
    expect(await readRowAsAdmin(row.id)).toBeNull();
    rowIds = rowIds.filter((id) => id !== row.id);
  });

  it("refuses to delete a ruleset a campaign uses (#288)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const row = await createUserRuleset(creator);

    const { data: campaignId, error: campaignError } = await creator.client.rpc(
      "create_campaign",
      { cname: "Ruleset in use", ctype: "co-op", cruleset: row.id }
    );
    expect(campaignError).toBeNull();
    const createdCampaignId = Array.isArray(campaignId)
      ? campaignId[0]
      : campaignId;
    expect(typeof createdCampaignId).toBe("string");
    campaignIds.push(createdCampaignId);

    const attempt = await creator.client
      .from("rulesets")
      .delete()
      .eq("id", row.id);
    expect(attempt.error).toBeTruthy();
    expect(await readRowAsAdmin(row.id)).not.toBeNull();
  });

  it("refuses inserting a user ruleset with an explicit id, or changing its id later (#455, decision #299)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));

    const explicit = await creator.client.from("rulesets").insert({
      id: "chosen-by-browser",
      name: "Chosen Id Ruleset",
      creator: creator.userId,
      source: "user",
      content: { _id: "chosen", type: "ruleset" },
      settings: {},
    });
    expect(explicit.error).toBeTruthy();
    const { data: explicitRows } = await adminClient(cfg)
      .from("rulesets")
      .select("id")
      .eq("id", "chosen-by-browser");
    expect(explicitRows).toEqual([]);

    // Omitting the id still works, and the database generates it.
    const row = await createUserRuleset(creator);
    expect(row.id).not.toBe("chosen-by-browser");

    for (const newId of ["chosen-by-browser", crypto.randomUUID()]) {
      const change = await creator.client
        .from("rulesets")
        .update({ id: newId })
        .eq("id", row.id);
      expect(change.error).toBeTruthy();
    }
    expect(await readRowAsAdmin(row.id)).toMatchObject({
      id: row.id,
      name: "My Ruleset",
      source: "user",
      creator: creator.userId,
    });
    const { data: shadowRows } = await adminClient(cfg)
      .from("rulesets")
      .select("id")
      .eq("id", "chosen-by-browser");
    expect(shadowRows).toEqual([]);
  });

  it("refuses to delete a ruleset a lone character uses (#288)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const row = await createUserRuleset(creator);

    const characterId = crypto.randomUUID();
    const { error: characterError } = await creator.client
      .from("characters")
      .insert({
        id: characterId,
        owner_id: creator.userId,
        name: "Lone Character",
        ruleset_id: row.id,
      });
    expect(characterError).toBeNull();
    characterIds.push(characterId);

    const attempt = await creator.client
      .from("rulesets").delete()
      .eq("id", row.id);
    expect(attempt.error).toBeTruthy();
    expect(await readRowAsAdmin(row.id)).not.toBeNull();
  });

  it("resolves a user ruleset by its Datasworn id through the default catalogue (#304)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    // The row id is generated (#299) while its content carries
    // `_id: "mine"`: a homebrew collection files that Datasworn id, so
    // the catalogue must resolve it back to this row against the real
    // table. The mocked query-shape test cannot prove the row comes
    // back, and a quoted json-path key would match nothing here.
    const row = await createUserRuleset(creator);
    expect(row.id).not.toBe("mine");

    await signSingletonInAs(creator);
    const loaded = await loadCatalogueRuleset("mine");

    expect(loaded.id).toBe(row.id);
    expect(loaded.name).toBe("My Ruleset");
    expect(loaded.package._id).toBe("mine");
    expect(loaded.settings).toEqual({ actionTotalCap: 12 });
  });

  it("keeps an imported ruleset's advancement paths, in order, through the table and back out as a file (#1389)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    await signSingletonInAs(creator);
    const imported = parseRulesetFile(
      readFileSync(
        new URL("./fixtures/rulesetCheck/clean.ruleset.json", import.meta.url),
        "utf8",
      ),
    );
    expect(imported.settings.advancement).toHaveLength(3);

    const id = await importRuleset({
      creator: creator.userId,
      name: imported.name,
      package: imported.package,
      settings: imported.settings,
    });
    rowIds.push(id);
    const loaded = await loadCatalogueRuleset(id);

    expect(loaded.settings.advancement).toEqual(imported.settings.advancement);
    const exported = parseRulesetFile(writeRulesetFile(loaded));
    expect(exported.settings).toEqual(imported.settings);
    expect(exported.package).toEqual(imported.package);
  });
});
