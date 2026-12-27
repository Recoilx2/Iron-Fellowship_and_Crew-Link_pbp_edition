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
 * Location GM details in a campaign started from a playset (#700): the
 * playset's descriptor, trouble and location features copy into the new
 * world and show in the GM's location view; editing one saves and reads
 * back without losing the others; a location made by hand in the same
 * world still shows the GM details stored the way the form saves them.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E GM Details Playset ${stamp}`;
const campaignName = `E2E GM Details Campaign ${stamp}`;
const locationName = `E2E Copied Harbour ${stamp}`;
const handMadeName = `E2E Hand-made Fort ${stamp}`;
const descriptorText = `E2E copied descriptor ${stamp}`;
const troubleText = `E2E copied trouble ${stamp}`;
const featuresText = `E2E copied features ${stamp}`;
const editedTrouble = `E2E edited trouble ${stamp}`;
const handMadeDescriptor = `E2E hand-made descriptor ${stamp}`;

test.describe("location GM details from a playset", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let gm: E2EPerson;
  let playsetId: string;
  let campaignId: string | undefined;
  let worldId: string | undefined;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-location-gm-details-creator");
    gm = await createPerson(config, "e2e-location-gm-details-gm");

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

  async function savedGMDetails(locationName: string) {
    const { data: location, error: locationError } = await gm.client
      .from("world_locations")
      .select("id")
      .eq("world_id", worldId!)
      .eq("name", locationName)
      .single();
    expect(locationError).toBeNull();
    const { data, error } = await gm.client
      .from("world_location_gm_details")
      .select("fields,descriptor,trouble,location_features")
      .eq("location_id", location!.id)
      .single();
    expect(error).toBeNull();
    return data;
  }

  test("the copied GM details show, edit and read back, and a hand-made location's still show", async ({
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

    // A location made by hand in the same world, its GM details stored
    // the way the location form has always saved them.
    const handMade = await gm.client
      .from("world_locations")
      .insert({ world_id: worldId, name: handMadeName })
      .select("id")
      .single();
    expect(handMade.error).toBeNull();
    const handMadeDetails = await gm.client
      .from("world_location_gm_details")
      .insert({
        location_id: handMade.data!.id,
        fields: { descriptor: handMadeDescriptor },
      });
    expect(handMadeDetails.error).toBeNull();

    // The copied location's GM fields show what the playset held.
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=locations`);
    await expect(page.getByText(locationName)).toBeVisible();
    await page.getByText(locationName).click();
    const description = page.getByLabel("Description", { exact: true });
    const trouble = page.getByLabel("Trouble", { exact: true });
    const features = page.getByLabel("Location Features", { exact: true });
    await expect(description).toHaveValue(descriptorText);
    await expect(trouble).toHaveValue(troubleText);
    await expect(features).toHaveValue(featuresText);

    // Editing one saves, and the other two stay.
    await trouble.fill(editedTrouble);
    await expect
      .poll(async () => (await savedGMDetails(locationName))?.fields, {
        timeout: 30000,
      })
      .toMatchObject({ trouble: editedTrouble });

    await signInAs(page, config, gm, `/worlds/${worldId}?tab=locations`);
    await page.getByText(locationName).click();
    await expect(page.getByLabel("Trouble", { exact: true })).toHaveValue(
      editedTrouble
    );
    await expect(page.getByLabel("Description", { exact: true })).toHaveValue(
      descriptorText
    );
    await expect(
      page.getByLabel("Location Features", { exact: true })
    ).toHaveValue(featuresText);

    // The hand-made location's stored GM details still show.
    await signInAs(page, config, gm, `/worlds/${worldId}?tab=locations`);
    await page.getByText(handMadeName).click();
    await expect(page.getByLabel("Description", { exact: true })).toHaveValue(
      handMadeDescriptor
    );
  });
});
