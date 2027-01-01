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
import { shareAdventure } from "./adventureSharing";
import { layoutCheck } from "./layoutCheck";

/**
 * The adventure page's Story section (#838, spec #708): the adventure
 * shows as chapters of scenes after the introduction instead of a
 * flat plot step list. One adventure's three plot steps run through
 * the conversion's service-role wrapper (#821), so they read as the
 * "Story" chapter's three scenes in story order -- seeded out of
 * order, so only the steps' sort order can put them right. Another
 * signed-in user, with the adventure shared so they can open it, sees
 * no chapter and no scene. At 390x844 the Story section's chapter
 * panels stack at full width and pass the shared layout check.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const stamp = Date.now();
const adventureName = `E2E Story Coast ${stamp}`;
const firstStepTitle = `E2E The tide floods ${stamp}`;
const secondStepTitle = `E2E The lights go out ${stamp}`;
const thirdStepTitle = `E2E Miri's confession ${stamp}`;

test.describe("an adventure's Story section", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let adventureId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-story-creator");
    otherPerson = await createPerson(config, "e2e-playset-story-other");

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
        introduction: `E2E story introduction ${stamp}`,
      })
      .select("id")
      .single();
    failOn("adventure", adventure.error?.message);
    adventureId = adventure.data!.id;
    // A new adventure is private to its creator (#828); shared, the
    // other person can open it and see no story.
    await shareAdventure(config, adventureId);

    // Three plot steps, seeded out of story order: the converted
    // scenes' order comes from each step's sort order alone.
    for (const [sortOrder, title] of [
      [2, thirdStepTitle],
      [0, firstStepTitle],
      [1, secondStepTitle],
    ] as const) {
      const step = await creator.client.from("playset_plot_steps").insert({
        playset_id: adventureId,
        title,
        summary: `E2E story summary ${sortOrder} ${stamp}`,
        sort_order: sortOrder,
      });
      failOn("plot step", step.error?.message);
    }

    // The conversion's test wrapper (#821) is the service role's, so
    // the seeded steps become the adventure's "Story" chapter and its
    // scenes here, before anyone opens the page.
    const converted = await adminClient(config).rpc(
      "convert_plot_steps_to_scenes_for_tests"
    );
    if (converted.error) {
      throw new Error(
        `e2e: could not convert the plot steps: ${converted.error.message}`
      );
    }
  });

  test.afterAll(async () => {
    if (config && adventureId) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", adventureId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("the creator sees the converted plot steps as the Story chapter's scenes in story order", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    const story = page.locator("#playset-section-story");
    await expect(
      story.getByRole("heading", { name: "Introduction", exact: true })
    ).toBeVisible();
    const chapter = story.getByRole("region", {
      name: "Chapter 1: Story",
    });
    await expect(chapter).toBeVisible();
    await expect(
      chapter.getByRole("heading", { name: "Story", exact: true })
    ).toBeVisible();

    // The three converted scenes stand in story order, whatever
    // order their rows went in.
    const sceneHeadings = chapter.getByRole("heading", { level: 4 });
    await expect(sceneHeadings).toHaveText([
      firstStepTitle,
      secondStepTitle,
      thirdStepTitle,
    ]);
    const tops = await sceneHeadings.evaluateAll((headings) =>
      headings.map((heading) => heading.getBoundingClientRect().top)
    );
    expect(tops[0]).toBeLessThan(tops[1]);
    expect(tops[1]).toBeLessThan(tops[2]);

    // The flat plot step list has left the page.
    await expect(page.getByText("Plot steps", { exact: true })).toHaveCount(0);
  });

  test("another signed-in user sees no chapter and no scene", async ({
    page,
  }) => {
    await signInAs(page, config, otherPerson, `/adventures/${adventureId}`);

    await expect(
      page.getByRole("heading", { name: adventureName, exact: true })
    ).toBeVisible();
    await expect(page.getByText(`E2E story introduction ${stamp}`)).toBeVisible();
    await expect(page.getByText("Chapter 1", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Story", { exact: true })).toHaveCount(0);
    for (const title of [firstStepTitle, secondStepTitle, thirdStepTitle]) {
      await expect(page.getByText(title)).toHaveCount(0);
    }
  });

  test("at 390x844 the Story section's chapters stack at full width and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${adventureId}?section=story`
    );

    const chapter = page.getByRole("region", { name: "Chapter 1: Story" });
    await expect(chapter).toBeVisible();
    await expect(
      chapter.getByRole("heading", { name: firstStepTitle, exact: true })
    ).toBeVisible();

    // The panel is no wider than the screen it sits in, so nothing
    // scrolls sideways at phone width.
    const fits = await chapter.evaluate((panel) => {
      const rect = panel.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth;
    });
    expect(fits).toBe(true);

    const backButton = page.getByRole("button", { name: "Back to sections" });
    await layoutCheck(page, backButton);
  });
});
