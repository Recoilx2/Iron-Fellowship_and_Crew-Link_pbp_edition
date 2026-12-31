import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  joinCampaignAs,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * A roll on a GM-only world random table shows only to GMs (#806):
 * the GM rolls a table not shared with players from chat with the
 * share switch showing on, the switch locks with its line while the
 * roll waits, the post reaches the GM and never the player, and a
 * shared table's roll follows the switch to the player as today.
 * Tables are inserted through the API, as in world-random-tables;
 * storage and row rules are the live tests' ground.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("GM-only random table rolls from chat", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const stamp = Date.now();
  const campaignName = `E2E GM-Only Tables ${stamp}`;
  const worldName = "E2E GM-Only Tables World";
  const gmOnlyName = `E2E Harbour Rumours ${stamp}`;
  const sharedName = `E2E Coast Weather ${stamp}`;
  const secretResult = `Secret whisper ${stamp}`;
  const calmResult = `Calm ${stamp}`;
  const stormResult = `Storm ${stamp}`;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-gm-only-gm");
    player = await createPerson(config, "e2e-gm-only-player");
    people = [gm, player];
    // Co-op makes the founder a GM, which the eye toggle needs.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: worldName,
      owner_ids: [gm.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }

    const { error: tablesError } = await gm.client
      .from("world_random_tables")
      .insert([
        {
          world_id: worldId,
          name: gmOnlyName,
          shared_with_players: false,
          die_size: 6,
          rows: [{ low: 1, high: 6, result: secretResult }],
        },
        {
          world_id: worldId,
          name: sharedName,
          shared_with_players: true,
          die_size: 6,
          rows: [
            { low: 1, high: 3, result: calmResult },
            { low: 4, high: 6, result: stormResult },
          ],
        },
      ]);
    if (tablesError) {
      throw new Error(
        `e2e: could not create world random tables: ${tablesError.message}`,
      );
    }
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
    }
    if (worldId) {
      try {
        await gm.client
          .from("world_random_tables")
          .delete()
          .eq("world_id", worldId);
        await gm.client.from("worlds").delete().eq("id", worldId);
      } catch {
        // Cleanup only.
      }
    }
    await Promise.all(
      people.map((person) =>
        deletePerson(config, person.userId).catch(() => undefined),
      ),
    );
    people = [];
  });

  async function rollTable(page: Page, tableName: string) {
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    await page.getByRole("button", { name: "Oracles", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder("Search oracles").fill(tableName);
    await expect(dialog.getByText(tableName)).toBeVisible();
    await dialog.getByText(tableName).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Rolled. Add text, then send.")).toBeVisible();
  }

  test("a GM-only table roll reaches the GM and never the player; a shared roll reaches the player", async ({
    browser,
  }) => {
    const gmContext = await browser.newContext({
      reducedMotion: "reduce",
    });
    const playerContext = await browser.newContext({
      reducedMotion: "reduce",
    });
    const gmPage = await gmContext.newPage();
    const playerPage = await playerContext.newPage();
    try {
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await signInAs(playerPage, config, player, campaignUrl(campaignId));

      // The GM rolls the GM-only table with the share switch on: the
      // switch locks on and says why while the roll waits.
      await rollTable(gmPage, gmOnlyName);
      await expect(
        gmPage.getByText("Rolls on GM-only tables show only to GMs."),
      ).toBeVisible();
      const lockedToggle = gmPage.getByRole("button", {
        name: "Rolls on GM-only tables show only to GMs",
      });
      await expect(lockedToggle).toBeDisabled();
      await expect(lockedToggle).toHaveAttribute("aria-pressed", "true");

      const secret = `secret harbour ${stamp}`;
      await gmPage.getByRole("textbox", { name: /Post in #/ }).fill(secret);
      await gmPage.getByRole("button", { name: "Send" }).click();
      await expect(gmPage.getByText(secret)).toBeVisible();
      // The collapsed roll card's one-liner carries the result; the
      // expanded card's paragraph stays hidden until tapped.
      await expect(gmPage.getByText(secretResult).first()).toBeVisible();

      // The shared table's roll follows the switch: no lock, no line,
      // and the post is on its way to the player.
      await rollTable(gmPage, sharedName);
      await expect(
        gmPage.getByText("Rolls on GM-only tables show only to GMs."),
      ).toHaveCount(0);
      await expect(
        gmPage.getByRole("button", { name: "Hide my rolls from players" }),
      ).toBeEnabled();
      const shared = `shared weather ${stamp}`;
      await gmPage.getByRole("textbox", { name: /Post in #/ }).fill(shared);
      await gmPage.getByRole("button", { name: "Send" }).click();
      await expect(gmPage.getByText(shared)).toBeVisible();

      // The player sees the shared post — proof live delivery has
      // passed the secret one — and never the secret roll or its text.
      await expect(playerPage.getByText(shared)).toBeVisible();
      await expect(
        playerPage.getByText(new RegExp(`${calmResult}|${stormResult}`)).first(),
      ).toBeVisible();
      await expect(playerPage.getByText(secret)).toHaveCount(0);
      await expect(
        playerPage.getByText(secretResult, { exact: true }),
      ).toHaveCount(0);
    } finally {
      await gmContext.close().catch(() => undefined);
      await playerContext.close().catch(() => undefined);
    }
  });
});
