import { test, expect } from "./test";
import type { Locator } from "@playwright/test";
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

/**
 * An adventure's creator builds its scenes by hand (#839, spec #708,
 * user story 1): Add scene in a chapter opens the one scene form, in
 * the shared form frame, with its title, the chapter it sits in, how
 * it opens, what is at stake, what is meant to happen, the three
 * outcomes and the GM's notes. Edit opens the same form on a scene,
 * and choosing another chapter there moves the scene to the end of
 * that chapter. The up and down arrows move a scene among its own
 * chapter's scenes, and Delete asks first. Every change survives a
 * reload, and a scene row shows its title with the first line of its
 * stakes. At 390x844 the scene form opens full screen with Save in
 * view, the shared layout check passes, and the scenes' own controls
 * stay phone-sized.
 *
 * The adventure is seeded with two chapters -- Arrival, which takes
 * the scene the creator adds and moves, and Story, which takes it
 * when it moves on -- and two scenes in Arrival for the arrows to
 * swap.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const stamp = Date.now();
const adventureName = `E2E Scenes Harbour ${stamp}`;
const introduction = `E2E scenes introduction ${stamp}`;
const arrivalTitle = `E2E Arrival ${stamp}`;
const storyTitle = `E2E Story ${stamp}`;
const bellTitle = `E2E The bell rings ${stamp}`;
const lightsTitle = `E2E The lights go out ${stamp}`;
const addedSceneTitle = "The harbour at dusk";
const phoneSceneTitle = `E2E The harbour at dawn ${stamp}`;
const stakesFirstLine = "Taking the job, and **how much** the party learns.";
const stakesSecondLine = "Orrin wants the ledger back.";
const editedStakesFirstLine = "Whether the ledger leaves at all.";
const editedStakesSecondLine = "Orrin wants it back by dawn.";

/** The scenes one chapter lists, by the headings it shows, in order. */
function sceneTitles(chapter: Locator) {
  return chapter
    .getByRole("heading", { level: 4 })
    .evaluateAll((headings) => headings.map((heading) => heading.textContent));
}

test.describe("an adventure's scenes by hand", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let adventureId: string;
  let arrivalId: string;
  let storyId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-scenes-creator");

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
        description: `E2E scenes description ${stamp}`,
        introduction,
      })
      .select("id")
      .single();
    failOn("adventure", adventure.error?.message);
    adventureId = adventure.data!.id;

    for (const [title, sortOrder] of [
      [arrivalTitle, 0],
      [storyTitle, 1],
    ] as const) {
      const chapter = await creator.client
        .from("playset_chapters")
        .insert({
          playset_id: adventureId,
          title,
          summary: "",
          sort_order: sortOrder,
        })
        .select("id")
        .single();
      failOn("chapter", chapter.error?.message);
      if (title === arrivalTitle) {
        arrivalId = chapter.data!.id;
      } else {
        storyId = chapter.data!.id;
      }
    }

    // Two scenes for the arrows to swap, in Arrival.
    for (const [title, sortOrder] of [
      [bellTitle, 0],
      [lightsTitle, 1],
    ] as const) {
      const scene = await creator.client.from("playset_scenes").insert({
        playset_id: adventureId,
        chapter_id: arrivalId,
        title,
        sort_order: sortOrder,
      });
      failOn("scene", scene.error?.message);
    }
  });

  test.afterAll(async () => {
    if (config && adventureId) {
      await adminClient(config).from("playsets").delete().eq("id", adventureId);
    }
    if (config && creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
  });

  test("the creator adds a scene with every field, edits its stakes, moves it to another chapter and deletes it, each change surviving a reload", async ({
    page,
  }) => {
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );
    const story = page.locator("#playset-section-story");
    const arrival = story.getByRole("region", {
      name: `Chapter 1: ${arrivalTitle}`,
    });
    await expect(arrival).toBeVisible();

    // Add scene opens the scene form, in the shared form frame.
    await arrival
      .getByRole("button", { name: `Add scene to ${arrivalTitle}` })
      .click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await expect(
      form.locator('[data-testid="form-frame-content"]')
    ).toBeVisible();

    await form.getByLabel("Title", { exact: true }).fill(addedSceneTitle);
    await expect(form.getByLabel("Chapter", { exact: true })).toHaveValue(
      arrivalId
    );
    await form
      .getByLabel("How it opens", { exact: true })
      .fill("Fog rolls over the quay. Harbour-master Orrin counts silver.");
    await form
      .getByLabel("What's at stake", { exact: true })
      .fill(`${stakesFirstLine}\n${stakesSecondLine}`);
    await form
      .getByLabel("What's meant to happen", { exact: true })
      .fill("Orrin offers coin and mentions a deadline.");
    await form
      .getByLabel("If it goes well", { exact: true })
      .fill("You take the job on good terms.");
    await form
      .getByLabel("If it goes badly", { exact: true })
      .fill("Orrin knows you are suspicious.");
    await form.getByLabel("If you skip it", { exact: true }).fill("Cut to the boat.");
    await form
      .getByLabel("Notes", { exact: true })
      .fill("Orrin lies about the tide.");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toBeHidden();

    // The row shows the title, and the stakes' first line as rendered
    // Markdown: the words show, the raw source and the second line
    // never do.
    const expectAddedScene = async () => {
      await expect(
        arrival.getByRole("heading", { level: 4, name: addedSceneTitle })
      ).toBeVisible();
      await expect(
        arrival.getByText(
          "Taking the job, and how much the party learns."
        )
      ).toBeVisible();
      await expect(
        arrival.locator("strong", { hasText: "how much" })
      ).toBeVisible();
      await expect(arrival.getByText(stakesSecondLine)).toHaveCount(0);
      await expect(
        arrival.getByText(
          "Taking the job, and **how much** the party learns."
        )
      ).toHaveCount(0);
    };
    await expectAddedScene();
    await page.reload();
    await expectAddedScene();

    // Edit opens the same form on that scene, and its save shows.
    await arrival
      .getByRole("button", { name: `Edit ${addedSceneTitle}` })
      .click();
    const editForm = page.getByRole("dialog");
    await expect(editForm).toBeVisible();
    await expect(editForm.getByLabel("Title", { exact: true })).toHaveValue(
      addedSceneTitle
    );
    await expect(
      editForm.getByLabel("What's at stake", { exact: true })
    ).toHaveValue(`${stakesFirstLine}\n${stakesSecondLine}`);
    await editForm
      .getByLabel("What's at stake", { exact: true })
      .fill(`${editedStakesFirstLine}\n${editedStakesSecondLine}`);
    await editForm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editForm).toBeHidden();

    const expectEditedStakes = async () => {
      await expect(
        arrival.getByText("Whether the ledger leaves at all.")
      ).toBeVisible();
      await expect(arrival.getByText(editedStakesSecondLine)).toHaveCount(0);
    };
    await expectEditedStakes();
    await page.reload();
    await expectEditedStakes();

    // Choosing the other chapter in the form moves the scene to the
    // end of it, and the move stays.
    await arrival
      .getByRole("button", { name: `Edit ${addedSceneTitle}` })
      .click();
    const moveForm = page.getByRole("dialog");
    await expect(moveForm).toBeVisible();
    await moveForm
      .getByLabel("Chapter", { exact: true })
      .selectOption({ label: storyTitle });
    await moveForm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(moveForm).toBeHidden();

    const storyChapter = story.getByRole("region", {
      name: `Chapter 2: ${storyTitle}`,
    });
    const expectInStoryChapter = async () => {
      await expect(
        storyChapter.getByRole("heading", {
          level: 4,
          name: addedSceneTitle,
        })
      ).toBeVisible();
      await expect(
        arrival.getByRole("heading", { level: 4, name: addedSceneTitle })
      ).toHaveCount(0);
    };
    await expectInStoryChapter();
    await page.reload();
    await expectInStoryChapter();

    // The database holds it in the Story chapter, after nothing.
    const moved = await creator.client
      .from("playset_scenes")
      .select("chapter_id,sort_order")
      .eq("playset_id", adventureId)
      .eq("title", addedSceneTitle)
      .maybeSingle();
    expect(moved.error).toBeNull();
    expect(moved.data).toEqual({ chapter_id: storyId, sort_order: 0 });

    // Delete asks first, naming the scene, and only the confirmed
    // delete is written.
    await storyChapter
      .getByRole("button", { name: `Delete scene ${addedSceneTitle}` })
      .click();
    const confirmDialog = page.getByRole("dialog");
    await expect(confirmDialog).toContainText(
      `Delete the scene "${addedSceneTitle}"?`
    );
    await confirmDialog
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(
      storyChapter.getByRole("heading", { level: 4, name: addedSceneTitle })
    ).toHaveCount(0);
    await page.reload();
    await expect(
      story.getByRole("heading", { level: 4, name: addedSceneTitle })
    ).toHaveCount(0);

    const deleted = await creator.client
      .from("playset_scenes")
      .select("id")
      .eq("playset_id", adventureId)
      .eq("title", addedSceneTitle);
    expect(deleted.error).toBeNull();
    expect(deleted.data).toEqual([]);
  });

  test("the creator reorders two scenes in a chapter and the order survives a reload", async ({
    page,
  }) => {
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );
    const arrival = page
      .locator("#playset-section-story")
      .getByRole("region", { name: `Chapter 1: ${arrivalTitle}` });
    await expect(arrival).toBeVisible();
    await expect
      .poll(() => sceneTitles(arrival))
      .toEqual([bellTitle, lightsTitle]);

    // The second scene moves up, within its own chapter.
    await arrival.getByRole("button", { name: `Move ${lightsTitle} up` }).click();
    await expect
      .poll(() => sceneTitles(arrival))
      .toEqual([lightsTitle, bellTitle]);
    await page.reload();
    await expect
      .poll(() =>
        sceneTitles(
          page
            .locator("#playset-section-story")
            .getByRole("region", { name: `Chapter 1: ${arrivalTitle}` })
        )
      )
      .toEqual([lightsTitle, bellTitle]);

    // The database holds the new order of that chapter.
    const rows = await creator.client
      .from("playset_scenes")
      .select("title,sort_order")
      .eq("playset_id", adventureId)
      .eq("chapter_id", arrivalId)
      .order("sort_order", { ascending: true });
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([
      { title: lightsTitle, sort_order: 0 },
      { title: bellTitle, sort_order: 1 },
    ]);
  });

  test("at 390x844 the scene form opens full screen with Save in view and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );

    await page
      .getByRole("button", { name: `Add scene to ${arrivalTitle}` })
      .click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();

    // Add scene sits in the chapter's panel, so tapping it scrolled the
    // page down to it. The shared layout check reads a screen as it
    // opens, with the page at its top (as the chapter form's spec does,
    // #884), so put the page back there: the form is full screen and
    // fixed above the page, and scrolling the page behind it moves
    // nothing the creator sees of it.
    await page.evaluate(() => window.scrollTo(0, 0));

    // Full screen: the dialog covers the whole phone viewport.
    await expect
      .poll(() =>
        form.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return `${Math.round(rect.width)}x${Math.round(rect.height)}`;
        })
      )
      .toBe(`${PHONE.width}x${PHONE.height}`);
    await layoutCheck(
      page,
      form.getByRole("button", { name: "Save", exact: true })
    );

    // The phone form saves, and the scenes' own controls stay
    // phone-sized and inside the screen.
    await form.getByLabel("Title", { exact: true }).fill(phoneSceneTitle);
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toBeHidden();

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );
    const arrival = page
      .locator("#playset-section-story")
      .getByRole("region", { name: `Chapter 1: ${arrivalTitle}` });
    await expect(
      arrival.getByRole("heading", { level: 4, name: phoneSceneTitle })
    ).toBeVisible();
    // Last in its chapter, after the two seeded scenes.
    await expect.poll(() => sceneTitles(arrival)).toEqual([
      lightsTitle,
      bellTitle,
      phoneSceneTitle,
    ]);
    await layoutCheck(
      page,
      page.getByRole("button", { name: "Back to sections" })
    );
  });
});
