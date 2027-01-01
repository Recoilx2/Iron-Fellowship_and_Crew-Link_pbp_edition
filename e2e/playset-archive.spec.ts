import type { Page } from "@playwright/test";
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
import { shareAdventure } from "./adventureSharing";
import { startCampaignFromPlaysetThroughSteps } from "./playsetStartSteps";

/**
 * Deleting an adventure a campaign uses offers Archive (#833, spec
 * #708 story 18): a second GM starts a campaign from the adventure,
 * the creator presses Delete in the More actions menu and reads the
 * explanation instead of a deletion, presses Archive, and the
 * adventure leaves the Adventures list, comes back with Show
 * archived wearing its Archived chip, and Unarchive restores it --
 * Start campaign disabled while archived, a link again once
 * unarchived. The phone test checks the dialog is full width and its
 * actions at least 44 px at 390x844, with no sideways scroll.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();

function failOn(what: string, message: string | undefined) {
  if (message) {
    throw new Error(`e2e: could not insert ${what}: ${message}`);
  }
}

interface SeededAdventure {
  playsetId: string;
  playsetName: string;
  campaignName: string;
  campaignId: string;
}

test.describe("deleting an adventure a campaign uses offers Archive (#833)", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let secondGm: E2EPerson;
  const seeded: SeededAdventure[] = [];

  async function seedAdventureInUse(suffix: string): Promise<SeededAdventure> {
    const playsetName = `E2E Archive Playset ${suffix} ${stamp}`;
    const campaignName = `E2E Archive Campaign ${suffix} ${stamp}`;

    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    const playsetId = playset.data!.id;
    await shareAdventure(config, playsetId);

    const location = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: `E2E Archive Harbour ${suffix} ${stamp}`,
        shared_with_players: true,
      })
      .select("id")
      .single();
    failOn("location", location.error?.message);

    return { playsetId, playsetName, campaignName, campaignId: "" };
  }

  async function startCampaign(
    page: Page,
    seed: SeededAdventure
  ): Promise<void> {
    await signInAs(page, config, secondGm, `/adventures/${seed.playsetId}`);
    await expect(
      page.getByRole("heading", { name: seed.playsetName, exact: true })
    ).toBeVisible();
    seed.campaignId = await startCampaignFromPlaysetThroughSteps(page, {
      campaignName: seed.campaignName,
      playsetName: seed.playsetName,
    });
  }

  async function archivedAtOf(playsetId: string): Promise<string | null> {
    const { data } = await adminClient(config)
      .from("playsets")
      .select("archived_at")
      .eq("id", playsetId)
      .maybeSingle();
    return (data?.archived_at as string | null) ?? null;
  }

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-archive-creator");
    secondGm = await createPerson(config, "e2e-archive-gm");
  });

  test.afterAll(async () => {
    if (config) {
      for (const seed of seeded) {
        let worldId: string | undefined;
        if (seed.campaignId) {
          try {
            const { data } = await adminClient(config)
              .from("campaigns")
              .select("world_id")
              .eq("id", seed.campaignId)
              .maybeSingle();
            worldId = data?.world_id as string | undefined;
          } catch {
            worldId = undefined;
          }
          await deleteCampaignAsAdmin(config, seed.campaignId).catch(
            () => {}
          );
        }
        if (worldId) {
          await adminClient(config)
            .from("worlds")
            .delete()
            .eq("id", worldId);
        }
        await adminClient(config)
          .from("playsets")
          .delete()
          .eq("id", seed.playsetId);
      }
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (secondGm) {
      await deletePerson(config, secondGm.userId).catch(() => {});
    }
  });

  test("Delete offers Archive, Archive hides it from the list until Show archived, and Unarchive restores it", async ({
    page,
  }) => {
    const seed = await seedAdventureInUse("main");
    seeded.push(seed);
    await startCampaign(page, seed);

    // The creator presses Delete: the explanation offers Archive
    // instead, and nothing is deleted.
    await signInAs(page, config, creator, `/adventures/${seed.playsetId}`);
    await expect(
      page.getByRole("heading", { name: seed.playsetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "1 campaign uses this adventure, so it can't be deleted. Archive it instead: it leaves your list and keeps working in those campaigns."
      )
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Archive", exact: true }).click();

    // Archived: the chip by the title, Start campaign disabled with
    // its line, and the archived time landed.
    await expect(
      page.getByText("Archived", { exact: true }).first()
    ).toBeVisible();
    await expect(
      page.getByText(
        "Unarchive this adventure to start a campaign from it."
      )
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start campaign" })
    ).toBeDisabled();
    await expect
      .poll(() => archivedAtOf(seed.playsetId), { timeout: 15000 })
      .not.toBeNull();

    // The Adventures list hides it until Show archived is on.
    await page.goto("/adventures");
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: seed.playsetName })
    ).toHaveCount(0);

    // An MUI Switch renders a checkbox input, as the other specs'
    // switch locators use (#833 review).
    await page.getByRole("checkbox", { name: "Show archived" }).click();
    await expect(
      page.getByRole("link", { name: seed.playsetName })
    ).toBeVisible();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: seed.playsetName })
        .getByText("Archived", { exact: true })
    ).toBeVisible();

    // Unarchive from the adventure page restores it for good.
    await page.getByRole("link", { name: seed.playsetName }).click();
    await expect(
      page.getByRole("heading", { name: seed.playsetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Unarchive" }).click();

    await expect(
      page.getByText("Archived", { exact: true })
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Start campaign" })
    ).toBeVisible();
    await expect
      .poll(() => archivedAtOf(seed.playsetId), { timeout: 15000 })
      .toBeNull();
  });

  test("at phone width the explanation dialog is full width with 44 px actions and the page does not scroll sideways", async ({
    page,
  }) => {
    const seed = await seedAdventureInUse("phone");
    seeded.push(seed);
    await startCampaign(page, seed);

    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, config, creator, `/adventures/${seed.playsetId}`);
    await expect(
      page.getByRole("heading", { name: seed.playsetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect
      .poll(() =>
        dialog.evaluate((el) => el.getBoundingClientRect().width)
      )
      .toBeGreaterThanOrEqual(389);
    for (const name of ["Archive", "Cancel"]) {
      const action = dialog.getByRole("button", { name, exact: true });
      await expect
        .poll(() =>
          action.evaluate((el) => el.getBoundingClientRect().height)
        )
        .toBeGreaterThanOrEqual(44);
    }
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    await page.goto("/adventures");
    const switchLocator = page.getByRole("checkbox", {
      name: "Show archived",
    });
    await expect(switchLocator).toBeVisible();
    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth
    );
    expect(scrollWidth).toBeLessThanOrEqual(390);
  });
});
