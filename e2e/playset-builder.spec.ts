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
import { shareAdventure } from "./adventureSharing";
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
 * The builder for a playset (spec #250, ticket #376): a playset's
 * creator opens its builder from the playset page's Open builder
 * action, sends "hello" and watches the stand-in model's reply
 * stream in; after a reload both messages are still there, read
 * back from the saved playset conversation. The picker shows the
 * stand-in's first listed model, listed for the playset target.
 * Another signed-in user sees no Open builder action on the playset
 * page and, at the builder's address, only the creator-only message.
 *
 * The fake model server stands in as in the ruleset builder
 * conversation spec: the spec points the stack's functions container
 * at it over `host.docker.internal` through the shared
 * `GM_ASSISTANT_*` settings the builder routes read, then restores
 * the pristine config, so the run never touches a real provider.
 * Nothing here may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4019);
const TEST_API_KEY = "sk-e2e-playset-builder-key-001";
const stamp = Date.now();
const playsetName = `E2E Playset Builder ${stamp}`;

/**
 * Where the stack copy's env file is, anchored at `supabase/` beside
 * `e2e/` for a relative value, as in the ruleset builder specs.
 */
function resolveEnvFile(value: string): string {
  if (isAbsolute(value)) {
    return value;
  }
  return resolve(dirname(__dirname), "supabase", basename(value));
}

test.describe("the builder for a playset", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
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
    creator = await createPerson(config, "e2e-playset-builder-creator");
    otherPerson = await createPerson(config, "e2e-playset-builder-other");

    // The playset arrives through the API as its creator, as the
    // builder or import would insert it (later tickets).
    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    playsetId = playset.data.id;
    await shareAdventure(config, playsetId);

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
      if (otherPerson) {
        await deletePerson(config, otherPerson.userId).catch(() => undefined);
      }
    }
  });

  test("the creator opens the builder from the playset page, streams a reply that survives a reload, and sees the model picker", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);

    // The creator's playset page offers Open builder, onto the
    // conversation area with the model picker.
    await page
      .getByRole("link", { name: `Open builder for ${playsetName}` })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/(playsets|adventures)/${playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    await expect(page.getByText(playsetName).first()).toBeVisible();
    // The documents area shows for a playset target (#377); no
    // ruleset view area does (#376), and proposals are #378.
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Ruleset view", exact: true })
    ).toHaveCount(0);

    // The picker lists the stand-in's models for the playset and
    // shows the first allowed one.
    await expect(page.getByRole("combobox", { name: "Model" })).toHaveValue(
      "live-chat-model"
    );

    // Sending "hello" starts a playset conversation and streams the
    // stand-in model's reply in ("Hello traveller", in two chunks).
    await page.getByPlaceholder(/Ask the builder/).fill("hello");
    await page.getByRole("button", { name: "Send to builder" }).click();
    await expect(page.getByText("Hello traveller")).toBeVisible();
    await expect(page.getByText("hello", { exact: true })).toBeVisible();
    expect(
      fake?.receivedChats.some(
        (chat) => chat.body.model === "live-chat-model"
      )
    ).toBe(true);

    // The conversation is kept on the playset: its row names the
    // playset and no ruleset.
    const { data: conversations, error } = await creator.client
      .from("builder_conversations")
      .select("ruleset_id,playset_id")
      .eq("playset_id", playsetId);
    if (error) {
      throw new Error(`e2e: could not read the conversations: ${error.message}`);
    }
    expect(conversations).toHaveLength(1);
    expect(conversations?.[0]).toMatchObject({
      ruleset_id: null,
      playset_id: playsetId,
    });

    // After a reload both messages are read back from the saved
    // playset conversation.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    await expect(page.getByText("hello", { exact: true })).toBeVisible();
    await expect(page.getByText("Hello traveller")).toBeVisible();
  });

  test("another user sees no Open builder action and, at the builder's address, the creator-only message", async ({
    page,
  }) => {
    await signInAs(page, config, otherPerson, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: `Open builder for ${playsetName}`,
      })
    ).toHaveCount(0);

    await signInAs(
      page,
      config,
      otherPerson,
      `/playsets/${playsetId}/builder`
    );
    await expect(
      page.getByText("Only this adventure's creator can open its builder.")
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toHaveCount(0);
  });
});
