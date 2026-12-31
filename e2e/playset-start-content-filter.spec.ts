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
 * Starting a campaign from a playset copies its content filter onto
 * the campaign (ticket #488, spec #250): the playset suggests
 * Starforged (#742), its creator picks the preset excluding
 * supernatural assets from the fitting presets offered (#747), a GM
 * who did not create the playset starts a Starforged campaign from
 * it (#391), and the new campaign's asset picker lacks the
 * supernatural Devotant asset while still offering Demolitionist —
 * the copied campaign filter at work (#374). The Devotant asset is
 * supernatural-tagged in Starforged; the (merely technological)
 * Demolitionist asset stays offered, as the positive control that
 * the picker still works.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Playset Start Filter ${stamp}`;
const campaignName = `E2E Started Filtered Campaign ${stamp}`;
const characterName = `E2E Started Filter Holder ${stamp}`;

test.describe("starting from a filtered playset", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let gm: E2EPerson;
  let playsetId: string | undefined;
  let campaignId: string | undefined;
  let characterId: string | undefined;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-start-filter-creator");
    gm = await createPerson(config, "e2e-playset-start-filter-gm");
  });

  test.afterAll(async () => {
    if (config && characterId) {
      await gm.client
        .from("character_assets")
        .delete()
        .eq("character_id", characterId);
      await gm.client.from("characters").delete().eq("id", characterId);
    }
    if (config && campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (config) {
      await adminClient(config).from("playsets").delete().eq("name", playsetName);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("the preset the creator set hides supernatural assets in the started campaign's picker", async ({
    page,
  }) => {
    // The creator makes the playset and sets the preset excluding
    // supernatural assets (#375), exactly as on the playset page.
    await signInAs(page, config, creator, "/adventures");
    await page
      .getByRole("button", { name: "New adventure", exact: true })
      .first()
      .click();
    const newDialog = page.getByRole("dialog");
    await newDialog.getByLabel("Adventure name").fill(playsetName);
    await newDialog
      .getByRole("button", { name: "Create", exact: true })
      .click();
    await expect(page).toHaveURL(/\/adventures\/[^/]+$/);
    playsetId = page.url().split("/").pop() ?? "";
    expect(playsetId.length).toBeGreaterThan(0);

    await expect(
      page.getByRole("heading", { name: "Content filters" }),
    ).toBeVisible();

    // The adventure suggests Starforged (#742); the fitting presets
    // are the ones offered under the plain-words explanation (#747).
    const { error: suggestError } = await creator.client
      .from("playsets")
      .update({ suggested_ruleset_id: "starforged" })
      .eq("id", playsetId);
    expect(suggestError).toBeNull();
    await page.reload();
    await expect(
      page.getByText(/nobody loses anything they already have/),
    ).toBeVisible();
    await page.getByRole("radio", { name: "No supernatural" }).click();
    await page
      .getByRole("button", { name: "Save content filters" })
      .click();
    await expect
      .poll(
        async () => {
          const { data } = await adminClient(config)
            .from("playsets")
            .select("content_filter")
            .eq("id", playsetId)
            .maybeSingle();
          return data?.content_filter;
        },
        { timeout: 15_000 },
      )
      .toEqual({ presetId: "no-supernatural" });

    // A GM who did not create the playset starts a Starforged
    // campaign from it (#391): the ruleset Starforged offers the
    // copied preset, so it applies in full there.
    await shareAdventure(config, playsetId!);
    await signInAs(page, config, gm, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true }),
    ).toBeVisible();
    campaignId = await startCampaignFromPlaysetThroughSteps(page, {
      campaignName,
      playsetName,
      ruleset: "Starforged",
    });

    // The playset's preset was copied onto the new campaign's
    // content filter (#488).
    const { data: campaigns, error: campaignError } = await gm.client
      .from("campaigns")
      .select("content_filter")
      .eq("id", campaignId)
      .maybeSingle();
    expect(campaignError).toBeNull();
    expect(campaigns?.content_filter).toEqual({
      presetId: "no-supernatural",
    });

    // A character in the started campaign, created through the API,
    // opens its asset picker: no supernatural Devotant on the Path
    // tab, while the unfiltered Demolitionist is still offered.
    characterId = crypto.randomUUID();
    const { error: characterError } = await gm.client
      .from("characters")
      .insert({
        id: characterId,
        owner_id: gm.userId,
        name: characterName,
        campaign_id: campaignId,
        ruleset_id: "starforged",
      });
    if (characterError) {
      throw new Error(
        `e2e: could not create character: ${characterError.message}`,
      );
    }

    await signInAs(page, config, gm, `/characters/${characterId}`);
    await expect(
      page.getByRole("heading", { name: characterName }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Add Asset", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: "Path Assets" }).click();
    await expect(
      dialog.getByRole("button", { name: "Select: Devotant" }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Select: Demolitionist" }),
    ).toBeVisible();
  });
});
