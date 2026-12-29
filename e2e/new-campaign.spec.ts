import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";

/**
 * New campaign's first three steps at /campaigns/new (spec #707,
 * ticket #759): name and how you'll play, the rules, the adventure,
 * and the summary on step 4 each choice links back from. The
 * browser's Back moves between steps and a reload keeps the choices,
 * because the step and the choices ride in the address. At 390x844
 * each step passes the shared layout check with Next as the main
 * action; at 1440x900 it passes without the touch-size part.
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
  const campaignName = `Debts of Skarn ${Date.now()}`;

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
  });

  test.afterAll(async () => {
    if (adventureId) {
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

  test("at 390x844 steps 1 to 3 pass the layout check with Next as the main action", async ({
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
