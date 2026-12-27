import { test, expect } from "./test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  joinCampaignAs,
  resolveEnvFile,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  FAKE_CHAT_MODEL,
  FAKE_OTHER_MODEL,
  FAKE_THIRD_MODEL,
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
 * The GM assistant's per-campaign options screen (#411, part of spec
 * #251): opened from the assistant panel's Options tab, it holds the
 * approval mode (explicit, the default, or auto-apply), the chat model
 * and the vision model, each picked from the server's allowed list — the
 * vision list showing only the models the server marks as image-capable.
 * A GM sets auto-apply, a chat model and a vision model, reloads and sees
 * them; the next message uses the chosen chat model.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other GM assistant specs): the spec points the stack's
 * functions container at it over `host.docker.internal` with one model
 * marked as taking images, then restores the pristine config. Nothing
 * here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4014);
const TEST_API_KEY = "sk-e2e-gm-assistant-options-key-001";

test.describe("gm assistant options screen", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let campaignId: string;
  const campaignName = `E2E Assistant Options ${Date.now()}`;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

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
    gm = await createPerson(config, "e2e-options-gm");
    player = await createPerson(config, "e2e-options-player");
    people = [gm, player];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);

    // Point the functions container at the fake model server, with the
    // third model marked as taking images (#382) so the vision list has
    // exactly one model to offer.
    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
      GM_ASSISTANT_IMAGE_MODELS: FAKE_THIRD_MODEL,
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
      if (campaignId) {
        await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
      }
      await Promise.all(
        people.map((person) =>
          deletePerson(config, person.userId).catch(() => undefined)
        )
      );
      people = [];
    }
  });

  test("a GM sets auto-apply, a chat model and a vision model, reloads and sees them; the next message uses the chosen chat model", async ({
    browser,
  }) => {
    const gmContext = await browser.newContext();
    const gmPage = await gmContext.newPage();
    try {
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await expect(gmPage.getByRole("tab", { name: "Chat" })).toBeVisible();

      await gmPage
        .getByRole("button", { name: "Assistant", exact: true })
        .click();
      await expect(gmPage.getByText("GM assistant")).toBeVisible();

      // The options screen opens from the panel's Options tab. A new
      // campaign has no saved options: explicit approval, the default.
      await gmPage.getByRole("tab", { name: "Options" }).click();
      await expect(
        gmPage.getByRole("radio", { name: "Explicit approval" })
      ).toBeChecked();
      await expect(
        gmPage.getByRole("radio", { name: "Auto-apply" })
      ).not.toBeChecked();

      // The vision list offers only the image-capable model (plus the
      // empty choice); the chat list offers every allowed model.
      const visionSelect = gmPage.getByRole("combobox", {
        name: "Vision model",
      });
      const visionValues = await visionSelect
        .locator("option")
        .evaluateAll((options) =>
          options.map((option) => (option as HTMLOptionElement).value)
        );
      expect(visionValues).toEqual(["", FAKE_THIRD_MODEL]);
      const chatSelect = gmPage.getByRole("combobox", { name: "Chat model" });
      const chatValues = await chatSelect
        .locator("option")
        .evaluateAll((options) =>
          options.map((option) => (option as HTMLOptionElement).value)
        );
      expect(chatValues).toEqual([
        FAKE_CHAT_MODEL,
        FAKE_OTHER_MODEL,
        FAKE_THIRD_MODEL,
      ]);

      // Set auto-apply, a chat model and a vision model.
      await gmPage.getByRole("radio", { name: "Auto-apply" }).click();
      await chatSelect.selectOption(FAKE_OTHER_MODEL);
      await visionSelect.selectOption(FAKE_THIRD_MODEL);

      // Wait until the save has landed on the GM's own settings row
      // before reloading, so the reload reads what was saved.
      await expect
        .poll(
          async () => {
            const { data, error } = await gm.client
              .from("assistant_settings")
              .select("model,approval_mode,vision_model")
              .eq("campaign_id", campaignId);
            if (error) throw error;
            return (data ?? [])[0] ?? null;
          },
          { timeout: 15000 }
        )
        .toMatchObject({
          model: FAKE_OTHER_MODEL,
          approval_mode: "auto-apply",
          vision_model: FAKE_THIRD_MODEL,
        });

      // Reload: the saved options are read back and shown.
      await gmPage.reload();
      await expect(gmPage.getByRole("tab", { name: "Chat" })).toBeVisible();
      await gmPage
        .getByRole("button", { name: "Assistant", exact: true })
        .click();
      await expect(gmPage.getByText("GM assistant")).toBeVisible();
      await gmPage.getByRole("tab", { name: "Options" }).click();
      await expect(
        gmPage.getByRole("radio", { name: "Auto-apply" })
      ).toBeChecked();
      await expect(
        gmPage.getByRole("combobox", { name: "Chat model" })
      ).toHaveValue(FAKE_OTHER_MODEL);
      await expect(
        gmPage.getByRole("combobox", { name: "Vision model" })
      ).toHaveValue(FAKE_THIRD_MODEL);

      // The next message uses the chosen chat model: the fake upstream
      // records the model each chat request carries. The panel's own Chat
      // tab, not the campaign screen's tab of the same name.
      await gmPage
        .getByTestId("assistant-dock")
        .getByRole("tab", { name: "Chat" })
        .click();
      await gmPage.getByRole("button", { name: "New conversation" }).click();
      await gmPage
        .getByPlaceholder(/Ask the assistant/)
        .fill("What happens next?");
      await gmPage.getByRole("button", { name: "Send to assistant" }).click();
      await expect(gmPage.getByText("Hello traveller")).toBeVisible();

      const received = fake?.receivedChats.at(-1);
      expect(received?.authorization).toBe(`Bearer ${TEST_API_KEY}`);
      expect((received?.body as { model?: string }).model).toBe(FAKE_OTHER_MODEL);
    } finally {
      await gmContext.close().catch(() => undefined);
    }
  });

  test("a player in the same campaign sees no assistant and no options", async ({
    browser,
  }) => {
    const playerContext = await browser.newContext();
    const playerPage = await playerContext.newPage();
    try {
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await expect(playerPage.getByRole("tab", { name: "Chat" })).toBeVisible();

      await expect(
        playerPage.getByRole("button", { name: "Assistant", exact: true })
      ).toHaveCount(0);
      await expect(playerPage.getByText("GM assistant")).toHaveCount(0);
      await expect(playerPage.getByRole("tab", { name: "Options" })).toHaveCount(0);
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });
});
