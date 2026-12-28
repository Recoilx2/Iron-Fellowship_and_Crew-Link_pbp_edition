import { test, expect } from "./test";
import type { Page } from "@playwright/test";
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

/**
 * The rulesets page (spec #247, ticket #288): every signed-in user sees the
 * catalogue, a ruleset's creator sees its delete action and nobody else
 * does, deleting an unused own ruleset removes it, and deleting one a
 * campaign uses shows the in-use message and keeps it. The page is linked
 * from the main settings menu (decision #299). A user ruleset names its
 * creator; an orphaned one (its creator deleted) is marked "creator
 * removed" and offers no delete (#305, #455).
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("rulesets page", () => {
  // Deleting an in-use ruleset is refused 409, which is what this spec
  // asserts; the browser logs that refused request. Declared here, for
  // this spec only (#986).
  test.use({
    allowedConsoleStatuses: {
      statuses: [
        {
          status: 409,
          reason:
            "this spec clicks Delete on an in-use ruleset and asserts the refusal the server answers 409; the browser logs that refused request",
        },
      ],
    },
  });
  let config: StackConfig;
  let gm: E2EPerson;
  let otherPerson: E2EPerson;
  let ownRulesetId = "";
  let inUseRulesetId = "";
  let otherRulesetId = "";
  let orphanRulesetId = "";
  let campaignId = "";
  const stamp = Date.now();
  const ownName = `E2E Own Ruleset ${stamp}`;
  const inUseName = `E2E In-use Ruleset ${stamp}`;
  const otherName = `E2E Other Ruleset ${stamp}`;
  const orphanName = `E2E Orphan Ruleset ${stamp}`;
  const campaignName = `E2E Rulesets Campaign ${stamp}`;
  // A person's tag is their profile display name (see fixtures).
  const otherTag = "e2e-rulesets-other";

  async function createUserRuleset(
    person: E2EPerson,
    name: string
  ): Promise<string> {
    const { data, error } = await person.client
      .from("rulesets")
      .insert({
        name,
        creator: person.userId,
        source: "user",
        content: { _id: "e2e-rulesets-page", type: "ruleset" },
        settings: {},
      })
      .select()
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not create ruleset: ${error?.message}`);
    }
    return data.id;
  }

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-page");
    ownRulesetId = await createUserRuleset(gm, ownName);
    inUseRulesetId = await createUserRuleset(gm, inUseName);
    otherPerson = await createPerson(config, otherTag);
    otherRulesetId = await createUserRuleset(otherPerson, otherName);
    // Deleting the creator clears the row's creator link (#305): the row
    // stays, orphaned, with nobody able to edit or delete it.
    const gonePerson = await createPerson(config, "e2e-rulesets-gone");
    orphanRulesetId = await createUserRuleset(gonePerson, orphanName);
    await deletePerson(config, gonePerson.userId);
    const { data, error } = await gm.client.rpc("create_campaign", {
      cname: campaignName,
      ctype: "co-op",
      cruleset: inUseRulesetId,
    });
    if (error || !data) {
      throw new Error(`e2e: could not create campaign: ${error?.message}`);
    }
    campaignId = Array.isArray(data) ? data[0] : data;
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    for (const rulesetId of [ownRulesetId, inUseRulesetId]) {
      if (rulesetId) {
        await gm.client.from("rulesets").delete().eq("id", rulesetId);
      }
    }
    if (otherPerson && otherRulesetId) {
      await otherPerson.client.from("rulesets").delete().eq("id", otherRulesetId);
    }
    if (orphanRulesetId) {
      // No creator remains who could delete it, so the service key does.
      await adminClient(config)
        .from("rulesets")
        .delete()
        .eq("id", orphanRulesetId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  async function openSettingsMenu(page: Page): Promise<void> {
    await page.getByRole("button", { name: "User Settings" }).first().click();
    await expect(
      page.getByRole("menuitem", { name: "Rulesets" })
    ).toBeVisible();
  }

  test("lists the catalogue, offers delete only to the creator, and refuses an in-use ruleset", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");

    await expect(
      page.getByRole("heading", { name: "Rulesets", exact: true })
    ).toBeVisible();
    // The built-ins are listed for every signed-in user.
    await expect(
      page.getByRole("heading", { name: "Ironsworn", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Built-in", { exact: true }).first()).toBeVisible();

    // User rulesets name their creator; the orphaned one is marked.
    await expect(
      page.getByRole("heading", { name: otherName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: orphanName, exact: true })
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: ownName })
        .getByText(`User ruleset by ${gm.tag}`)
    ).toBeVisible();
    await expect(page.getByText(`User ruleset by ${otherTag}`)).toBeVisible();
    await expect(page.getByText(/creator removed/)).toBeVisible();

    // Delete appears only on the signed-in creator's own rulesets: not on
    // built-ins, not on another user's ruleset, not on an orphaned one.
    await expect(
      page.getByRole("button", { name: `Delete ${ownName}` })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete Ironsworn" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Delete Starforged" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Delete ${otherName}` })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Delete ${orphanName}` })
    ).toHaveCount(0);

    // Deleting the ruleset the campaign uses is refused, plainly, and the
    // row stays.
    await page.getByRole("button", { name: `Delete ${inUseName}` }).click();
    await expect(
      page.getByText("This ruleset is in use by a campaign or character")
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: inUseName, exact: true })
    ).toBeVisible();

    // Deleting the unused own ruleset removes it.
    await page.getByRole("button", { name: `Delete ${ownName}` }).click();
    await expect(
      page.getByRole("heading", { name: ownName, exact: true })
    ).toHaveCount(0);
  });

  test("the settings menu links to the rulesets page", async ({ page }) => {
    await signInAs(page, config, gm, "/campaigns");
    await openSettingsMenu(page);
    await page.getByRole("menuitem", { name: "Rulesets" }).click();
    await expect(page).toHaveURL(/\/rulesets$/);
    await expect(
      page.getByRole("heading", { name: "Rulesets", exact: true })
    ).toBeVisible();
  });
});
