import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";

/**
 * New campaign's four steps at /campaigns/new (spec #707, tickets
 * #759 and #731): name and how you'll play, the rules, the adventure,
 * and step 4's summary, where Create campaign makes the campaign
 * (from the picked adventure when there is one) and shows its join
 * link. The browser's Back moves between steps and a reload keeps
 * the choices, because the step and the choices ride in the address;
 * the created campaign's id rides there too, so a reload never
 * creates a second one. At 390x844 each step passes the shared
 * layout check with its main action (Next, then Create campaign,
 * then Open the campaign); at 1440x900 it passes without the
 * touch-size part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test.describe("new campaign steps 1 to 3", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let adventureId: string;
  const adventureName = `The Salt Ledger ${Date.now()}`;
  const adventureDescription = "A ledger of tides and debts.";
  const adventureNpcName = `Salt Ledger Keeper ${Date.now()}`;
  const campaignName = `Debts of Skarn ${Date.now()}`;
  const createdCampaignIds: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-new-campaign");
    const { data, error } = await adminClient(config)
      .from("playsets")
      .insert({
        name: adventureName,
        creator: gm.userId,
        description: adventureDescription,
      })
      .select("id")
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not insert the adventure: ${error?.message}`);
    }
    adventureId = data.id;

    // One of the adventure's people: starting a campaign from this
    // adventure must land this NPC in the new campaign's world.
    const { error: npcError } = await gm.client.from("playset_npcs").insert({
      playset_id: adventureId,
      name: adventureNpcName,
      voice: "Speaks in tide-table numbers.",
      shared_with_players: true,
    });
    if (npcError) {
      throw new Error(
        `e2e: could not insert the adventure's person: ${npcError.message}`
      );
    }
  });

  test.afterAll(async () => {
    for (const campaignId of createdCampaignIds) {
      const { data } = await adminClient(config)
        .from("campaigns")
        .select("world_id")
        .eq("id", campaignId)
        .maybeSingle();
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
      if (data?.world_id) {
        await adminClient(config)
          .from("worlds")
          .delete()
          .eq("id", data.world_id);
      }
    }
    if (adventureId) {
      await adminClient(config)
        .from("playset_npcs")
        .delete()
        .eq("playset_id", adventureId);
      await adminClient(config).from("playsets").delete().eq("id", adventureId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("goes through steps 1 to 3 to the summary, with Back and a reload keeping the choices", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/campaigns/new");

    await expect(
      page.getByRole("heading", { name: "New campaign", level: 1 })
    ).toBeVisible();
    await expect(page.getByText("Step 1 of 4")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Name your campaign" })
    ).toBeVisible();

    // With a GM is chosen at the start; Next waits for a name.
    const withGm = page.locator("button", { hasText: "With a GM" }).first();
    await expect(withGm).toHaveAttribute("aria-pressed", "true");
    const nextRules = page.getByRole("button", { name: "Next: Rules" });
    await expect(nextRules).toBeDisabled();

    await page.getByLabel("Campaign name").fill(campaignName);
    await expect(nextRules).toBeEnabled();
    await page.locator("button", { hasText: "Co-op" }).first().click();
    await expect(withGm).toHaveAttribute("aria-pressed", "false");
    await nextRules.click();

    // Step 2 starts on Ironsworn; Starforged is picked instead.
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Pick the rules" })
    ).toBeVisible();
    await expect(
      page.getByRole("radio", { name: /Ironsworn/ })
    ).toBeChecked();
    await page.getByRole("radio", { name: /^Starforged Built in/ }).check();
    await page.getByRole("button", { name: "Next: Adventure" }).click();

    // Step 3 starts on no adventure, open play.
    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Choose an adventure" })
    ).toBeVisible();
    await expect(
      page.getByRole("radio", { name: /No adventure \(open play\)/ })
    ).toBeChecked();
    await expect(page.getByText(adventureDescription)).toBeVisible();
    await page
      .getByRole("radio", { name: new RegExp(adventureName) })
      .check();

    // The browser's Back shows step 2 with Starforged still chosen.
    await page.goBack();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await expect(
      page.getByRole("radio", { name: /^Starforged Built in/ })
    ).toBeChecked();
    await page.getByRole("button", { name: "Next: Adventure" }).click();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();

    // Back returned to the step-2 entry, which predates the adventure
    // pick, so pick it again; the reload below then keeps it.
    await page
      .getByRole("radio", { name: new RegExp(adventureName) })
      .check();

    // A reload on step 3 keeps the name, the way of playing and the rules.
    await page.reload();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    await expect(
      page.getByRole("radio", { name: new RegExp(adventureName) })
    ).toBeChecked();
    await page.getByRole("button", { name: "Next: Invite" }).click();

    // Step 4 summarises the four choices.
    await expect(page.getByText("Step 4 of 4")).toBeVisible();
    await expect(page.getByText(campaignName)).toBeVisible();
    await expect(page.getByText("Co-op").first()).toBeVisible();
    await expect(page.getByText("Starforged").first()).toBeVisible();
    await expect(page.getByText(adventureName)).toBeVisible();

    // Each summary choice links back to its step.
    await page.getByRole("link", { name: "Change rules" }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await expect(
      page.getByRole("radio", { name: /^Starforged Built in/ })
    ).toBeChecked();
  });

  test("from New campaign on the Campaigns page, the four steps create a guided Ironsworn campaign and Open opens it", async ({
    page,
  }) => {
    const saltmereName = `Saltmere sessions ${Date.now()}`;
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/campaigns");
    await expect(
      page.getByRole("heading", { name: "Your Campaigns" })
    ).toBeVisible();

    await page.getByRole("link", { name: "New campaign" }).first().click();
    await expect(page.getByText("Step 1 of 4")).toBeVisible();
    // With a GM is chosen at the start.
    const withGm = page.locator("button", { hasText: "With a GM" }).first();
    await expect(withGm).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("Campaign name").fill(saltmereName);
    await page.getByRole("button", { name: "Next: Rules" }).click();

    // Ironsworn and no adventure are the starting choices.
    await expect(
      page.getByRole("radio", { name: /Ironsworn/ })
    ).toBeChecked();
    await page.getByRole("button", { name: "Next: Adventure" }).click();
    await expect(
      page.getByRole("radio", { name: /No adventure \(open play\)/ })
    ).toBeChecked();
    await page.getByRole("button", { name: "Next: Invite" }).click();

    // No join link before the campaign exists.
    await expect(page.getByLabel("Join link")).toHaveCount(0);
    await page.getByRole("button", { name: "Create campaign" }).click();

    const joinField = page.getByLabel("Join link");
    await expect(joinField).toHaveValue(/\/campaigns\/[^/]+\/join$/);
    const joinValue = await joinField.inputValue();
    const campaignId = new URL(joinValue).pathname.split("/")[2] ?? "";
    expect(campaignId).not.toBe("");
    createdCampaignIds.push(campaignId);

    await page
      .context()
      .grantPermissions(["clipboard-write", "clipboard-read"]);
    await page.getByRole("button", { name: "Copy" }).click();
    await expect
      .poll(
        async () =>
          page.evaluate(() => navigator.clipboard.readText()),
        { timeout: 10000 }
      )
      .toBe(joinValue);

    // A reload of step 4 finds the campaign already made: Open the
    // campaign and the same join link, and no second Create.
    await page.reload();
    await expect(page.getByLabel("Join link")).toHaveValue(joinValue);
    await expect(
      page.getByRole("button", { name: "Create campaign" })
    ).toHaveCount(0);

    // Browser Back lands on step 3's older entry (no campaign param
    // there); Next from it must find the same campaign, not make
    // another one.
    await page.goBack();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    await page.getByRole("button", { name: "Next: Invite" }).click();
    await expect(page.getByText("Step 4 of 4")).toBeVisible();
    await expect(page.getByLabel("Join link")).toHaveValue(joinValue);
    await expect(
      page.getByRole("button", { name: "Create campaign" })
    ).toHaveCount(0);

    const openCampaign = page.getByRole("button", {
      name: "Open the campaign",
    });
    await expect(openCampaign).toBeVisible();
    await openCampaign.click();

    await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
    await expect(
      page.getByRole("heading", { name: saltmereName })
    ).toBeVisible();

    const { data: campaignRow, error: campaignError } = await gm.client
      .from("campaigns")
      .select("name,type,ruleset_id")
      .eq("id", campaignId)
      .single();
    expect(campaignError).toBeNull();
    expect(campaignRow?.name).toBe(saltmereName);
    expect(campaignRow?.type).toBe("guided");
    expect(campaignRow?.ruleset_id).toBe("classic");
  });

  test("picking an adventure in step 3 creates the campaign from it, with its people in the new campaign's world", async ({
    page,
  }) => {
    const adventureCampaignName = `Adventure sessions ${Date.now()}`;
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/campaigns/new");
    await page.getByLabel("Campaign name").fill(adventureCampaignName);
    await page.getByRole("button", { name: "Next: Rules" }).click();
    await page.getByRole("button", { name: "Next: Adventure" }).click();
    await page
      .getByRole("radio", { name: new RegExp(adventureName) })
      .check();
    await page.getByRole("button", { name: "Next: Invite" }).click();

    await page.getByRole("button", { name: "Create campaign" }).click();
    await expect(page.getByLabel("Join link")).toHaveValue(
      /\/campaigns\/[^/]+\/join$/
    );
    await page.getByRole("button", { name: "Open the campaign" }).click();
    await expect(
      page.getByRole("heading", { name: adventureCampaignName })
    ).toBeVisible();
    const campaignId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(campaignId).not.toBe("");
    createdCampaignIds.push(campaignId);

    // The adventure's person is in the new campaign's world.
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(adventureNpcName)).toBeVisible();
  });

  test("at 390x844 every step passes the layout check with its main action, Create campaign then Open the campaign on step 4", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, "/campaigns/new");

    const nextRules = page.getByRole("button", { name: "Next: Rules" });
    await expect(nextRules).toBeVisible();
    await layoutCheck(page, nextRules);

    await page.getByLabel("Campaign name").fill(campaignName);
    await nextRules.click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    const nextAdventure = page.getByRole("button", {
      name: "Next: Adventure",
    });
    await expect(
      page.getByRole("radio", { name: /Ironsworn/ })
    ).toBeChecked();
    await layoutCheck(page, nextAdventure);

    await nextAdventure.click();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    const nextInvite = page.getByRole("button", { name: "Next: Invite" });
    await expect(
      page.getByRole("radio", { name: /No adventure \(open play\)/ })
    ).toBeChecked();
    await layoutCheck(page, nextInvite);

    // Step 4: Create campaign is the main action, then, once the
    // campaign exists, Open the campaign is.
    await nextInvite.click();
    await expect(page.getByText("Step 4 of 4")).toBeVisible();
    const createCampaign = page.getByRole("button", {
      name: "Create campaign",
    });
    await expect(createCampaign).toBeVisible();
    await layoutCheck(page, createCampaign);

    await createCampaign.click();
    const joinField = page.getByLabel("Join link");
    await expect(joinField).toHaveValue(/\/campaigns\/[^/]+\/join$/);
    const joinValue = await joinField.inputValue();
    const campaignId = new URL(joinValue).pathname.split("/")[2] ?? "";
    expect(campaignId).not.toBe("");
    createdCampaignIds.push(campaignId);

    const openCampaign = page.getByRole("button", {
      name: "Open the campaign",
    });
    await expect(openCampaign).toBeVisible();
    // At phone width the join field spans the width on its own row,
    // with Copy below it at touch size.
    const joinWidth = await joinField.evaluate((el) =>
      el.getBoundingClientRect().width
    );
    expect(joinWidth).toBeGreaterThan(300);
    const copyHeight = await page
      .getByRole("button", { name: "Copy" })
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(copyHeight).toBeGreaterThanOrEqual(44);
    await layoutCheck(page, openCampaign);
  });

  test("at 1440x900 steps 1 to 3 pass the layout check without its touch-size part", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/campaigns/new");

    const nextRules = page.getByRole("button", { name: "Next: Rules" });
    await expect(nextRules).toBeVisible();
    await layoutCheck(page, nextRules, { touchSize: false });

    await page.getByLabel("Campaign name").fill(campaignName);
    await nextRules.click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    const nextAdventure = page.getByRole("button", {
      name: "Next: Adventure",
    });
    await expect(nextAdventure).toBeVisible();
    await layoutCheck(page, nextAdventure, { touchSize: false });

    await nextAdventure.click();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    const nextInvite = page.getByRole("button", { name: "Next: Invite" });
    await expect(nextInvite).toBeVisible();
    await layoutCheck(page, nextInvite, { touchSize: false });
  });
});
