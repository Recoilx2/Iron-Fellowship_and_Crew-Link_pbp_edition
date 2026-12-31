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
import { shareAdventure } from "./adventureSharing";

/**
 * One playset's plot steps (#367, spec #250): three steps inserted
 * through the API as their creator show in order in the creator's
 * Plot steps section; the creator moves the third step to first and
 * the order survives a reload. Another signed-in user's view has no
 * Plot steps section at all, and the creator's delete takes a step
 * out of the section.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Playset Plot Steps ${stamp}`;
const firstTitle = `E2E tide floods ${stamp}`;
const secondTitle = `E2E lights out ${stamp}`;
const thirdTitle = `E2E confession ${stamp}`;

test.describe("playset plot steps", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId: string;
  let secondStepId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-plot-steps-creator");
    otherPerson = await createPerson(config, "e2e-playset-plot-steps-other");

    // The playset and its plot steps all arrive through the API as
    // the creator, as the builder or import would insert them (later
    // tickets).
    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };

    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    playsetId = playset.data!.id;
    await shareAdventure(config, playsetId);

    const steps = [
      { title: firstTitle, summary: "Water takes the lower streets.", sort_order: 0 },
      { title: secondTitle, summary: "The harbour darkens.", sort_order: 1 },
      {
        title: thirdTitle,
        summary: "She was once a pirate.",
        details: "Only Miri knows the vault key.",
        sort_order: 2,
      },
    ];
    for (const step of steps) {
      const inserted = await creator.client
        .from("playset_plot_steps")
        .insert({ playset_id: playsetId, ...step })
        .select("id")
        .single();
      failOn("plot step", inserted.error?.message);
      if (step.title === secondTitle) {
        secondStepId = inserted.data!.id;
      }
    }
  });

  test.afterAll(async () => {
    if (config && playsetId) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", playsetId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("the creator sees the three steps in order, moves the third to first, and the order survives a reload", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: "Plot steps", exact: true })
    ).toBeVisible();
    const first = page.getByRole("heading", { name: firstTitle, exact: true });
    const third = page.getByRole("heading", {
      name: thirdTitle,
      exact: true,
    });
    await expect(first).toBeVisible();
    await expect(page.getByText("Water takes the lower streets.")).toBeVisible();
    await expect(page.getByText("Only Miri knows the vault key.")).toBeVisible();

    const yOf = async (title: string) => {
      // eslint-disable-next-line no-restricted-syntax -- headings are asserted visible above and the list is static while read
      const box = await page
        .getByRole("heading", { name: title, exact: true })
        .boundingBox();
      if (!box) {
        throw new Error(`e2e: no box for step heading ${title}`);
      }
      return box.y;
    };

    // The steps stand in story order down the page.
    expect(await yOf(firstTitle)).toBeLessThan(await yOf(secondTitle));
    expect(await yOf(secondTitle)).toBeLessThan(await yOf(thirdTitle));

    // Move the third step up twice: it passes second, then first.
    const moveThirdUp = page.getByRole("button", {
      name: `Move ${thirdTitle} up`,
    });
    await moveThirdUp.click();
    // Both coordinates are read inside the poll: the heading the
    // third step passes ends where the third step stood, so a
    // coordinate captured before the move can never be beaten.
    await expect
      .poll(async () => (await yOf(thirdTitle)) < (await yOf(secondTitle)))
      .toBe(true);
    await moveThirdUp.click();
    await expect
      .poll(async () => (await yOf(thirdTitle)) < (await yOf(firstTitle)))
      .toBe(true);

    await page.reload();
    await expect(third).toBeVisible();
    expect(await yOf(thirdTitle)).toBeLessThan(await yOf(firstTitle));
    expect(await yOf(firstTitle)).toBeLessThan(await yOf(secondTitle));
  });

  test("another signed-in user's view has no Plot steps section", async ({
    page,
  }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Plot steps", exact: true })
    ).toHaveCount(0);
    await expect(page.getByText(firstTitle)).toHaveCount(0);
    await expect(page.getByText("Water takes the lower streets.")).toHaveCount(0);
  });

  test("the creator deletes a plot step and it leaves the section", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(page.getByText(secondTitle)).toBeVisible();
    await page
      .getByRole("button", { name: `Delete plot step ${secondTitle}` })
      .click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page.getByText(secondTitle)).toHaveCount(0);
    await expect(page.getByText(firstTitle)).toBeVisible();

    const { data } = await adminClient(config)
      .from("playset_plot_steps")
      .select("id")
      .eq("id", secondStepId)
      .maybeSingle();
    expect(data).toBeNull();
  });
});
