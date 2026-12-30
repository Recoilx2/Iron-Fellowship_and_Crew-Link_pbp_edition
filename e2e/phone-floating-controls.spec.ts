import { test, expect } from "./test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * On a phone-width viewport, ticket #764 deleted the bottom bar the
 * 64 px footer offset existed to clear, but the offset itself stayed:
 * at the top of /characters the floating Create button sat 80 px from
 * the bottom (16 px + 64 px) with nothing under it, dropping to 16 px
 * once scrolled. The button keeps its normal 16 px offset wherever the
 * page is scrolled (ticket #957).
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE_VIEWPORT = { width: 390, height: 844 };

test.describe("phone floating controls", () => {
  let config: StackConfig;
  let person: E2EPerson;
  const createdCharacterIds: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    person = await createPerson(config, "e2e-phone-floating-controls");

    // The select page shows its floating button only when a character
    // exists, and generates the id locally for the same RLS reason as
    // in home-and-character-card-rulesets.spec.ts.
    const characterId = crypto.randomUUID();
    const { error } = await person.client.from("characters").insert({
      id: characterId,
      owner_id: person.userId,
      name: `E2E Phone FAB ${Date.now()}`,
      ruleset_id: "starforged",
      initiative_status: "initiative",
    });
    if (error) {
      throw new Error(
        `e2e: could not create character for the phone FAB spec: ${error.message}`
      );
    }
    createdCharacterIds.push(characterId);
  });

  test.afterAll(async () => {
    for (const characterId of createdCharacterIds) {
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

  test("the Create floating button sits 16 px from the bottom at the top of /characters on a phone", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE_VIEWPORT);
    await signInAs(page, config, person, "/characters");

    await expect(
      page.getByRole("heading", { name: "Your Characters" })
    ).toBeVisible();

    // FooterFab renders as a link here: CharacterSelectPage passes it
    // LinkComponent with an href, so MUI's Fab is an anchor, not a button.
    const fab = page.getByRole("link", { name: "Create a Character" });
    await expect(fab).toBeVisible();

    // Unscrolled, at the top of the page: the gap under the button is
    // its normal offset alone, with no bar under it to clear.
    await expect
      .poll(async () => {
        const box = await fab.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll here, not a one-shot
        return box ? PHONE_VIEWPORT.height - (box.y + box.height) : -1;
      })
      .toBeCloseTo(16, -1);
  });
});
