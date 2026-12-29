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
import { layoutCheck } from "./layoutCheck";

/**
 * The New campaign steps learn adventures' suggested rulesets
 * (#763): opening /campaigns/new with an adventure in the address
 * names it in the title, starts the rules step on its suggestion
 * and shows it chosen in step 3; picking an adventure that
 * suggests another ruleset shows an inline note whose Switch
 * changes the rules choice. The mismatch note is checked with the
 * shared layout check at 390x844, Next as the main action.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test.describe("new campaign steps follow an adventure's suggested ruleset", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let starforgedAdventureId: string;
  const starforgedAdventureName = `The Drowned Coast ${Date.now()}`;
  const starforgedAdventureNpcName = `Coast Watcher ${Date.now()}`;
  const createdCampaignIds: string[] = [];

  async function insertSuggestedAdventure(
    name: string,
    description: string,
    suggestedRulesetId: string
  ): Promise<string> {
    const { data, error } = await adminClient(config)
      .from("playsets")
      .insert({
        name,
        creator: gm.userId,
        description,
        suggested_ruleset_id: suggestedRulesetId,
      })
      .select("id")
      .single();
    if (error || !data) {
      throw new Error(
        `e2e: could not insert the adventure ${name}: ${error?.message}`
      );
    }
    return data.id;
  }

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-new-campaign-adventure-ruleset");
    starforgedAdventureId = await insertSuggestedAdventure(
      starforgedAdventureName,
      "A coast that drowns twice a day.",
      "starforged"
    );

    // One of the adventure's people: starting a campaign from this
    // adventure must land this NPC in the new campaign's world.
    const { error: npcError } = await gm.client.from("playset_npcs").insert({
      playset_id: starforgedAdventureId,
      name: starforgedAdventureNpcName,
      voice: "Speaks in tide-table numbers.",
      shared_with_players: true,
    });
    if (npcError) {
      throw new Error(
        `e2e: could not insert the adventure's person: ${npcError.message}`
      );
    }
  });

  test.afterAll(async () => {
    for (const campaignId of createdCampaignIds) {
      const { data } = await adminClient(config)
        .from("campaigns")
        .select("world_id")
        .eq("id", campaignId)
        .maybeSingle();
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
      if (data?.world_id) {
        await adminClient(config)
          .from("worlds")
          .delete()
          .eq("id", data.world_id);
      }
    }
    if (starforgedAdventureId) {
      await adminClient(config)
        .from("playset_npcs")
        .delete()
        .eq("playset_id", starforgedAdventureId);
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", starforgedAdventureId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("opening the steps with a Starforged-suggesting adventure in the address names it, starts on Starforged, shows it chosen, and Create campaign starts from it", async ({
    page,
  }) => {
    const campaignName = `Drowned sessions ${Date.now()}`;
    await page.setViewportSize(DESKTOP);
    await signInAs(
      page,
      config,
      gm,
      `/campaigns/new?adventure=${starforgedAdventureId}`
    );

    await expect(
      page.getByRole("heading", {
        name: `New campaign from ${starforgedAdventureName}`,
        level: 1,
      })
    ).toBeVisible();

    await page.getByLabel("Campaign name").fill(campaignName);
    await page.getByRole("button", { name: "Next: Rules" }).click();

    // The rules step starts on the adventure's suggestion.
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await expect(
      page.getByRole("radio", { name: /^Starforged Built in/ })
    ).toBeChecked();

    await page.getByRole("button", { name: "Next: Adventure" }).click();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();
    await expect(
      page.getByRole("radio", { name: new RegExp(starforgedAdventureName) })
    ).toBeChecked();
    await expect(page.getByText("Suggests Starforged")).toBeVisible();

    await page.getByRole("button", { name: "Next: Invite" }).click();
    await expect(page.getByText("Step 4 of 4")).toBeVisible();
    await page.getByRole("button", { name: "Create campaign" }).click();

    const joinField = page.getByLabel("Join link");
    await expect(joinField).toHaveValue(/\/campaigns\/[^/]+\/join$/);
    const joinValue = await joinField.inputValue();
    const campaignId = new URL(joinValue).pathname.split("/")[2] ?? "";
    expect(campaignId).not.toBe("");
    createdCampaignIds.push(campaignId);

    await page.getByRole("button", { name: "Open the campaign" }).click();
    await expect(
      page.getByRole("heading", { name: campaignName })
    ).toBeVisible();

    // The campaign started from the adventure, on Starforged rules,
    // with the adventure's person in its world.
    const { data: campaignRow, error: campaignError } = await gm.client
      .from("campaigns")
      .select("ruleset_id")
      .eq("id", campaignId)
      .single();
    expect(campaignError).toBeNull();
    expect(campaignRow?.ruleset_id).toBe("starforged");

    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(starforgedAdventureNpcName)).toBeVisible();
  });

  test("picking a Starforged-suggesting adventure on Ironsworn shows the note at 390x844, and Switch changes the rules choice and clears the note", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, "/campaigns/new");

    await page
      .getByLabel("Campaign name")
      .fill(`Mismatch sessions ${Date.now()}`);
    await page.getByRole("button", { name: "Next: Rules" }).click();
    await expect(
      page.getByRole("radio", { name: /Ironsworn/ })
    ).toBeChecked();
    await page.getByRole("button", { name: "Next: Adventure" }).click();
    await expect(page.getByText("Step 3 of 4")).toBeVisible();

    await page
      .getByRole("radio", { name: new RegExp(starforgedAdventureName) })
      .check();

    const noteText = `${starforgedAdventureName} suggests Starforged.`;
    await expect(page.getByText(noteText)).toBeVisible();
    const switchButton = page.getByRole("button", {
      name: "Switch to Starforged",
    });
    await expect(switchButton).toBeVisible();
    const switchHeight = await switchButton.evaluate(
      (el) => el.getBoundingClientRect().height
    );
    expect(switchHeight).toBeGreaterThanOrEqual(44);

    // The note sits inline in the scrolling steps, never over the
    // bottom bar: Next stays the main action in view.
    await layoutCheck(
      page,
      page.getByRole("button", { name: "Next: Invite" })
    );

    await switchButton.click();
    await expect(page.getByText(noteText)).toHaveCount(0);

    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await expect(
      page.getByRole("radio", { name: /^Starforged Built in/ })
    ).toBeChecked();
    await expect(
      page.getByRole("radio", { name: /Ironsworn/ })
    ).not.toBeChecked();
  });
});
