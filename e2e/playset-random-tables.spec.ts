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
 * One playset's random tables (#366, spec #250): a random table
 * inserted through the API as its creator shows in the creator's
 * Random tables section -- its name, its die and its ranges. Another
 * signed-in user's view has no Random tables section at all, and the
 * creator's delete takes the table out of the section.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Playset Random Tables ${stamp}`;
const tableName = `E2E Weather ${stamp}`;
const calmResult = `E2E calm ${stamp}`;
const stormResult = `E2E storm ${stamp}`;

test.describe("playset random tables", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId: string;
  let tableId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-random-tables-creator");
    otherPerson = await createPerson(config, "e2e-playset-random-tables-other");

    // The playset and its random table both arrive through the API as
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

    const table = await creator.client
      .from("playset_random_tables")
      .insert({
        playset_id: playsetId,
        name: tableName,
        shared_with_players: false,
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: calmResult },
          { low: 4, high: 6, result: stormResult },
        ],
      })
      .select("id")
      .single();
    failOn("random table", table.error?.message);
    tableId = table.data!.id;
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

  test("the creator sees the table, its die and its ranges in the Random tables section", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: "Random tables", exact: true })
    ).toBeVisible();
    await expect(page.getByText(tableName)).toBeVisible();
    await expect(page.getByText("Hidden from players")).toBeVisible();
    await expect(page.getByText("Die: d6")).toBeVisible();
    await expect(page.getByText(`1 - 3: ${calmResult}`)).toBeVisible();
    await expect(page.getByText(`4 - 6: ${stormResult}`)).toBeVisible();
  });

  test("another signed-in user's view has no Random tables section", async ({
    page,
  }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Random tables", exact: true })
    ).toHaveCount(0);
    await expect(page.getByText(tableName)).toHaveCount(0);
    await expect(page.getByText(`1 - 3: ${calmResult}`)).toHaveCount(0);
  });

  test("the creator deletes the random table and it leaves the section", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    await expect(page.getByText(tableName)).toBeVisible();
    await page
      .getByRole("button", { name: `Delete random table ${tableName}` })
      .click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page.getByText(tableName)).toHaveCount(0);
    await expect(page.getByText("No random tables yet.")).toBeVisible();

    const { data } = await adminClient(config)
      .from("playset_random_tables")
      .select("id")
      .eq("id", tableId)
      .maybeSingle();
    expect(data).toBeNull();
  });
});
