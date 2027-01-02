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
import { layoutCheck } from "./layoutCheck";
import { shareAdventure } from "./adventureSharing";

/**
 * The adventure page's header (spec #707, ticket #734): a back link
 * to Adventures, the "Adventure" kicker, the name as the heading
 * with the description as its subtitle, one filled primary (Start
 * campaign), Open builder outlined, and Export and Delete in the
 * More actions menu with Delete apart and red. The creator's pencil
 * renames the adventure and changes its description in a dialog,
 * and both survive a reload; another user sees no pencil. At
 * 390x844 Start campaign is in view on load and the shared layout
 * check passes; at 1440x900 it passes without the touch-size part.
 *
 * Each adventure is seeded with one NPC, so the empty-adventure
 * panel a later ticket adds never shows.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const bannerSentence =
  "Everything except the introduction starts hidden from your players until you reveal it in a campaign.";

test.describe("the adventure page header", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let headerAdventureId = "";
  let headerAdventureName = "";
  let renameAdventureId = "";
  let renameAdventureName = "";
  const renamedDescription = `A renamed coast ${stamp}`;

  async function seedAdventure(name: string): Promise<string> {
    const adventure = await creator.client
      .from("playsets")
      .insert({
        name,
        creator: creator.userId,
        description: `E2E header description ${stamp}`,
      })
      .select("id")
      .single();
    if (adventure.error || !adventure.data) {
      throw new Error(
        `e2e: could not insert the adventure: ${adventure.error?.message}`
      );
    }
    const adventureId = adventure.data.id;
    const npc = await creator.client.from("playset_npcs").insert({
      playset_id: adventureId,
      name: `E2E Header Keeper ${stamp}`,
      shared_with_players: false,
      image_filenames: [],
    });
    if (npc.error) {
      throw new Error(`e2e: could not insert the NPC: ${npc.error.message}`);
    }
    return adventureId;
  }

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-header-creator");
    otherPerson = await createPerson(config, "e2e-playset-header-other");

    headerAdventureName = `The Drowned Coast ${stamp}`;
    headerAdventureId = await seedAdventure(headerAdventureName);
    renameAdventureName = `The Salt Ledger ${stamp}`;
    renameAdventureId = await seedAdventure(renameAdventureName);
    // A new adventure is private to its creator (#828); shared, the
    // other user can open the renamed adventure and sees no pencil.
    await shareAdventure(config, renameAdventureId);
  });

  test.afterAll(async () => {
    if (config) {
      for (const id of [headerAdventureId, renameAdventureId]) {
        if (id) {
          await adminClient(config)
            .from("playsets")
            .delete()
            .eq("id", id)
            .then(() => undefined, () => undefined);
        }
      }
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => undefined);
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => undefined);
    }
  });

  test("the creator sees one filled Start campaign, Open builder outlined, and Export then a divider then Archive then Delete in red in More actions", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/adventures/${headerAdventureId}`);

    // The page's own back link, not the rail's Adventures item: both
    // are links named Adventures once the rail has rendered.
    await expect(
      page
        .locator("#main-content")
        .getByRole("link", { name: "Adventures", exact: true })
    ).toHaveAttribute("href", "/adventures");
    await expect(page.getByText("Adventure", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: headerAdventureName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(`E2E header description ${stamp}`)
    ).toBeVisible();
    await expect(page.getByText(bannerSentence)).toBeVisible();

    // Exactly one filled button on the page, and it is Start campaign.
    // The introduction editor's visually hidden "Skip to introduction
    // text" link carries the filled style in the DOM too, but it is a
    // keyboard skip link, not an action on the page, so it never
    // counts as a second filled button here.
    const filled = page
      .locator("main .MuiButton-contained")
      .filter({ hasNotText: "Skip to" });
    await expect(filled).toHaveCount(1);
    await expect(filled.first()).toHaveText("Start campaign");

    const openBuilder = page.getByRole("link", {
      name: `Open builder for ${headerAdventureName}`,
    });
    await expect(openBuilder).toBeVisible();
    await expect(openBuilder).toHaveClass(/MuiButton-outlined/);
    await expect(openBuilder).toHaveAttribute(
      "href",
      `/adventures/${headerAdventureId}/builder`
    );

    await page.getByRole("button", { name: "More actions" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const items = await menu.evaluate((el) =>
      Array.from(el.querySelectorAll(":scope > *")).map((node) =>
        node.tagName === "HR" ? "separator" : node.getAttribute("role")
      )
    );
    expect(items).toEqual([
      "menuitem",
      "separator",
      "menuitem",
      "menuitem",
    ]);
    await expect(
      page.getByRole("menuitem", { name: "Export" })
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Archive" })
    ).toBeVisible();
    const deleteItem = page.getByRole("menuitem", { name: "Delete" });
    await expect(deleteItem).toBeVisible();
    const colors = await menu.evaluate((el) => {
      const byText = (text: string) =>
        Array.from(el.querySelectorAll('[role="menuitem"]')).find(
          (item) => item.textContent?.trim() === text
        );
      return {
        exportColor: byText("Export")
          ? getComputedStyle(byText("Export")!).color
          : null,
        deleteColor: byText("Delete")
          ? getComputedStyle(byText("Delete")!).color
          : null,
      };
    });
    expect(colors.deleteColor).not.toBeNull();
    expect(colors.deleteColor).not.toBe(colors.exportColor);
  });

  test("the pencil renames the adventure and changes its description, both survive a reload, and another user sees no pencil", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/adventures/${renameAdventureId}`);
    const newName = `${renameAdventureName} II`;

    await page
      .getByRole("button", { name: "Edit name and description" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Name", { exact: true }).fill(newName);
    await dialog.getByLabel("Description").fill(renamedDescription);
    await dialog.getByRole("button", { name: "Save" }).click();

    await expect(
      page.getByRole("heading", { name: newName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(renamedDescription)).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { name: newName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(renamedDescription)).toBeVisible();

    await signInAs(page, config, otherPerson, `/adventures/${renameAdventureId}`);
    await expect(
      page.getByRole("heading", { name: newName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Edit name and description" })
    ).toHaveCount(0);
    await expect(page.getByText(bannerSentence)).toHaveCount(0);
  });

  test("at 390x844 Start campaign is in view and the layout check passes, and at 1440x900 without the touch-size part", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, creator, `/adventures/${headerAdventureId}`);

    const startCampaign = page.getByRole("link", {
      name: "Start campaign",
    });
    await expect(startCampaign).toBeVisible();
    await expect(
      page.getByRole("heading", { name: headerAdventureName, exact: true })
    ).toBeVisible();
    await layoutCheck(page, startCampaign);

    await page.setViewportSize(DESKTOP);
    await layoutCheck(page, startCampaign, { touchSize: false });
  });
});
