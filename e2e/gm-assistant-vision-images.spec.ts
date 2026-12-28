import { test, expect } from "./test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  resolveEnvFile,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  FAKE_CHAT_MODEL,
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
 * Images in the conversation reach the GM's vision model (spec #251,
 * ticket #414): the GM picks a vision model in the options screen, drops a
 * picture into the assistant and sends it, and the model the server marks
 * as taking images receives it — with the image as an image part, not just
 * a note about one. A message with no images still goes to the chat model.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the assistant's other browser tests) and reports the image
 * parts each request carried, so the proof is what the stand-in actually
 * received. Nothing here may skip: setup throws without a running stack
 * copy, so a misconfigured run fails instead of passing silently.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4015);
const TEST_API_KEY = "sk-e2e-assistant-vision-001";

// A 1x1 PNG: small enough to inline, real enough to upload.
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

test.describe("gm assistant images reach the vision model", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let campaignId: string;
  const campaignName = `E2E Assistant Vision ${Date.now()}`;
  let gm: E2EPerson;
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
    gm = await createPerson(config, "e2e-assistant-vision-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    // One allowed model marked as taking images (#382), so the options
    // screen's vision list has exactly one model to offer.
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

  test("a dropped image reaches the model the GM picked for images", async ({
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

      // Pick the image-capable model in the options screen.
      await gmPage.getByRole("tab", { name: "Options" }).click();
      const panel = gmPage.getByRole("complementary", {
        name: "GM assistant",
        exact: true,
      });
      await gmPage
        .getByRole("combobox", { name: "Vision model" })
        .selectOption(FAKE_THIRD_MODEL);
      await expect
        .poll(
          async () => {
            const { data, error } = await gm.client
              .from("assistant_settings")
              .select("vision_model")
              .eq("campaign_id", campaignId);
            if (error) throw error;
            return (data ?? [])[0]?.vision_model ?? null;
          },
          { timeout: 15000 }
        )
        .toBe(FAKE_THIRD_MODEL);

      // A fresh conversation in the panel's own Chat tab, where the drop
      // lands.
      await gmPage
        .getByTestId("assistant-dock")
        .getByRole("tab", { name: "Chat" })
        .click();
      await gmPage.getByRole("button", { name: "New conversation" }).click();
      const composer = gmPage.getByPlaceholder(/Ask the assistant/);
      await expect(composer).toBeVisible();

      const dataTransfer = await gmPage.evaluateHandle((base64) => {
        const bytes = Uint8Array.from(atob(base64), (char) =>
          char.charCodeAt(0)
        );
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], "map.png", { type: "image/png" }));
        return transfer;
      }, tinyPng.toString("base64"));
      await composer.dispatchEvent("drop", { dataTransfer });
      await expect(panel.getByRole("img", { name: "map.png" })).toBeVisible();

      await composer.fill("What is on this map?");
      await gmPage.getByRole("button", { name: "Send to assistant" }).click();

      // The stand-in answers a request carrying an image by saying so, and
      // reports what it received: the vision model, with one image part.
      await expect(
        gmPage.getByText("I can see the image you sent.")
      ).toBeVisible();
      const received = fake?.receivedChats.at(-1);
      expect(received?.authorization).toBe(`Bearer ${TEST_API_KEY}`);
      expect((received?.body as { model?: string }).model).toBe(
        FAKE_THIRD_MODEL
      );
      expect(received?.imageParts).toBe(1);
    } finally {
      await gmContext.close().catch(() => undefined);
    }
  });

  test("a message with no images still goes to the chat model", async ({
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

      await gmPage.getByRole("button", { name: "New conversation" }).click();
      await gmPage
        .getByPlaceholder(/Ask the assistant/)
        .fill("What happens next?");
      await gmPage.getByRole("button", { name: "Send to assistant" }).click();
      await expect(gmPage.getByText("Hello traveller")).toBeVisible();

      const received = fake?.receivedChats.at(-1);
      expect((received?.body as { model?: string }).model).toBe(
        FAKE_CHAT_MODEL
      );
      expect(received?.imageParts).toBe(0);
    } finally {
      await gmContext.close().catch(() => undefined);
    }
  });
});
