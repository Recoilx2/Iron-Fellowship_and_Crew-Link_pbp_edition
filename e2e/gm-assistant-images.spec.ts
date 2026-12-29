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
 * Images in the GM assistant conversation (spec #251, ticket #413): the GM
 * drops a picture into the assistant, sees its thumbnail on the message
 * that will carry it, sends it with no text at all, and after a reload the
 * message still shows it. A file that is no image is refused where the GM
 * drops it, without reaching a message.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the assistant's other browser tests), so the run never
 * touches a real provider. The image's own access rules are the live
 * database tests' business; the browser proves what the GM sees.
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4013);
const TEST_API_KEY = "sk-e2e-assistant-images-001";

// A 1x1 PNG: small enough to inline, real enough to upload.
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

test.describe("gm assistant images", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let campaignId: string;
  const campaignName = `E2E Assistant Images ${Date.now()}`;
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
    gm = await createPerson(config, "e2e-assistant-images-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    // Point the functions container at the fake model server on the host,
    // with one allowed model marked as taking images (#382): since #414 an
    // image message only goes out when the GM has picked a vision model, so
    // this spec picks that one in the options screen below.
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

  test("a GM drops an image, sends it with no text, and sees it after a reload", async ({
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
      const panel = gmPage.getByRole("complementary", {
        name: "GM assistant",
        exact: true,
      });

      // Pick the image-capable model in the options screen (#414): an image
      // message is only sent once the GM has a vision model chosen.
      await gmPage.getByRole("tab", { name: "Options" }).click();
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
      await gmPage
        .getByTestId("assistant-dock")
        .getByRole("tab", { name: "Chat" })
        .click();

      // A fresh conversation, where the drop lands.
      await gmPage.getByRole("button", { name: "New conversation" }).click();
      const composer = panel.getByPlaceholder(/Ask the assistant/);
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

      // The thumbnail shows on the message that will carry it.
      await expect(panel.getByRole("img", { name: "map.png" })).toBeVisible();

      // Images need no words: Send alone sends the picture. The stand-in
      // answers a request carrying an image by saying it can see it (#414).
      await gmPage
        .getByRole("button", { name: "Send to assistant" })
        .click();
      await expect(
        gmPage.getByText("I can see the image you sent.")
      ).toBeVisible();

      // The saved message carries the image, with no text beside it.
      await expect
        .poll(
          async () => {
            const { data, error } = await gm.client
              .from("assistant_messages")
              .select("role,content,image_paths")
              .eq("role", "user");
            if (error) throw new Error(error.message);
            const rows = (data ?? []) as Array<{
              content: string;
              image_paths: string[];
            }>;
            return rows.filter(
              (row) => row.image_paths.length === 1 && row.content === ""
            ).length;
          },
          { timeout: 20000 }
        )
        .toBe(1);

      // After a reload the message still shows its image.
      await gmPage.reload();
      await expect(gmPage.getByRole("tab", { name: "Chat" })).toBeVisible();
      await gmPage
        .getByRole("button", { name: "Assistant", exact: true })
        .click();
      await expect(
        gmPage.getByRole("img", { name: "Attached image 1" })
      ).toBeVisible();
    } finally {
      await gmContext.close().catch(() => undefined);
    }
  });

  test("a file that is no image is refused where the GM drops it", async ({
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
      const panel = gmPage.getByRole("complementary", {
        name: "GM assistant",
        exact: true,
      });
      await gmPage.getByRole("button", { name: "New conversation" }).click();

      const dataTransfer = await gmPage.evaluateHandle(() => {
        const transfer = new DataTransfer();
        transfer.items.add(
          new File(["not an image"], "handout.pdf", {
            type: "application/pdf",
          })
        );
        return transfer;
      });
      await panel
        .getByPlaceholder(/Ask the assistant/)
        .dispatchEvent("drop", { dataTransfer });

      // The refusal names the types, and nothing attaches.
      await expect(
        gmPage.getByText("Images must be PNG, JPEG, GIF or WebP.")
      ).toBeVisible();
      await expect(panel.getByRole("img", { name: "handout.pdf" })).toHaveCount(
        0
      );
    } finally {
      await gmContext.close().catch(() => undefined);
    }
  });
});
