import type { Page } from "@playwright/test";
import { test, expect, type AllowedConsoleError } from "./test";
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
import {
  fillStepsAndCreateCampaign,
  openCreatedCampaign,
  startCampaignFromPlaysetThroughSteps,
} from "./playsetStartSteps";

/**
 * Starting from a playset copies its images into the new world
 * (#373, spec #250): a second GM starts a campaign from someone
 * else's playset, the browser copies the location's map background
 * and stored image and the NPC's portrait from `playset-images`
 * into `world-images`, and the creator's delete of the playset is
 * then refused — the world it started names it now (#811, #830) —
 * while archiving the adventure instead (#830) leaves the campaign
 * still showing both images. When one image copy is made
 * to fail by intercepting its upload request, the GM sees that
 * image named as missing on step 4 of the New campaign steps
 * (#746), retries, and lands on the campaign showing it.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const tinypng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);
const mapFilename = "map.png";
const harbourFilename = "harbour.png";
const portraitFilename = "portrait.png";

function failOn(what: string, message: string | undefined) {
  if (message) {
    throw new Error(`e2e: could not insert ${what}: ${message}`);
  }
}

interface SeededPlayset {
  playsetId: string;
  playsetName: string;
  locationName: string;
  npcName: string;
  campaignName: string;
}

const REFUSED_DELETE_CONSOLE_ERRORS: AllowedConsoleError[] = [
  {
    pattern: /^Failed to load resource: the server responded with a status of 409 \(/,
    reason:
      "this test deletes a playset a campaign was started from and asserts the refusal (#811); the browser logs the refused request",
  },
  {
    pattern: /worlds_playset_id_fkey/,
    reason:
      "the app logs the refused playset delete (23503, worlds_playset_id_fkey) that this test asserts (#811)",
  },
];

const FORCED_UPLOAD_FAILURE_CONSOLE_ERRORS: AllowedConsoleError[] = [
  {
    pattern: /^Failed to load resource: the server responded with a status of 500 \(/,
    reason:
      "the failed-copy test forces a 500 on one world-images upload; the browser logs the failed request",
  },
  {
    pattern: /^copyPlaysetStartImages \{[^}]*e2e: forced upload failure/,
    reason:
      "the app logs the copy failure the test forced (StorageApiError 500) before naming the image as missing, which is the behaviour under test",
  },
];

test.describe("starting from a playset copies its images", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let secondGm: E2EPerson;
  let deleteSeed: SeededPlayset;
  let retrySeed: SeededPlayset;
  const startedCampaigns: Array<{ campaignId: string; worldId?: string }> =
    [];

  async function uploadPlaysetImage(
    playsetId: string,
    itemId: string,
    filename: string
  ) {
    const { error } = await creator.client.storage
      .from("playset-images")
      .upload(
        `${playsetId}/${itemId}/${filename}`,
        new Blob([tinypng], { type: "image/png" }),
        { contentType: "image/png", upsert: true }
      );
    failOn("playset image", error?.message);
  }

  async function seedPlayset(suffix: string): Promise<SeededPlayset> {
    const playsetName = `E2E Start Images Playset ${suffix} ${stamp}`;
    const locationName = `E2E Start Images Harbour ${suffix} ${stamp}`;
    const npcName = `E2E Start Images Keeper ${suffix} ${stamp}`;
    const campaignName = `E2E Start Images Campaign ${suffix} ${stamp}`;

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
        name: locationName,
        shared_with_players: true,
        image_filenames: [harbourFilename],
        map: { "0": { "0": { type: "path" } } },
        map_rows: 1,
        map_cols: 1,
        map_hex_size: 20,
        map_background_image_filename: mapFilename,
        map_background_image_fit: "contain",
        show_map: true,
      })
      .select("id")
      .single();
    failOn("location", location.error?.message);

    const npc = await creator.client
      .from("playset_npcs")
      .insert({
        playset_id: playsetId,
        name: npcName,
        voice: `E2E keeper voice ${suffix} ${stamp}`,
        shared_with_players: true,
        image_filenames: [portraitFilename],
      })
      .select("id")
      .single();
    failOn("NPC", npc.error?.message);

    await uploadPlaysetImage(playsetId, location.data!.id, mapFilename);
    await uploadPlaysetImage(playsetId, location.data!.id, harbourFilename);
    await uploadPlaysetImage(playsetId, npc.data!.id, portraitFilename);

    return { playsetId, playsetName, locationName, npcName, campaignName };
  }

  async function listBucketFiles(
    bucket: string,
    prefix: string
  ): Promise<string[]> {
    const admin = adminClient(config);
    const listAll = async (path: string) => {
      const entries: Array<{ name: string; id: string | null }> = [];
      let offset = 0;
      for (;;) {
        const { data } = await admin.storage
          .from(bucket)
          .list(path, { limit: 100, offset });
        const page = data ?? [];
        entries.push(...page);
        if (page.length < 100) {
          return entries;
        }
        offset += page.length;
      }
    };
    const paths: string[] = [];
    for (const entry of await listAll(prefix)) {
      if (entry.id) {
        paths.push(`${prefix}/${entry.name}`);
        continue;
      }
      for (const file of await listAll(`${prefix}/${entry.name}`)) {
        paths.push(`${prefix}/${entry.name}/${file.name}`);
      }
    }
    return paths;
  }

  async function removeBucketFolder(bucket: string, prefix: string) {
    const paths = await listBucketFiles(bucket, prefix).catch(() => []);
    if (paths.length > 0) {
      await adminClient(config).storage.from(bucket).remove(paths);
    }
  }

  async function startCampaign(
    page: Page,
    seed: SeededPlayset
  ): Promise<string> {
    await signInAs(page, config, secondGm, `/playsets/${seed.playsetId}`);
    await expect(
      page.getByRole("heading", { name: seed.playsetName, exact: true })
    ).toBeVisible();
    const campaignId = await startCampaignFromPlaysetThroughSteps(page, {
      campaignName: seed.campaignName,
      playsetName: seed.playsetName,
    });
    startedCampaigns.push({ campaignId });
    return campaignId;
  }

  async function worldIdOf(campaignId: string): Promise<string> {
    const { data, error } = await secondGm.client
      .from("campaigns")
      .select("world_id")
      .eq("id", campaignId)
      .single();
    expect(error).toBeNull();
    const worldId = data?.world_id as string;
    const started = startedCampaigns.find((c) => c.campaignId === campaignId);
    if (started) {
      started.worldId = worldId;
    }
    return worldId;
  }

  async function expectNpcPortrait(page: Page, npcName: string) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await expect(
      sections.getByRole("tab", { name: "NPCs", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(npcName)).toBeVisible();
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const el = document.querySelector(".card-with-image-portrait");
            return el ? getComputedStyle(el).backgroundImage : "";
          }),
        { timeout: 30000 }
      )
      .toContain("blob:");
  }

  async function expectLocationMapBackground(
    page: Page,
    worldId: string,
    locationName: string
  ) {
    await signInAs(page, config, secondGm, `/worlds/${worldId}?tab=locations`);
    await expect(page.getByText(locationName)).toBeVisible();
    await page.getByText(locationName).click();
    await expect(page.locator('svg image[href^="blob:"]')).toBeVisible({
      timeout: 30000,
    });
  }

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-start-images-creator");
    secondGm = await createPerson(config, "e2e-start-images-gm");
    deleteSeed = await seedPlayset("delete");
    retrySeed = await seedPlayset("retry");
  });

  test.afterAll(async () => {
    if (config) {
      for (const started of startedCampaigns) {
        if (!started.worldId) {
          const { data } = await adminClient(config)
            .from("campaigns")
            .select("world_id")
            .eq("id", started.campaignId)
            .maybeSingle();
          started.worldId = data?.world_id ?? undefined;
        }
        await deleteCampaignAsAdmin(config, started.campaignId).catch(
          () => {}
        );
        if (started.worldId) {
          await removeBucketFolder("world-images", started.worldId).catch(
            () => {}
          );
          await adminClient(config)
            .from("worlds")
            .delete()
            .eq("id", started.worldId);
        }
      }
      for (const seed of [deleteSeed, retrySeed]) {
        if (seed) {
          await removeBucketFolder("playset-images", seed.playsetId).catch(
            () => {}
          );
          await adminClient(config)
            .from("playsets")
            .delete()
            .eq("id", seed.playsetId);
        }
      }
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (secondGm) {
      await deletePerson(config, secondGm.userId).catch(() => {});
    }
  });

  // A world started from a playset now names it (#811), so deleting
  // that playset is refused at the database while the world exists
  // (#830). The creator archives the adventure instead -- its
  // archived time set through the creator's update call, the call
  // the Archive screen makes (#833) -- and the copied images still
  // show in the campaign.
  test.describe("the started-from playset refuses deletion and can be archived (#830)", () => {
    test.use({
      allowedConsoleErrors: { errors: REFUSED_DELETE_CONSOLE_ERRORS },
    });

    test("a second GM's start copies the images, and they still show after the creator's delete is refused and the adventure is archived", async ({
      page,
    }) => {
      const campaignId = await startCampaign(page, deleteSeed);
      const worldId = await worldIdOf(campaignId);

      // The copies landed in the new world's bucket under its folders.
      await expect
        .poll(
          async () => {
            const files = await listBucketFiles("world-images", worldId);
            return files
              .map((path) => path.split("/").pop() ?? path)
              .sort();
          },
          { timeout: 30000 }
        )
        .toEqual([harbourFilename, mapFilename, portraitFilename].sort());

      // The creator tries to delete the playset from its header's
      // More actions menu (#734): the database refuses it because
      // the started world names the playset (#811), so the creator
      // stays on the playset page.
      await signInAs(page, config, creator, `/playsets/${deleteSeed.playsetId}`);
      await expect(
        page.getByRole("heading", { name: deleteSeed.playsetName, exact: true })
      ).toBeVisible();
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(page).toHaveURL(
        new RegExp(`/(playsets|adventures)/${deleteSeed.playsetId}$`)
      );
      await expect(
        page.getByRole("heading", { name: deleteSeed.playsetName, exact: true })
      ).toBeVisible();
      // (No assertion on the playset-images folder: the refused
      // delete flow may already have removed its stored files.)

      // The creator archives the adventure instead (#830): its
      // archived time set through the creator's own update, under
      // the creator-only update rule.
      const archived = await creator.client
        .from("playsets")
        .update({ archived_at: new Date().toISOString() })
        .eq("id", deleteSeed.playsetId)
        .select("archived_at")
        .single();
      failOn("archiving the playset", archived.error?.message);
      expect(archived.data?.archived_at).not.toBeNull();

      // The campaign still shows the NPC portrait and the location's
      // map background, now read from the new world's own copies.
      await signInAs(page, config, secondGm, `/campaigns/${campaignId}`);
      await expectNpcPortrait(page, deleteSeed.npcName);
      await expectLocationMapBackground(
        page,
        worldId,
        deleteSeed.locationName
      );
    });
  });

  test.describe("a forced image copy failure", () => {
    // The test below forces a 500 on one upload (#714): the browser logs
    // the failed resource, and the app logs the copy failure it then
    // names as missing. Declared for this test only.
    test.use({
      allowedConsoleErrors: { errors: FORCED_UPLOAD_FAILURE_CONSOLE_ERRORS },
    });

    test("a failed image copy is named as missing, and the retry copies only it before landing on the campaign", async ({
      page,
    }) => {
      // Fail the portrait's upload into world-images exactly once:
      // the copy that lands it is the request being intercepted.
      let failPortraitUpload = true;
      await page.route("**/storage/v1/object/world-images/**", async (route) => {
        const request = route.request();
        const isUpload =
          request.method() === "POST" || request.method() === "PUT";
        if (failPortraitUpload && isUpload && request.url().includes(portraitFilename)) {
          failPortraitUpload = false;
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ message: "e2e: forced upload failure" }),
          });
          return;
        }
        await route.continue();
      });

      await signInAs(page, config, secondGm, `/playsets/${retrySeed.playsetId}`);
      await expect(
        page.getByRole("heading", { name: retrySeed.playsetName, exact: true })
      ).toBeVisible();
      await fillStepsAndCreateCampaign(page, {
        campaignName: retrySeed.campaignName,
        playsetName: retrySeed.playsetName,
      });

      // The GM stays on step 4, told the portrait is the missing
      // image (the copies that landed are not named), with a Retry
      // that copies only it (#746).
      await expect(page.getByText(portraitFilename)).toBeVisible();
      await expect(page.getByText(harbourFilename)).toHaveCount(0);
      await expect(page).toHaveURL(/\/campaigns\/new\?/);
      await page.getByRole("button", { name: "Retry", exact: true }).click();

      const campaignId = await openCreatedCampaign(page);
      await expect(
        page.getByRole("heading", { name: retrySeed.campaignName, exact: true })
      ).toBeVisible();
      startedCampaigns.push({ campaignId });
      await worldIdOf(campaignId);

      // The retried copy landed: the campaign shows the portrait.
      await expectNpcPortrait(page, retrySeed.npcName);
    });
  });
});
