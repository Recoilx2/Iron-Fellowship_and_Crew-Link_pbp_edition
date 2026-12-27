import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import { detectComposeProject } from "api-calls/testing/liveFunctions";

const config = liveStackConfig();
const envFile = process.env.LIVE_ENV_FILE;

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");

// Seam under test: the migration that makes guided founders GMs (#699)
// repairs guided campaigns made before it. A guided campaign with no GM
// gets its creator as GM; nothing is deleted; a campaign that already
// has a GM, and campaigns of other types, keep their roles. The
// migration is written to run again on a database that already
// applied it (CREATE OR REPLACE and an UPDATE that matches nothing
// once repaired), so the test recreates the old state through the
// service key and runs the migration file once more inside the stack's
// database container.
function reapplyMigration(): void {
  const file = readdirSync(MIGRATIONS_DIR).find((name) =>
    name.endsWith("_guided_campaign_founder_gm.sql")
  );
  if (!file) throw new Error("guided founder migration not found");
  const target = detectComposeProject(envFile as string);
  execFileSync(
    "docker",
    [
      "compose",
      "-p",
      target.project,
      "--env-file",
      target.envFile,
      "-f",
      "docker-compose.yml",
      "exec",
      "-T",
      "db",
      "psql",
      "-h",
      "localhost",
      "-U",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
    ],
    {
      cwd: target.composeDir,
      env: { ...process.env, ENV_FILE: target.envFile },
      input: readFileSync(join(MIGRATIONS_DIR, file), "utf8"),
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 60000,
    }
  );
}

describe.skipIf(!config || !envFile)(
  "repairing guided campaigns that have no GM",
  () => {
    const cfg = config as LiveStackConfig;
    let people: LivePerson[] = [];
    let campaignIds: string[] = [];

    afterEach(async () => {
      await adminClient(cfg)
        .from("campaigns")
        .delete()
        .in("id", campaignIds)
        .then(() => {}, () => {});
      campaignIds = [];
      await Promise.all(
        people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
      );
      people = [];
    });

    async function start(person: LivePerson, name: string, type: string) {
      const { data, error } = await person.client.rpc("create_campaign", {
        cname: name,
        ctype: type,
        cruleset: "classic",
      });
      expect(error).toBeNull();
      campaignIds.push(data as string);
      return data as string;
    }

    async function roster(campaignId: string) {
      const { data, error } = await adminClient(cfg)
        .from("campaign_members")
        .select("user_id, role")
        .eq("campaign_id", campaignId);
      expect(error).toBeNull();
      return new Map((data ?? []).map((row) => [row.user_id, row.role]));
    }

    async function setRole(campaignId: string, userId: string, role: string) {
      const { error } = await adminClient(cfg)
        .from("campaign_members")
        .update({ role })
        .eq("campaign_id", campaignId)
        .eq("user_id", userId);
      expect(error).toBeNull();
    }

    it("promotes the creator of a guided campaign with no GM, deleting nothing", { timeout: 120000 }, async () => {
      const founder = await createPerson(cfg, "founder");
      const friend = await createPerson(cfg, "friend");
      const coFounder = await createPerson(cfg, "cofounder");
      const outsideGm = await createPerson(cfg, "outside-gm");
      people.push(founder, friend, coFounder, outsideGm);

      // Legacy: a guided campaign whose only members are players.
      const legacy = await start(founder, "Legacy guided", "guided");
      await grantMembership(cfg, legacy, friend.userId, "player");
      await setRole(legacy, founder.userId, "player");

      // A guided campaign that already has a GM other than its creator.
      const hasGm = await start(coFounder, "Guided with a GM", "guided");
      await grantMembership(cfg, hasGm, outsideGm.userId, "gm");
      await setRole(hasGm, coFounder.userId, "player");

      // A solo campaign: its founder stays a player.
      const solo = await start(founder, "Solo", "solo");

      expect([...(await roster(legacy)).values()].sort()).toEqual([
        "player",
        "player",
      ]);

      reapplyMigration();

      const legacyAfter = await roster(legacy);
      expect(legacyAfter.size).toBe(2);
      expect(legacyAfter.get(founder.userId)).toBe("gm");
      expect(legacyAfter.get(friend.userId)).toBe("player");

      const hasGmAfter = await roster(hasGm);
      expect(hasGmAfter.size).toBe(2);
      expect(hasGmAfter.get(coFounder.userId)).toBe("player");
      expect(hasGmAfter.get(outsideGm.userId)).toBe("gm");

      expect((await roster(solo)).get(founder.userId)).toBe("player");

      // The repaired creator can now change the roster, as every GM can.
      const promote = await founder.client
        .from("campaign_members")
        .update({ role: "gm" })
        .eq("campaign_id", legacy)
        .eq("user_id", friend.userId)
        .select("user_id");
      expect(promote.error).toBeNull();
      expect(promote.data).toHaveLength(1);
    });
  }
);
