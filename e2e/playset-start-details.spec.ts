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

/**
 * Proof through the screen for a copy flow (retro of #250, bug #700,
 * incident #678): starting a campaign from a playset copies each
 * location's GM details (descriptor, trouble, location features), and
 * this spec asserts the location form shows them -- the screen that
 * reads the rows, as the role that sees them. Reading the row back
 * through the API would not catch a copy that writes where no screen
 * looks, which is how #700 shipped.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Start Details Playset ${stamp}`;
const campaignName = `E2E Start Details Campaign ${stamp}`;
const locationName = `E2E Copied Harbour ${stamp}`;
const descriptorText = `E2E copied descriptor ${stamp}`;
const troubleText = `E2E copied trouble ${stamp}`;
const featuresText = `E2E copied features ${stamp}`;

test.describe("playset start: copied location GM details show in the form", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let gm: E2EPerson;
  let playsetId: string;
  let campaignId: string | undefined;
  let worldId: string | undefined;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-start-details-creator");
    gm = await createPerson(config, "e2e-start-details-gm");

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

    const location = await creator.client
      .from("playset_locations")
      .insert({
        playset_id: playsetId,
        name: locationName,
        shared_with_players: false,
      })
      .select("id")
      .single();
    failOn("location", location.error?.message);

    // GM details in the dedicated columns, where the playset copy
    // writes them (#700): the form reads fields.<key>, so before #700's
    // fix these values sat in columns the form never read.
    const gmDetails = await creator.client
      .from("playset_location_gm_details")
      .insert({
        location_id: location.data!.id,
        descriptor: descriptorText,
        trouble: troubleText,
        location_features: featuresText,
      });
    failOn("GM details", gmDetails.error?.message);
  });

  test.afterAll(async () => {
    if (config && campaignId) {
      if (!worldId) {
        const { data } = await adminClient(config)
          .from("campaigns")
          .select("world_id")
          .eq("id", campaignId)
          .maybeSingle();
        worldId = data?.world_id ?? undefined;
      }
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (config && worldId) {
      await adminClient(config).from("worlds").delete().eq("id", worldId);
    }
    if (config && playsetId) {
      await adminClient(config).from("playsets").delete().eq("id", playsetId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("the location form shows the descriptor, trouble and features the playset held", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Start campaign" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Campaign Name", { exact: true }).fill(campaignName);
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page).toHaveURL(/\/campaigns\/[^/]+/, { timeout: 30000 });
    await expect(
      page.getByRole("heading", { name: campaignName, exact: true })
    ).toBeVisible();
    campaignId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(campaignId).not.toBe("");

    const { data: campaign, error: campaignError } = await gm.client
      .from("campaigns")
      .select("world_id")
      .eq("id", campaignId)
      .single();
    expect(campaignError).toBeNull();
    worldId = campaign!.world_id as string;

    // Open the copied location in the campaign's world as its GM and
    // assert the form shows what the playset held -- the screen that
    // reads the rows, not the API read-back.
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=locations`);
    await expect(page.getByText(locationName)).toBeVisible();
    await page.getByText(locationName).click();
    await expect(page.getByLabel("Description", { exact: true })).toHaveValue(
      descriptorText
    );
    await expect(page.getByLabel("Trouble", { exact: true })).toHaveValue(
      troubleText
    );
    await expect(
      page.getByLabel("Location Features", { exact: true })
    ).toHaveValue(featuresText);
  });
});
