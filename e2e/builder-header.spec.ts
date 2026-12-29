import type { Page } from "@playwright/test";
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
import { copyRulesetKeepingName } from "./rulesetCopyHelper";
import { layoutCheck } from "./layoutCheck";

/**
 * Both builders share one title style with a link back (spec #707,
 * ticket #751): each builder page is titled "Builder", shows the
 * target's kind and name under the title, and its back link opens
 * the target's page. On a phone the shared layout check passes
 * with the back link in view (its touch-size part included); on a
 * desktop it passes without that part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const adventureName = `E2E Builder Header Adventure ${stamp}`;

test.describe("the builder header", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let rulesetId = "";
  let adventureId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    // The copy's name is fixed, so a stale copy from an interrupted
    // earlier run would duplicate its heading on this stack: clear
    // every row under that name first (as the other builder specs do).
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    gm = await createPerson(config, "e2e-builder-header");

    const adventure = await gm.client
      .from("playsets")
      .insert({ name: adventureName, creator: gm.userId })
      .select("id")
      .single();
    if (adventure.error || !adventure.data) {
      throw new Error(
        `e2e: could not insert the adventure: ${adventure.error?.message}`
      );
    }
    adventureId = adventure.data.id;
  });

  test.afterAll(async () => {
    if (adventureId) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", adventureId)
        .then(() => undefined, () => undefined);
    }
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    if (rulesetId) {
      await adminClient(config).from("rulesets").delete().eq("id", rulesetId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => undefined);
    }
  });

  /** Copies Starforged as the GM and returns the copy's id. */
  async function copiedRulesetId(page: Page): Promise<string> {
    if (rulesetId) {
      return rulesetId;
    }
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    await copyRulesetKeepingName(page, "Starforged");
    const { data: copies, error } = await gm.client
      .from("rulesets")
      .select("id")
      .eq("name", "Copy of Starforged")
      .eq("creator", gm.userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !copies || copies.length === 0) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    rulesetId = (copies[0] as { id: string }).id;
    return rulesetId;
  }

  test("the ruleset builder shows Builder, the kind and name, and a back link that opens the ruleset page", async ({
    page,
  }) => {
    const id = await copiedRulesetId(page);
    await signInAs(page, config, gm, `/rulesets/${id}/builder`);

    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "Ruleset: Copy of Starforged",
        exact: true,
      })
    ).toBeVisible();

    const back = page.getByRole("link", {
      name: "Back to the ruleset",
      exact: true,
    });
    await expect(back).toHaveAttribute("href", `/rulesets/${id}`);
    await back.click();
    await expect(page).toHaveURL(new RegExp(`/rulesets/${id}$`));
    await expect(
      page.getByRole("heading", { name: "Copy of Starforged", exact: true }).first()
    ).toBeVisible();
  });

  test("the adventure builder shows Builder, the kind and name, and a back link that opens the adventure page", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/adventures/${adventureId}/builder`);

    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: `Adventure: ${adventureName}`,
        exact: true,
      })
    ).toBeVisible();

    const back = page.getByRole("link", {
      name: "Back to the adventure",
      exact: true,
    });
    await expect(back).toHaveAttribute("href", `/adventures/${adventureId}`);
    await back.click();
    await expect(page).toHaveURL(new RegExp(`/adventures/${adventureId}$`));
    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toHaveCount(0);
  });

  test("on a phone both builders pass the layout check with the back link in view, and on a desktop without the touch-size part", async ({
    page,
  }) => {
    const id = await copiedRulesetId(page);

    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, `/rulesets/${id}/builder`);
    const rulesetBack = page.getByRole("link", {
      name: "Back to the ruleset",
      exact: true,
    });
    await expect(rulesetBack).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    expect(
      await rulesetBack.evaluate((el) => el.getBoundingClientRect().height)
    ).toBeGreaterThanOrEqual(44);
    await layoutCheck(page, rulesetBack);

    await page.setViewportSize(DESKTOP);
    await layoutCheck(page, rulesetBack, { touchSize: false });

    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, `/adventures/${adventureId}/builder`);
    const adventureBack = page.getByRole("link", {
      name: "Back to the adventure",
      exact: true,
    });
    await expect(adventureBack).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    expect(
      await adventureBack.evaluate((el) => el.getBoundingClientRect().height)
    ).toBeGreaterThanOrEqual(44);
    await layoutCheck(page, adventureBack);

    await page.setViewportSize(DESKTOP);
    await layoutCheck(page, adventureBack, { touchSize: false });
  });
});
