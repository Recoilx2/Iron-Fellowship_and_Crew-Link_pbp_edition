import { test, expect } from "./test";
import type { Page } from "@playwright/test";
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
 * An adventure's creator builds the story by hand (#884, spec #708):
 * Add chapter under the last chapter and Edit at a chapter's title
 * row open the one chapter form, in the shared form frame; the up and
 * down arrows move a chapter through the story order, and Delete asks
 * first, naming the chapter and how many of its scenes go with it.
 * Every change survives a reload, and deleting a chapter takes its
 * scenes with it. Another signed-in user sees no chapter and no edit
 * control At 390x844 the chapter form opens full screen with Save in
 * view, the shared layout check passes, and the chapter's own
 * controls stay phone-sized.
 *
 * The adventure is seeded (as the sections spec seeds one) with a
 * chapter of two scenes, so the creator has a chapter to move the new
 * one above; the scenes a delete proves are seeded onto the added
 * chapter, as the scene editor comes in its own ticket.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const stamp = Date.now();
const adventureName = `E2E Chapters Coast ${stamp}`;
const introduction = `E2E chapters introduction ${stamp}`;
const seededChapterTitle = `E2E Low Tide ${stamp}`;
const addedChapterTitle = "Arrival";
const phoneChapterTitle = `E2E Spring Tide ${stamp}`;
const firstSceneTitle = `E2E The tide floods ${stamp}`;
const secondSceneTitle = `E2E The lights go out ${stamp}`;
const thirdSceneTitle = `E2E The bell rings ${stamp}`;

test.describe("an adventure's chapters by hand", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let adventureId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-chapters-creator");
    otherPerson = await createPerson(config, "e2e-playset-chapters-other");

    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };

    const adventure = await creator.client
      .from("playsets")
      .insert({
        name: adventureName,
        creator: creator.userId,
        description: `E2E chapters description ${stamp}`,
        introduction,
      })
      .select("id")
      .single();
    failOn("adventure", adventure.error?.message);
    adventureId = adventure.data!.id;

    // The chapter the added one is moved above, with two scenes.
    const chapter = await creator.client
      .from("playset_chapters")
      .insert({
        playset_id: adventureId,
        title: seededChapterTitle,
        summary: `E2E seeded chapter summary ${stamp}`,
        sort_order: 0,
      })
      .select("id")
      .single();
    failOn("chapter", chapter.error?.message);
    for (const [index, title] of [
      [0, firstSceneTitle],
      [1, secondSceneTitle],
    ] as const) {
      const scene = await creator.client.from("playset_scenes").insert({
        playset_id: adventureId,
        chapter_id: chapter.data!.id,
        title,
        sort_order: index,
      });
      failOn("scene", scene.error?.message);
    }
  });

  test.afterAll(async () => {
    if (config && adventureId) {
      await adminClient(config).from("playsets").delete().eq("id", adventureId);
    }
    for (const person of [creator, otherPerson]) {
      if (person) {
        await deletePerson(config, person.userId).catch(() => {});
      }
    }
  });

  /** The chapter panels the Story section lists, in the order shown. */
  function chapterLabels(page: Page) {
    return page
      .locator("#playset-section-story")
      .locator('section[aria-label^="Chapter "]')
      .evaluateAll((panels) => panels.map((panel) => panel.getAttribute("aria-label")));
  }

  test("the creator adds, edits, reorders and deletes a chapter, each change surviving a reload, and deleting removes its scenes", async ({
    page,
  }) => {
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );
    const story = page.locator("#playset-section-story");
    await expect(
      story.getByRole("region", { name: `Chapter 1: ${seededChapterTitle}` })
    ).toBeVisible();

    // Add chapter opens the chapter form.
    await page.getByRole("button", { name: "Add chapter", exact: true }).click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    // The shared form frame: its scrolling body holds the fields.
    await expect(
      form.locator('[data-testid="form-frame-content"]')
    ).toBeVisible();
    await form.getByLabel("Title", { exact: true }).fill(addedChapterTitle);
    await form
      .getByLabel("Summary", { exact: true })
      .fill("The party **wades** ashore at dawn.");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toBeHidden();

    const expectArrivalListed = async () => {
      const arrival = story.getByRole("region", {
        name: `Chapter 2: ${addedChapterTitle}`,
      });
      await expect(arrival).toBeVisible();
      // The summary renders as Markdown: the words show, the raw
      // source never does.
      await expect(
        arrival.getByText("The party wades ashore at dawn.")
      ).toBeVisible();
      await expect(arrival.locator("strong", { hasText: "wades" })).toBeVisible();
      await expect(
        story.getByText("The party **wades** ashore at dawn.")
      ).toHaveCount(0);
    };
    await expectArrivalListed();
    await page.reload();
    await expectArrivalListed();

    // Edit opens the same form on that chapter, and its save shows.
    await page
      .getByRole("button", { name: `Edit ${addedChapterTitle}` })
      .click();
    const editForm = page.getByRole("dialog");
    await expect(editForm).toBeVisible();
    await expect(editForm.getByLabel("Title", { exact: true })).toHaveValue(
      addedChapterTitle
    );
    await expect(editForm.getByLabel("Summary", { exact: true })).toHaveValue(
      "The party **wades** ashore at dawn."
    );
    await editForm
      .getByLabel("Summary", { exact: true })
      .fill("The party **stumbles** ashore at dusk.");
    await editForm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editForm).toBeHidden();
    await expect(
      story.getByText("The party stumbles ashore at dusk.")
    ).toBeVisible();
    await expect(story.getByText("The party wades ashore at dawn.")).toHaveCount(
      0
    );
    await page.reload();
    await expect(
      story.getByText("The party stumbles ashore at dusk.")
    ).toBeVisible();

    // The arrow moves it above the seeded chapter, and the order stays.
    expect(await chapterLabels(page)).toEqual([
      `Chapter 1: ${seededChapterTitle}`,
      `Chapter 2: ${addedChapterTitle}`,
    ]);
    await page
      .getByRole("button", { name: `Move ${addedChapterTitle} up` })
      .click();
    await expect
      .poll(() => chapterLabels(page))
      .toEqual([
        `Chapter 1: ${addedChapterTitle}`,
        `Chapter 2: ${seededChapterTitle}`,
      ]);
    await page.reload();
    await expect
      .poll(() => chapterLabels(page))
      .toEqual([
        `Chapter 1: ${addedChapterTitle}`,
        `Chapter 2: ${seededChapterTitle}`,
      ]);

    // The added chapter holds three scenes (seeded here: the scene
    // editor is its own ticket), so the delete proves they go with it.
    const addedRow = await creator.client
      .from("playset_chapters")
      .select("id")
      .eq("playset_id", adventureId)
      .eq("title", addedChapterTitle)
      .maybeSingle();
    expect(addedRow.error).toBeNull();
    const addedChapterId = addedRow.data!.id;
    for (const [index, title] of [
      [0, firstSceneTitle],
      [1, secondSceneTitle],
      [2, thirdSceneTitle],
    ] as const) {
      const scene = await creator.client.from("playset_scenes").insert({
        playset_id: adventureId,
        chapter_id: addedChapterId,
        title,
        sort_order: index,
      });
      expect(scene.error).toBeNull();
    }
    await page.reload();
    const arrival = story.getByRole("region", {
      name: `Chapter 1: ${addedChapterTitle}`,
    });
    await expect(arrival.getByRole("heading", { level: 4 })).toHaveText([
      firstSceneTitle,
      secondSceneTitle,
      thirdSceneTitle,
    ]);

    await page
      .getByRole("button", { name: `Delete chapter ${addedChapterTitle}` })
      .click();
    const confirmDialog = page.getByRole("dialog");
    await expect(confirmDialog).toContainText(
      `Delete the chapter "${addedChapterTitle}" and its 3 scenes?`
    );
    await confirmDialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(
      story.getByRole("region", { name: `Chapter 1: ${addedChapterTitle}` })
    ).toHaveCount(0);
    await page.reload();
    await expect(
      story.getByRole("region", { name: `Chapter 1: ${addedChapterTitle}` })
    ).toHaveCount(0);

    // The chapter and its scenes are gone from the database too.
    const chaptersLeft = await creator.client
      .from("playset_chapters")
      .select("id")
      .eq("id", addedChapterId);
    expect(chaptersLeft.error).toBeNull();
    expect(chaptersLeft.data).toEqual([]);
    const scenesLeft = await creator.client
      .from("playset_scenes")
      .select("id")
      .eq("chapter_id", addedChapterId);
    expect(scenesLeft.error).toBeNull();
    expect(scenesLeft.data).toEqual([]);
  });

  test("another signed-in user sees no chapter and no edit control", async ({
    page,
  }) => {
    await shareAdventure(config, adventureId);
    await signInAs(page, config, otherPerson, `/adventures/${adventureId}`);

    await expect(
      page.getByRole("heading", { name: adventureName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(introduction)).toBeVisible();

    await expect(
      page.getByRole("button", { name: "Add chapter", exact: true })
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Move / })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /^Delete chapter / })
    ).toHaveCount(0);
    await expect(page.locator("#playset-section-story")).toHaveCount(0);
    for (const title of [seededChapterTitle, addedChapterTitle]) {
      await expect(page.getByText(title, { exact: true })).toHaveCount(0);
    }
  });

  test("at 390x844 the chapter form opens full screen with Save in view and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );

    await page.getByRole("button", { name: "Add chapter", exact: true }).click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();

    // Add chapter sits under the last chapter, so tapping it scrolled
    // the page down to it. The shared layout check reads a screen as
    // it opens, with the page at its top (as the threat form's spec
    // does, #840), so put the page back there: the form is full
    // screen and fixed above the page, and scrolling the page behind
    // it moves nothing the creator sees of it.
    await page.evaluate(() => window.scrollTo(0, 0));

    // Full screen: the dialog covers the whole phone viewport.
    const box = await form.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(box).toEqual({ width: PHONE.width, height: PHONE.height });
    await layoutCheck(
      page,
      form.getByRole("button", { name: "Save", exact: true })
    );

    // The phone form saves, and the chapter's own controls stay
    // phone-sized and inside the screen.
    await form.getByLabel("Title", { exact: true }).fill(phoneChapterTitle);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toBeHidden();

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );
    await expect(
      page.getByRole("region", { name: `Chapter 2: ${phoneChapterTitle}` })
    ).toBeVisible();
    await layoutCheck(page, page.getByRole("button", { name: "Back to sections" }));
  });
});
