import { test, expect } from "@playwright/test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The two pages outside any campaign or sheet read their rules from a
 * ruleset loaded on the page itself (ticket #522): the home page's
 * example name oracle rolls from the classic ruleset it shows, and the
 * standalone character card overlay follows the character's own
 * ruleset. Neither may rely on a campaign visited earlier in the same
 * tab, so each test opens its page in a fresh page (a fresh tab).
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("home page and character card rulesets", () => {
  let config: StackConfig;
  let person: E2EPerson;
  const createdCharacterIds: string[] = [];
  const stamp = Date.now();
  const starforgedCharacterName = `E2E Card Starforged ${stamp}`;
  let starforgedCharacterId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    person = await createPerson(config, "e2e-home-card-rulesets");

    // Generate the id locally: INSERT ... RETURNING re-checks the row
    // through characters' self-referencing SELECT policy and fails RLS
    // (#69), as in lone-character-ruleset.spec.ts. The character is in
    // control ("initiative"), which Starforged reads as "In Control"
    // where classic's generic profile reads "Has Initiative".
    starforgedCharacterId = crypto.randomUUID();
    const { error } = await person.client.from("characters").insert({
      id: starforgedCharacterId,
      owner_id: person.userId,
      name: starforgedCharacterName,
      ruleset_id: "starforged",
      initiative_status: "initiative",
    });
    if (error) {
      throw new Error(
        `e2e: could not create Starforged character: ${error.message}`
      );
    }
    createdCharacterIds.push(starforgedCharacterId);
  });

  test.afterAll(async () => {
    for (const characterId of createdCharacterIds) {
      // Best-effort cleanup: supabase-js resolves with an error instead
      // of throwing, so a failed delete does not stop the cleanup below.
      await person.client
        .from("character_assets")
        .delete()
        .eq("character_id", characterId);
      await person.client.from("characters").delete().eq("id", characterId);
    }
    if (person) {
      await deletePerson(config, person.userId).catch(() => {});
    }
  });

  test("the home page name oracle rolls a name on a fresh load", async ({
    page,
  }) => {
    await page.goto("/");

    const nameField = page.getByLabel("Name", { exact: true });
    await expect(nameField).toBeVisible();
    await expect(nameField).toHaveValue("");

    // The dice button inside the Name field (the TextFieldWithOracle
    // adornment that every oracle roll control carries).
    const oracleButton = nameField
      .locator(
        "xpath=ancestor::*[contains(@class,'MuiInputBase-root')][1]"
      )
      .getByRole("button");
    await oracleButton.click();

    await expect
      .poll(async () => (await nameField.inputValue()).trim())
      .not.toBe("");
  });

  test("the character card overlay shows a Starforged character's own control label on a fresh load", async ({
    page,
  }) => {
    // A fresh page, signed in only to be able to read the character:
    // no campaign or sheet in this tab has loaded any ruleset.
    await signInAs(
      page,
      config,
      person,
      `/characters/${starforgedCharacterId}/card`
    );

    await expect(
      page.getByRole("heading", { name: starforgedCharacterName })
    ).toBeVisible();
    await expect(page.getByText("In Control", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Has Initiative", { exact: true })
    ).toHaveCount(0);
  });
});
