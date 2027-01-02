import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The world description's "Saving…" badge on an empty description
 * (spec #708, ticket #801). The editor draws the badge while the note
 * server has not answered for the document, so a description nobody has
 * typed into used to keep it forever: the note's handshake counted as one
 * unacknowledged change, and the provider's acknowledgement of it never
 * reported the note synced again. Here the badge must go once the editor
 * has connected and stay gone: on a description nobody has typed into,
 * after typing, and after the text is cleared.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently. The setup follows
 * e2e/world-description.spec.ts (#429) without its campaign: the world's
 * owner is the one who edits, so the world page is enough.
 */

test.describe("world description saving badge", () => {
  let config: StackConfig;
  let worldId: string;
  let owner: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    owner = await createPerson(config, "e2e-world-desc-badge-owner");
    people = [owner];

    // A world with no description at all: the case a world copied from an
    // adventure or a new one arrives in.
    worldId = crypto.randomUUID();
    const { error: worldError } = await owner.client.from("worlds").insert({
      id: worldId,
      name: "E2E Empty Description world",
      owner_ids: [owner.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
  });

  test.afterAll(async () => {
    if (worldId) {
      try {
        await owner.client.from("worlds").delete().eq("id", worldId);
      } catch {
        // Cleanup only.
      }
    }
    await Promise.all(
      people.map((person) =>
        deletePerson(config, person.userId).catch(() => undefined)
      )
    );
    people = [];
  });

  /**
   * The badge itself, as the editor draws it: always in the page, hidden
   * once the note server has answered. Waits stay on what the person
   * sees, never on a delay.
   */
  function savingBadge(page: Page) {
    return page.getByText("Saving...", { exact: true });
  }

  test("an empty description shows no lasting Saving badge, and typing then clearing leaves none", async ({
    page,
  }) => {
    await signInAs(page, config, owner, `/worlds/${worldId}`);

    const editor = page.getByRole("textbox", { name: "Note text" });
    await expect(editor).toBeVisible();
    await expect(editor).toBeEmpty();

    // Once the editor has connected and nothing is pending, no badge. The
    // badge is drawn either way, so a stuck one fails on being visible.
    await expect(savingBadge(page)).toHaveCount(1);
    await expect(savingBadge(page)).toBeHidden();

    // Typing is acknowledged within the same round trip, well inside the
    // badge's fade, so there is no window to see it on screen: this step
    // proves only what can fail, that the badge does not stay on after
    // the text arrives. The count check keeps that from passing just
    // because the badge left the page.
    const descriptionText = `E2E empty description ${Date.now()} the harbor bell rings`;
    await editor.click();
    await page.keyboard.type(descriptionText);
    await expect(editor).toContainText(descriptionText);
    await expect(savingBadge(page)).toHaveCount(1);
    await expect(savingBadge(page)).toBeHidden();

    // Clearing the text again is one more change to acknowledge, and
    // leaves no lasting badge.
    await editor.press("Control+a");
    await editor.press("Backspace");
    await expect(editor).toBeEmpty();
    await expect(savingBadge(page)).toHaveCount(1);
    await expect(savingBadge(page)).toBeHidden();
  });
});
