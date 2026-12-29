import { test, expect } from "./test";
import {
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The GM's journey from sign-in to first post, and a player's join by
 * link (retro of spec #250, bug #699). #250 ran 41 tickets with no
 * hands-on test, and a Playwright walkthrough of the shipped branch then
 * found 19 problems, two of them blockers the browser tests missed:
 * every test used co-op campaigns or an existing GM, so no test ever
 * followed the real first steps of a GM. This spec follows them. A new
 * user signs in, creates a guided campaign through the dialog, finds the
 * GM tools the creator must have -- bug #699 made the guided founder a
 * player, so the GM tools never appeared and the one control offered,
 * "Mark self as Guide", always ended in an error toast the database
 * refused -- and posts in character. A second test follows a player
 * joining by link to a way to the world's introduction.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

test.describe("gm journey", () => {
  let config: StackConfig;
  let people: E2EPerson[] = [];
  const campaignIds: string[] = [];
  const worlds: { id: string; owner: E2EPerson }[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
  });

  test.afterAll(async () => {
    for (const campaignId of campaignIds) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    for (const world of worlds) {
      try {
        await world.owner.client.from("worlds").delete().eq("id", world.id);
      } catch {
        // Cleanup only.
      }
    }
    await Promise.all(
      people.map((person) =>
        deletePerson(config, person.userId).catch(() => {})
      )
    );
    people = [];
  });

  test("a new user signs in, creates a guided campaign, and posts in character as its GM", async ({
    page,
  }) => {
    const gm = await createPerson(config, "e2e-journey-gm");
    people.push(gm);
    const campaignName = `E2E Journey GM ${Date.now()}`;
    const characterName = "E2E Journey Kira";

    // Sign in as the new user and land on the campaign list.
    await signInAs(page, config, gm, "/campaigns");
    await expect(
      page.getByRole("heading", { name: "Your Campaigns" })
    ).toBeVisible();

    // Create a guided campaign through the dialog, the way the app offers
    // it. Create stays disabled until the ruleset catalogue's first read
    // settles (#523), so wait for it rather than clicking into that window.
    await page
      .getByRole("button", { name: "Create a Campaign" })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Campaign Name", { exact: true }).fill(campaignName);
    await dialog.getByRole("button", { name: "With a GM" }).click();
    const create = dialog.getByRole("button", { name: "Create", exact: true });
    await expect(create).toBeEnabled();
    await create.click();
    await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
    await expect(
      page.getByRole("heading", { name: campaignName })
    ).toBeVisible();
    // The campaign page adds ?tab=chat to the URL; the id is its last
    // path segment.
    const campaignId = new URL(page.url()).pathname.split("/").pop() ?? "";
    campaignIds.push(campaignId);

    // The creator has the GM tools. The Assistant button renders only for
    // a campaign GM (GMAssistant gates on the campaign's gmIds), and the
    // settings menu shows items a guided player never sees.
    await expect(
      page.getByRole("button", { name: "Assistant" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Campaign Settings" }).click();
    const menu = page.getByRole("menu");
    await expect(
      menu.getByRole("menuitem", { name: "Edit Campaign" })
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name: "Step down as GM" })
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    // No control on the creator's screen ends in an error toast (#699).
    // Before the fix the guided founder was a player, and the one control
    // offered for that -- "Mark self as Guide" -- was always refused by
    // row-level security, so every click ended in an error toast. The
    // control is gone, and no error toast is showing after the controls
    // above (the app's error toasts are filled error Alerts inside the
    // notistack container, SnackbarProvider).
    await expect(
      page.getByRole("button", { name: "Mark self as Guide" })
    ).toHaveCount(0);
    await expect(
      page.locator(".notistack-SnackbarContainer .MuiAlert-filledError")
    ).toHaveCount(0);

    // The GM's one campaign character, seeded the way the chat specs seed
    // a player's: the in-character composer posts as the active
    // character. The insert names the campaign's ruleset, which the
    // database refuses to mismatch (#285).
    const { data: campaignRow, error: campaignError } = await gm.client
      .from("campaigns")
      .select("ruleset_id")
      .eq("id", campaignId)
      .single();
    if (campaignError || !campaignRow) {
      throw new Error(
        `e2e: could not read the campaign: ${campaignError?.message}`
      );
    }
    const { error: characterError } = await gm.client
      .from("characters")
      .insert({
        owner_id: gm.userId,
        name: characterName,
        campaign_id: campaignId,
        ruleset_id: (campaignRow as { ruleset_id: string }).ruleset_id,
      });
    if (characterError) {
      throw new Error(
        `e2e: could not create the GM's character: ${characterError.message}`
      );
    }
    await page.reload();
    await expect(
      page.getByRole("heading", { name: campaignName })
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();

    // The first post, in character, from the composer on the starting
    // in-character channel.
    const text = `The lantern is still lit ${Date.now()}`;
    await page.getByRole("textbox", { name: /Post in #/ }).fill(text);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await expect(page.getByText(characterName).first()).toBeVisible();

    // The whole journey raised no error toast.
    await expect(
      page.locator(".notistack-SnackbarContainer .MuiAlert-filledError")
    ).toHaveCount(0);
  });

  test("a player joins by link and lands with a way to the introduction", async ({
    page,
  }) => {
    const gm = await createPerson(config, "e2e-journey-host");
    const player = await createPerson(config, "e2e-journey-player");
    people.push(gm, player);
    const campaignName = `E2E Journey Join ${Date.now()}`;
    const worldName = "E2E Journey world";
    const introductionText = `E2E journey introduction ${Date.now()} the harbor bell rings`;

    // Setup (the journey under test is the player's): a guided campaign
    // whose world carries an introduction. The world row and the campaign
    // link are seeded as e2e/world-introduction.spec.ts seeds them; the
    // introduction is set at insert here instead of through the world
    // page's editor.
    const campaignId = await createCampaignAs(gm, campaignName, "guided");
    campaignIds.push(campaignId);
    const worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: worldName,
      owner_ids: [gm.userId],
      introduction: introductionText,
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    worlds.push({ id: worldId, owner: gm });
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }

    // The player opens the invite link and joins from the join screen.
    await signInAs(page, config, player, `/campaigns/${campaignId}/join`);
    await expect(
      page.getByRole("heading", { name: `Join ${campaignName}` })
    ).toBeVisible();
    await page
      .getByRole("button", { name: `Join ${campaignName}`, exact: true })
      .click();
    // Joining lands on the campaign sheet (the join screen redirects once
    // the roster row reaches the campaign list live).
    await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
    await expect(
      page.getByRole("heading", { name: campaignName })
    ).toBeVisible();

    // The player lands as a player: none of the GM tools.
    await expect(
      page.getByRole("button", { name: "Assistant" })
    ).toHaveCount(0);

    // A way to the introduction: the World tab opens the world sheet,
    // where the introduction reads.
    const sections = page.getByRole("tablist", { name: "Campaign sections" });
    await sections.getByRole("tab", { name: "World", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: worldName })
    ).toBeVisible();
    await expect(page.getByText(introductionText)).toBeVisible();
  });
});
