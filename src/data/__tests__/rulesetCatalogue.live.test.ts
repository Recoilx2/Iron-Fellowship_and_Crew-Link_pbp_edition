import { afterEach, describe, expect, it } from "vitest";

import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

describe.skipIf(!config)("rulesets table", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let rowIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    if (rowIds.length > 0) {
      await adminClient(cfg)
        .from("rulesets")
        .delete()
        .in("id", rowIds)
        .catch(() => {});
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
});
