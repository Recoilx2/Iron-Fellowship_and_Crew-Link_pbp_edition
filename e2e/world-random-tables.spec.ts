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
 * A world's random tables roll like oracles in its campaigns (#369):
 * tables inserted through the API show in the campaign's oracles
 * list grouped under the world's name, the GM rolls one and the roll
 * posts to chat, and a player sees only the shared table. Storage
 * and its sharing rules are #390's live tests; this proves the
 * browser path from the listener through the rules store to a chat
 * post.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("world random tables as oracles", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const stamp = Date.now();
  const campaignName = `E2E World Random Tables ${stamp}`;
  const worldName = "E2E Random Tables World";
  const sharedName = `E2E Shared Weather ${stamp}`;
  const hiddenName = `E2E Hidden Harbor ${stamp}`;
  const calmResult = `Calm ${stamp}`;
  const stormResult = `Storm ${stamp}`;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-world-tables-gm");
    player = await createPerson(config, "e2e-world-tables-player");
    people = [gm, player];
    campaignId = await createCampaignAs(gm, campaignName);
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
          name: sharedName,
          shared_with_players: true,
          die_size: 6,
          rows: [
            { low: 1, high: 3, result: calmResult },
            { low: 4, high: 6, result: stormResult },
          ],
        },
        {
          world_id: worldId,
          name: hiddenName,
          shared_with_players: false,
          die_size: 6,
          rows: [
            { low: 1, high: 6, result: `Hidden ${stamp}` },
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

  async function openOracles(page: Page) {
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    await page.getByRole("button", { name: "Oracles", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    return dialog;
  }

  test("the GM finds the world's tables under its name, rolls one into chat, and a player sees only the shared table", async ({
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
      // The GM opens the campaign's oracles list: the world's tables
      // sit in one group under the world's name, shared and hidden.
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      const gmDialog = await openOracles(gmPage);
      await gmDialog.getByPlaceholder("Search oracles").fill(sharedName);
      await expect(gmDialog.getByText(worldName)).toBeVisible();
      await expect(gmDialog.getByText(sharedName)).toBeVisible();
      await gmDialog.getByPlaceholder("Search oracles").fill(hiddenName);
      await expect(gmDialog.getByText(hiddenName)).toBeVisible();
      await gmDialog.getByPlaceholder("Search oracles").fill(sharedName);

      // Rolling the shared table attaches it to the draft; sending
      // posts the roll to chat with its result.
      await gmDialog.getByText(sharedName).click();
      await expect(gmDialog).toHaveCount(0);
      await expect(gmPage.getByText("Rolled. Add text, then send.")).toBeVisible();
      const message = `Weather over the harbor ${stamp}`;
      await gmPage.getByRole("textbox", { name: /Post in #/ }).fill(message);
      await gmPage.getByRole("button", { name: "Send" }).click();
      await expect(gmPage.getByText(message)).toBeVisible();
      await expect(
        gmPage.getByText(new RegExp(`${calmResult}|${stormResult}`)).first(),
      ).toBeVisible();

      // The player sees only the shared table, grouped the same way.
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      const playerDialog = await openOracles(playerPage);
      await playerDialog.getByPlaceholder("Search oracles").fill(sharedName);
      await expect(playerDialog.getByText(worldName)).toBeVisible();
      await expect(playerDialog.getByText(sharedName)).toBeVisible();
      await playerDialog.getByPlaceholder("Search oracles").fill(hiddenName);
      await expect(playerDialog.getByText(hiddenName)).toHaveCount(0);
    } finally {
      await gmContext.close().catch(() => undefined);
      await playerContext.close().catch(() => undefined);
    }
  });
});
