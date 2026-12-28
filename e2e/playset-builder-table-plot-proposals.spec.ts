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
 * Playset proposal cards for random tables, plot steps and the
 * introduction (#380, spec #250): the creator opens the builder
 * for a playset, the stand-in model proposes a random table, a
 * plot step and an introduction with `propose_playset_item` calls
 * (#393), and the creator applies each from its card -- the table
 * joins the playset's random tables, the step lands last after
 * the step already there, and the introduction replaces the
 * playset's current one. The playset page then shows all three.
 *
 * The fake model server stands in as in the other builder specs:
 * the spec points the stack's functions container at it over
 * `host.docker.internal` through the shared `GM_ASSISTANT_*`
 * settings the builder routes read, then restores the pristine
 * config, so the run never touches a real provider. Nothing here
 * may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4022);
const TEST_API_KEY = "sk-e2e-playset-builder-tables-key-001";
const stamp = Date.now();
const playsetName = `E2E Playset Tables ${stamp}`;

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

test.describe("playset builder table, plot step and introduction proposal cards", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let creator: E2EPerson;
  let playsetId = "";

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
    creator = await createPerson(config, "e2e-playset-builder-tables");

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

    // A step already there: the applied step must land after it.
    const { error: stepError } = await creator.client
      .from("playset_plot_steps")
      .insert({
        playset_id: playsetId,
        title: "Reach the tide gate",
        sort_order: 5,
      });
    if (stepError) {
      throw new Error(
        `e2e: could not insert the existing plot step: ${stepError.message}`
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

  test("the creator applies a proposed random table, plot step and introduction and sees each on the playset page", async ({
    page,
  }) => {
    await openBuilder(page);

    // The stand-in proposes a random table, a plot step and an
    // introduction: one reply, three cards.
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
          title: "Open the tide gate",
          summary: "Miri works the winch at low tide.",
          details: "The chain is rusted through.",
        },
      },
      {
        index: 2,
        name: "propose_playset_item",
        arguments: {
          kind: "introduction",
          introduction: "The harbour towns pay the salt tithe at dawn.",
        },
      },
    ];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose a table, a plot step and an introduction");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const tableCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Harbour weather" });
    await expect(tableCard).toBeVisible();
    await expect(
      tableCard.getByRole("button", { name: "Apply proposal" })
    ).toBeVisible();
    const plotStepCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Open the tide gate" });
    await expect(plotStepCard).toBeVisible();
    const introductionCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "The harbour towns pay the salt tithe at dawn." });
    await expect(introductionCard).toBeVisible();

    // Applying each card writes its item and marks the proposal
    // applied in the same step.
    await tableCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(tableCard).toContainText("Applied");
    await plotStepCard
      .getByRole("button", { name: "Apply proposal" })
      .click();
    await expect(plotStepCard).toContainText("Applied");
    await introductionCard
      .getByRole("button", { name: "Apply proposal" })
      .click();
    await expect(introductionCard).toContainText("Applied");

    // The plot step was placed last, after the step already there.
    await expect
      .poll(
        async () => {
          const { data, error } = await creator.client
            .from("playset_plot_steps")
            .select("title,sort_order")
            .eq("playset_id", playsetId)
            .order("sort_order", { ascending: true });
          if (error) {
            throw new Error(
              `e2e: could not read the playset plot steps: ${error.message}`
            );
          }
          return (data ?? []).map(
            (row) => (row as { title: string }).title
          );
        },
        { timeout: 30_000 }
      )
      .toEqual(["Reach the tide gate", "Open the tide gate"]);

    // The playset page now shows the random table with its die and
    // rows, both plot steps in order, and the new introduction in
    // place of the old one.
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: "Random tables", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Harbour weather")).toBeVisible();
    await expect(page.getByText("Die: d6")).toBeVisible();
    await expect(page.getByText("1 - 3: Calm")).toBeVisible();
    await expect(page.getByText("4 - 6: Storm")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Plot steps", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Reach the tide gate")).toBeVisible();
    await expect(page.getByText("Open the tide gate")).toBeVisible();
    await expect(
      page.getByText("Miri works the winch at low tide.")
    ).toBeVisible();
    await expect(page.getByText("The chain is rusted through.")).toBeVisible();
    await expect(
      page.getByText("The harbour towns pay the salt tithe at dawn.")
    ).toBeVisible();
    await expect(page.getByText("The old introduction.")).toHaveCount(0);
  });
});
