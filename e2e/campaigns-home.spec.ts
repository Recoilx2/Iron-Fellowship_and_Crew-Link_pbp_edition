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
import { layoutCheck } from "./layoutCheck";

/**
 * The campaigns home (spec #707, ticket #749): opening a campaign
 * records it on this device, so / leads with it in a hero card whose
 * Continue opens it, and /campaigns shows the same screen. At
 * 390x844 the home passes the shared layout check with Continue as
 * the main action (New campaign when there are no campaigns); at
 * 1440x900 it passes without the touch-size part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test.describe("campaigns home", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let saltmereId: string;
  let otherId: string;
  const saltmereName = `Saltmere sessions ${Date.now()}`;
  const otherName = `Quiet Harbour ${Date.now()}`;
  const createdCampaignIds: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-campaigns-home");
    saltmereId = await createCampaignAs(
      gm,
      saltmereName,
      "guided",
      "classic"
    );
    createdCampaignIds.push(saltmereId);
    otherId = await createCampaignAs(gm, otherName, "guided", "classic");
    createdCampaignIds.push(otherId);
  });

  test.afterAll(async () => {
    for (const campaignId of createdCampaignIds) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("opening a campaign puts it first on / with Continue, and /campaigns shows the same screen", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    // Opening the campaign is what records it on this device.
    await signInAs(page, config, gm, `/campaigns/${saltmereId}`);
    await expect(
      page.getByRole("heading", { name: saltmereName })
    ).toBeVisible();

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Welcome back/ })
    ).toBeVisible();
    await expect(page.getByText("Ironsworn").first()).toBeVisible();
    await expect(page.getByText("GM").first()).toBeVisible();

    // Saltmere comes before the other campaign on the page.
    await expect
      .poll(async () => {
        const text = await page.evaluate(
          () => document.body.innerText
        );
        return text.indexOf(saltmereName) - text.indexOf(otherName);
      })
      .toBeLessThan(0);

    const heroContinue = page
      .getByRole("link", { name: "Continue" })
      .first();
    await expect(heroContinue).toHaveAttribute(
      "href",
      `/campaigns/${saltmereId}`
    );
    await heroContinue.click();
    // The campaign page adds ?tab=chat to its address.
    await expect(page).toHaveURL(
      new RegExp(`/campaigns/${saltmereId}(\\?|$)`)
    );
    await expect(
      page.getByRole("heading", { name: saltmereName })
    ).toBeVisible();

    // /campaigns is the same screen, hero first.
    await page.goto("/campaigns");
    await expect(
      page.getByRole("heading", { name: /Welcome back/ })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Continue" }).first()
    ).toHaveAttribute("href", `/campaigns/${saltmereId}`);
  });

  test("at 390x844 the home passes the layout check with Continue as the main action", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, `/campaigns/${saltmereId}`);
    await expect(
      page.getByRole("heading", { name: saltmereName })
    ).toBeVisible();

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Welcome back/ })
    ).toBeVisible();
    await layoutCheck(
      page,
      page.getByRole("link", { name: "Continue" }).first()
    );
  });

  test("at 390x844 with no campaigns the layout check's main action is New campaign", async ({
    page,
  }) => {
    const newcomer = await createPerson(config, "e2e-campaigns-home-new");
    try {
      await page.setViewportSize(PHONE);
      await signInAs(page, config, newcomer, "/");
      await expect(page.getByText("No campaigns yet")).toBeVisible();
      // The empty state's New campaign is the last of that name in
      // the DOM (the header's is hidden on a phone).
      await layoutCheck(
        page,
        page.getByRole("link", { name: "New campaign" }).last()
      );
    } finally {
      await deletePerson(config, newcomer.userId).catch(() => {});
    }
  });

  test("at 1440x900 the home passes the layout check without its touch-size part", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, `/campaigns/${otherId}`);
    await expect(
      page.getByRole("heading", { name: otherName })
    ).toBeVisible();

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Welcome back/ })
    ).toBeVisible();
    await layoutCheck(
      page,
      page.getByRole("link", { name: "Continue" }).first(),
      { touchSize: false }
    );
  });
});
