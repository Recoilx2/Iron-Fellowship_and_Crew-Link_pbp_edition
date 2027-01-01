import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "../src/api-calls/testing/fakeAssistantUpstream";
import {
  detectComposeProject,
  readEnvFile,
  recreateFunctionsContainer,
  waitForFunctionsReady,
  type ComposeTarget,
} from "../src/api-calls/testing/liveFunctions";

/**
 * Editing proposed random tables and introductions before
 * applying them (#489, spec #250; #866): the creator opens the
 * builder for a playset, the stand-in model proposes a random
 * table, a pending plot step (read as a scene when it applies)
 * and an introduction with `propose_playset_item` calls (#393),
 * and the creator edits the table and the introduction from their
 * cards. Editing the table to leave a gap is refused naming the
 * gap; closing the gap again (with an edited row) saves, survives
 * a reload, and applying it writes the edited rows. The applied
 * scene lands last in the first chapter, after the scene already
 * there (its card and form steps are the builder scene screen
 * ticket's), and the edited introduction replaces the playset's.
 *
 * The fake model server stands in as in the other playset builder
 * specs: the spec points the stack's functions container at it over
 * `host.docker.internal` through the shared `GM_ASSISTANT_*`
 * settings the builder routes read, then restores the pristine
 * config, so the run never touches a real provider. Nothing here
 * may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4024);
const TEST_API_KEY = "sk-e2e-playset-builder-table-edits-key-001";
const stamp = Date.now();
const playsetName = `E2E Playset Table Edits ${stamp}`;
const proposedSceneTitle = "Open the tide gate";
const proposedIntroduction =
  "The harbour towns pay the salt tithe at dawn.";
const editedIntroduction = "The tide towns settle their debts at dusk.";

/**
 * Where the stack copy's env file is, anchored at `supabase/` beside
 * `e2e/` for a relative value, as in the other builder specs.
 */
function resolveEnvFile(value: string): string {
  if (isAbsolute(value)) {
    return value;
  }
  return resolve(dirname(__dirname), "supabase", basename(value));
}

test.describe("editing playset builder table and introduction proposals", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let creator: E2EPerson;
  let playsetId = "";
  let firstChapterId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the builder starts from the pristine stack"
      );
    }
    creator = await createPerson(
      config,
      "e2e-playset-builder-table-edits"
    );

    const playset = await creator.client
      .from("playsets")
      .insert({
        name: playsetName,
        creator: creator.userId,
        introduction: "The old introduction.",
      })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    playsetId = playset.data.id;

    // A first chapter already there, holding a scene: the applied
    // scene must land at the end of that chapter, after it.
    const { data: chapter, error: chapterError } = await creator.client
      .from("playset_chapters")
      .insert({
        playset_id: playsetId,
        title: "The opening",
        sort_order: 5,
      })
      .select("id")
      .single();
    if (chapterError || !chapter) {
      throw new Error(
        `e2e: could not insert the existing chapter: ${chapterError?.message}`
      );
    }
    firstChapterId = chapter.id;
    const { error: sceneError } = await creator.client
      .from("playset_scenes")
      .insert({
        playset_id: playsetId,
        chapter_id: firstChapterId,
        title: "Reach the tide gate",
        sort_order: 5,
      });
    if (sceneError) {
      throw new Error(
        `e2e: could not insert the existing scene: ${sceneError.message}`
      );
    }

    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
    });
    await waitForFunctionsReady(functionsBase);
    configured = true;
  });

  test.afterAll(async () => {
    try {
      if (target && configured) {
        recreateFunctionsContainer(target, {});
        await waitForFunctionsReady(functionsBase).catch(() => undefined);
      }
    } finally {
      await fake?.close().catch(() => undefined);
      fake = null;
      if (playsetId) {
        await adminClient(config)
          .from("playsets")
          .delete()
          .eq("id", playsetId)
          .then(() => undefined, () => undefined);
      }
      if (creator) {
        await deletePerson(config, creator.userId).catch(() => undefined);
      }
    }
  });

  /** Opens this playset's builder as its creator. */
  async function openBuilder(page: Page) {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await page
      .getByRole("link", { name: `Open builder for ${playsetName}` })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/(playsets|adventures)/${playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

  test("the creator edits a proposed table to close a gap and an introduction, reloads, applies each and the scene, and the playset shows the edited items", async ({
    page,
  }) => {
    await openBuilder(page);

    // The stand-in proposes a random table, a pending plot step
    // (which applies as a scene, #866) and an introduction: one
    // reply, three cards.
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here are three proposals."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_playset_item",
        arguments: {
          kind: "random-table",
          name: "Harbour weather",
          dieSize: 6,
          rows: [
            { low: 1, high: 3, result: "Calm" },
            { low: 4, high: 6, result: "Storm" },
          ],
        },
      },
      {
        index: 1,
        name: "propose_playset_item",
        arguments: {
          kind: "plot-step",
          title: proposedSceneTitle,
          summary: "Miri works the winch at low tide.",
          details: "The chain is rusted through.",
        },
      },
      {
        index: 2,
        name: "propose_playset_item",
        arguments: {
          kind: "introduction",
          introduction: proposedIntroduction,
        },
      },
    ];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose a table, a scene and an introduction");
    await page.getByRole("button", { name: "Send to builder" }).click();

    // Keyed on each card's stable eyebrow, not on text the edit
    // replaces: once the form opens the preview (and its proposed
    // value as page text) is gone, so a hasText filter on the
    // proposed name/title/text would resolve to nothing.
    const tableCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Random table" });
    await expect(tableCard).toBeVisible();
    await expect(tableCard).toContainText("Harbour weather");
    await expect(
      tableCard.getByRole("button", { name: "Apply proposal" })
    ).toBeVisible();
    const sceneCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Scene" });
    await expect(sceneCard).toBeVisible();
    await expect(sceneCard).toContainText(proposedSceneTitle);
    const introductionCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Introduction" });
    await expect(introductionCard).toBeVisible();
    await expect(introductionCard).toContainText(proposedIntroduction);

    // Editing the table to leave face 3 uncovered is refused naming
    // the gap, and the form stays open: the gapped edit saves
    // nothing, so there is no edited version to apply.
    await tableCard.getByRole("button", { name: "Edit proposal" }).click();
    await tableCard.getByRole("textbox", { name: "Row 1 high" }).fill("2");
    await tableCard
      .getByRole("button", { name: "Save edited proposal" })
      .click();
    await expect(tableCard).toContainText(
      "Gap in ranges: no row covers 3."
    );
    await expect(
      tableCard.getByRole("button", { name: "Save edited proposal" })
    ).toBeVisible();

    // Closing the gap again, with an edited row, saves: the card
    // shows the edited rows in place of the originals at once.
    await tableCard.getByRole("textbox", { name: "Row 1 high" }).fill("3");
    await tableCard
      .getByRole("textbox", { name: "Row 2 result" })
      .fill("Tempest");
    await tableCard
      .getByRole("button", { name: "Save edited proposal" })
      .click();
    await expect(tableCard).toContainText("Tempest");
    await expect(tableCard).not.toContainText("Storm");

    // After a reload the table card still shows the edited rows:
    // the edit was saved on the proposal, not held only on screen.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const reloadedTableCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Random table" });
    await expect(reloadedTableCard).toBeVisible();
    await expect(reloadedTableCard).toContainText("Tempest");
    await expect(reloadedTableCard).not.toContainText("Storm");
    await reloadedTableCard
      .getByRole("button", { name: "Apply proposal" })
      .click();
    await expect(reloadedTableCard).toContainText("Applied");

    // Applying the pending plot-step proposal adds it as a scene,
    // last in the first chapter, after the scene already there.
    // (Editing a scene proposal is the builder scene screen
    // ticket's step, not this spec's.)
    const reloadedSceneCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Scene" });
    await expect(reloadedSceneCard).toBeVisible();
    await expect(reloadedSceneCard).toContainText(proposedSceneTitle);
    await reloadedSceneCard
      .getByRole("button", { name: "Apply proposal" })
      .click();
    await expect(reloadedSceneCard).toContainText("Applied");

    await expect
      .poll(
        async () => {
          const { data, error } = await creator.client
            .from("playset_scenes")
            .select("title,sort_order")
            .eq("chapter_id", firstChapterId)
            .order("sort_order", { ascending: true });
          if (error) {
            throw new Error(
              `e2e: could not read the first chapter's scenes: ${error.message}`
            );
          }
          return (data ?? []).map(
            (row) => (row as { title: string }).title
          );
        },
        { timeout: 30_000 }
      )
      .toEqual(["Reach the tide gate", proposedSceneTitle]);

    // Editing the introduction and saving shows the edited text;
    // after a reload it is still the edited version, and applying
    // it replaces the playset's introduction.
    const editedIntroductionCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Introduction" });
    await expect(editedIntroductionCard).toBeVisible();
    await expect(editedIntroductionCard).toContainText(proposedIntroduction);
    await editedIntroductionCard
      .getByRole("button", { name: "Edit proposal" })
      .click();
    await editedIntroductionCard
      .getByRole("textbox", { name: "Introduction" })
      .fill(editedIntroduction);
    await editedIntroductionCard
      .getByRole("button", { name: "Save edited proposal" })
      .click();
    await expect(editedIntroductionCard).toContainText(editedIntroduction);
    await expect(editedIntroductionCard).not.toContainText(
      proposedIntroduction
    );

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const reloadedIntroductionCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Introduction" });
    await expect(reloadedIntroductionCard).toBeVisible();
    await expect(reloadedIntroductionCard).toContainText(editedIntroduction);
    await expect(reloadedIntroductionCard).not.toContainText(
      proposedIntroduction
    );
    // The applied scene card likewise still shows its title as
    // applied after the reload.
    const reloadedScene = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "New Scene" });
    await expect(reloadedScene).toContainText(proposedSceneTitle);
    await expect(reloadedScene).toContainText("Applied");
    await reloadedIntroductionCard
      .getByRole("button", { name: "Apply proposal" })
      .click();
    await expect(reloadedIntroductionCard).toContainText("Applied");

    // The playset page now shows the edited random table with its
    // die and rows and the edited introduction in place of the old
    // one. (The scene's card is the builder scene screen ticket's.)
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: "Random tables", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Harbour weather")).toBeVisible();
    await expect(page.getByText("Die: d6")).toBeVisible();
    await expect(page.getByText("1 - 3: Calm")).toBeVisible();
    await expect(page.getByText("4 - 6: Tempest")).toBeVisible();
    await expect(page.getByText("4 - 6: Storm")).toHaveCount(0);
    await expect(page.getByText(editedIntroduction)).toBeVisible();
    await expect(page.getByText(proposedIntroduction)).toHaveCount(0);
    await expect(page.getByText("The old introduction.")).toHaveCount(0);

    // The applied scene shows under Story (#838): in the chapter
    // already there, after the scene that was already there.
    const story = page.locator("#playset-section-story");
    const chapter = story.getByRole("region", {
      name: "Chapter 1: The opening",
    });
    await expect(chapter).toBeVisible();
    await expect(chapter.getByRole("heading", { level: 4 })).toHaveText([
      "Reach the tide gate",
      proposedSceneTitle,
    ]);
  });
});
