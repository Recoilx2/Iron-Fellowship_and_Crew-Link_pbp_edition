import { test, expect } from "@playwright/test";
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
 * The builder page's conversation (spec #248, ticket #317): a GM
 * copies Starforged, opens its builder, sends "hello" and watches the
 * builder's reply stream in; after a reload both messages are still
 * there, read back from the saved conversation.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the GM assistant specs): the spec points the stack's
 * functions container at it over `host.docker.internal` through the
 * shared `GM_ASSISTANT_*` settings the builder routes read, then
 * restores the pristine config, so the run never touches a real
 * provider. Nothing here may skip: setup throws without a running
 * stack copy, so a misconfigured run fails instead of passing
 * silently. The copy's name is fixed by the copy flow, so stale copies
 * under it are cleared first and after, as in the copy spec.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4017);
const TEST_API_KEY = "sk-e2e-builder-conversation-key-001";

/**
 * Where the stack copy's env file is. Playwright runs from the repo
 * root while `ENV_FILE` is written for `supabase/` (which `e2e.sh`
 * enforces and absolutizes before exporting): anchor a relative value
 * at the `supabase/` dir beside the `e2e/` dir instead of the test
 * runner's working directory, so the lookup works from anywhere.
 */
function resolveEnvFile(value: string): string {
  if (isAbsolute(value)) {
    return value;
  }
  return resolve(dirname(__dirname), "supabase", basename(value));
}

test.describe("ruleset builder conversation", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let copyId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the panel starts from the pristine stack"
      );
    }
    // A stale copy from an interrupted earlier run would duplicate its
    // heading on this stack: clear every row under the copy's name.
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    gm = await createPerson(config, "e2e-ruleset-builder-chat");

    // Point the functions container at the fake model server. The
    // builder routes share the GM assistant's endpoint variables, the
    // fake runs on the host, the container reaches it over
    // host.docker.internal, and the API key is a throwaway test value.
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
      if (copyId) {
        await adminClient(config)
          .from("rulesets")
          .delete()
          .eq("id", copyId)
          .then(() => undefined, () => undefined);
      }
      await adminClient(config)
        .from("rulesets")
        .delete()
        .eq("name", "Copy of Starforged")
        .then(() => undefined, () => undefined);
      if (gm) {
        await deletePerson(config, gm.userId).catch(() => undefined);
      }
    }
  });

  test("streams the builder's reply to a copied ruleset's conversation and keeps it after a reload", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();

    await page.getByRole("button", { name: "Copy Starforged" }).click();
    await expect(
      page
        .getByRole("heading", { name: "Copy of Starforged", exact: true })
        .first()
    ).toBeVisible();

    const { data: copies, error } = await gm.client
      .from("rulesets")
      .select("id")
      .eq("name", "Copy of Starforged")
      .eq("creator", gm.userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !copies || copies.length === 0) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    copyId = (copies[0] as { id: string }).id;

    // The creator's copy opens its builder, onto the conversation area.
    await page
      .getByRole("link", { name: "Open builder for Copy of Starforged" })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`/rulesets/${copyId}/builder$`));
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();

    // Sending "hello" starts a conversation and streams the stand-in
    // model's reply in ("Hello traveller", in two chunks).
    await page.getByPlaceholder(/Ask the builder/).fill("hello");
    await page.getByRole("button", { name: "Send to builder" }).click();
    await expect(page.getByText("Hello traveller")).toBeVisible();
    await expect(page.getByText("hello", { exact: true })).toBeVisible();

    // The stand-in served the turn (its first allowed model, since the
    // request carries no model and no saved pick exists yet).
    expect(
      fake?.receivedChats.some(
        (chat) => chat.body.model === "live-chat-model"
      )
    ).toBe(true);

    // After a reload both messages are read back from the saved
    // conversation.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    await expect(page.getByText("hello", { exact: true })).toBeVisible();
    await expect(page.getByText("Hello traveller")).toBeVisible();
  });
});
