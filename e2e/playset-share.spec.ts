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
import { createPlaysetThroughUi } from "./playsetSteps";
import { layoutCheck } from "./layoutCheck";
import type { Page } from "@playwright/test";

/**
 * An adventure's creator shares it with the other GMs on the server
 * from its page (#829, spec #708): in the Rules and filters section,
 * under the suggested ruleset field, the creator's switch saves on
 * change through the adventure update call. A second GM's New
 * campaign adventure step does not list the new adventure while it
 * is private, lists it after the creator turns sharing on, and does
 * not list it again after it is turned off. At 390x844 the switch
 * spans the section's width, is at least 44 px high, and the shared
 * layout check passes on the section. Nobody else sees the switch.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
// MUI's switch input exposes the checkbox role, as the form
// switches other specs toggle do.
const SWITCH_LABEL = "Share with other GMs on this server";
const ON_LINE =
  "Other GMs can see this adventure and start campaigns from it, and the campaigns they start can read its book and pictures.";
const OFF_LINE = "Campaigns already started from it keep working.";

/** Polls the stored shared flag until it matches, proving a save landed. */
async function expectStoredShared(
  config: StackConfig,
  playsetId: string,
  expected: boolean
) {
  await expect
    .poll(
      async () => {
        const { data, error } = await adminClient(config)
          .from("playsets")
          .select("shared")
          .eq("id", playsetId)
          .maybeSingle();
        if (error) throw error;
        return data?.shared;
      },
      { timeout: 15_000 }
    )
    .toBe(expected);
}

/**
 * Opens a second GM's New campaign steps at the adventure step
 * (step 3) and returns that step's radio locator for the named
 * adventure, so the caller can assert whether it is listed.
 */
async function adventureRadioOnStep3(
  page: Page,
  config: StackConfig,
  secondGm: E2EPerson,
  campaignName: string,
  adventureName: string
) {
  await signInAs(page, config, secondGm, "/campaigns/new");
  await expect(
    page.getByRole("heading", { name: "Name your campaign" })
  ).toBeVisible();
  await page.getByLabel("Campaign name").fill(campaignName);
  await page.getByRole("button", { name: "Next: Rules" }).click();
  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  await page.getByRole("button", { name: "Next: Adventure" }).click();
  await expect(page.getByText("Step 3 of 4")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Choose an adventure" })
  ).toBeVisible();
  return page.getByRole("radio", { name: new RegExp(adventureName) });
}

test.describe("playset sharing switch", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let secondGm: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-share-creator");
    secondGm = await createPerson(config, "e2e-playset-share-second-gm");
  });

  test.afterAll(async () => {
    if (config) {
      for (const name of createdPlaysetNames) {
        await adminClient(config).from("playsets").delete().eq("name", name);
      }
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (secondGm) {
      await deletePerson(config, secondGm.userId).catch(() => {});
    }
  });

  test("a second GM's adventure step lists the adventure only while the creator shares it", async ({
    page,
  }) => {
    const playsetName = `E2E Share Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const shareSwitch = page.getByRole("checkbox", { name: SWITCH_LABEL });
    await expect(
      page.getByText(SWITCH_LABEL, { exact: true })
    ).toBeVisible();
    await expect(shareSwitch).not.toBeChecked();
    await expect(page.getByText(OFF_LINE)).toBeVisible();
    await expect(page.getByText(ON_LINE)).toHaveCount(0);

    // The switch sits under the suggested ruleset field and above
    // the Content filters heading.
    const picker = page.getByLabel("Suggested ruleset", { exact: true });
    const filtersHeading = page.getByRole("heading", {
      name: "Content filters",
    });
    await expect
      .poll(async () => {
        const [pickerTop, switchTop, filtersTop] = await Promise.all([
          picker.evaluate((el) => el.getBoundingClientRect().top),
          shareSwitch.evaluate((el) => {
            const label = el.closest("label");
            return (label ?? el).getBoundingClientRect().top;
          }),
          filtersHeading.evaluate((el) => el.getBoundingClientRect().top),
        ]);
        return pickerTop < switchTop && switchTop < filtersTop;
      })
      .toBe(true);

    // Private: the second GM's adventure step does not list it.
    const radio = await adventureRadioOnStep3(
      page,
      config,
      secondGm,
      `E2E Share Private ${stamp}`,
      playsetName
    );
    await expect(radio).toHaveCount(0);

    // The creator turns sharing on; the save lands in the row.
    await signInAs(page, config, creator, `/adventures/${playsetId}`);
    await page.getByRole("checkbox", { name: SWITCH_LABEL }).click();
    await expectStoredShared(config, playsetId, true);
    await expect(
      page.getByRole("checkbox", { name: SWITCH_LABEL })
    ).toBeChecked();
    await expect(page.getByText(ON_LINE)).toBeVisible();

    // Shared: the second GM's adventure step lists it.
    const sharedRadio = await adventureRadioOnStep3(
      page,
      config,
      secondGm,
      `E2E Share Shared ${stamp}`,
      playsetName
    );
    await expect(sharedRadio).toBeVisible();

    // The creator turns sharing off again.
    await signInAs(page, config, creator, `/adventures/${playsetId}`);
    await page.getByRole("checkbox", { name: SWITCH_LABEL }).click();
    await expectStoredShared(config, playsetId, false);
    await expect(
      page.getByRole("checkbox", { name: SWITCH_LABEL })
    ).not.toBeChecked();
    await expect(page.getByText(OFF_LINE)).toBeVisible();

    // Private again: the second GM's adventure step no longer lists it.
    const privateRadio = await adventureRadioOnStep3(
      page,
      config,
      secondGm,
      `E2E Share Private Again ${stamp}`,
      playsetName
    );
    await expect(privateRadio).toHaveCount(0);
  });

  test("nobody else sees the switch on a shared adventure", async ({ page }) => {
    const playsetName = `E2E Share Outsider ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    await page.getByRole("checkbox", { name: SWITCH_LABEL }).click();
    await expectStoredShared(config, playsetId, true);

    await signInAs(page, config, secondGm, `/adventures/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(page.getByRole("checkbox", { name: SWITCH_LABEL })).toHaveCount(
      0
    );
    await expect(
      page.getByLabel(SWITCH_LABEL, { exact: true })
    ).toHaveCount(0);
    await expect(page.getByText(ON_LINE)).toHaveCount(0);
    await expect(page.getByText(OFF_LINE)).toHaveCount(0);
  });

  test("at 390x844 the switch spans the width, is at least 44 px high, and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Share Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Rules and filters/ })
      .click();

    const shareSwitch = page.getByRole("checkbox", { name: SWITCH_LABEL });
    await expect(
      page.getByText(SWITCH_LABEL, { exact: true })
    ).toBeVisible();
    await expect(page.getByText(OFF_LINE)).toBeVisible();

    // Spans the section's width (the phone viewport minus its
    // padding) and meets the 44 px touch height, measured on the
    // switch's label row.
    await expect
      .poll(async () => {
        return shareSwitch.evaluate((el) => {
          const label = el.closest("label");
          const rect = (label ?? el).getBoundingClientRect();
          return rect.width > 300 && rect.height >= 44;
        });
      })
      .toBe(true);

    // The switch itself sits below the fold on a phone (the header
    // and banner come first), so the layout check's main action is
    // the header's Start campaign button, in view on load; the
    // check still measures every control in the section, the
    // switch included.
    await layoutCheck(
      page,
      page.getByRole("button", { name: "Start campaign" })
    );
  });
});
