import { test, expect, type AllowedConsoleError } from "./test";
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
 * Images reach the builder's model when it can see them (spec #250,
 * ticket #382): the creator ticks an uploaded PNG on the builder for
 * a playset, picks the model the server marks as taking images, and
 * the next message reaches the stand-in model with the image itself —
 * the stand-in answers saying it can see the image, and the request
 * it recorded carries the image as image input. Picking a text-only
 * model instead refuses the send with the pick-a-model-that-can-see-
 * images message, and nothing reaches the stand-in.
 *
 * The fake model server stands in as in the builder-for-a-playset spec: the
 * spec points the stack's functions container at it over
 * `host.docker.internal` through the shared `GM_ASSISTANT_*` settings
 * (with `live-other-model` marked image-capable, as the operator
 * config marks it), then restores the pristine config, so the run
 * never touches a real provider. Nothing here may skip: setup throws
 * without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4022);
const TEST_API_KEY = "sk-e2e-playset-builder-images-key-001";
const stamp = Date.now();
const playsetName = `E2E Playset Builder Images ${stamp}`;
const IMAGE_NAME = "harbour-map.png";

// A real 1x1 PNG: small enough to inline, real enough to upload.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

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

/**
 * The refusal this spec asserts is a 400 from the builder function
 * (IMAGE_MODEL_REQUIRED, #382); Chromium logs every non-2xx load as a
 * console error, so the guard (#532) sees it. Declared here, for this
 * spec only (#714).
 */
const EXPECTED_CONSOLE_ERRORS: AllowedConsoleError[] = [
  {
    pattern: /^Failed to load resource: the server responded with a status of 400 \(/,
    reason:
      "a ticked image with a text-only model is refused 400 IMAGE_MODEL_REQUIRED by the builder function, which is what this spec asserts; the browser logs the refused request",
  },
];

test.describe("images reach the builder's model when it can see them", () => {
  test.use({ allowedConsoleErrors: { errors: EXPECTED_CONSOLE_ERRORS } });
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
    creator = await createPerson(config, "e2e-playset-builder-images");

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

    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
      // The operator config marks the stand-in's second model as the
      // one that takes images (#382).
      GM_ASSISTANT_IMAGE_MODELS: "live-other-model",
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
          .storage.from("builder-documents")
          .remove([
            `${creator.userId}/playset-${playsetId}/${IMAGE_NAME}`,
          ])
          .catch(() => {});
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

  /** The creator's saved builder model pick, read from its table. */
  async function savedModel(): Promise<string | null> {
    const { data, error } = await creator.client
      .from("builder_settings")
      .select("model")
      .eq("user_id", creator.userId)
      .maybeSingle();
    if (error) {
      throw new Error(
        `e2e: could not read the builder settings: ${error.message}`
      );
    }
    return (data as { model: string } | null)?.model ?? null;
  }

  test("a ticked image reaches an image-capable model, and a text-only model is refused", async ({
    page,
  }) => {
    await signInAs(page, config, creator, `/playsets/${playsetId}/builder`);
    await expect(page).toHaveURL(
      new RegExp(`/(playsets|adventures)/${playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();

    // The creator uploads the invented PNG map image and ticks it.
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: IMAGE_NAME,
      mimeType: "image/png",
      buffer: TINY_PNG,
    });
    await expect(page.getByText(IMAGE_NAME)).toBeVisible();
    await page
      .getByRole("checkbox", { name: `Use in this conversation: ${IMAGE_NAME}` })
      .check();

    // The picker marks the image-capable model and starts on the
    // stand-in's first listed (text-only) model.
    await expect(page.getByRole("combobox", { name: "Model" })).toHaveValue(
      "live-chat-model"
    );
    await expect(page.locator('option[value="live-other-model"]')).toHaveText(
      "live-other-model (images)"
    );

    // Picking the image-capable model saves it, waited for in the
    // table so the send cannot outrun the save.
    await page
      .getByRole("combobox", { name: "Model" })
      .selectOption("live-other-model");
    await expect(page.getByRole("combobox", { name: "Model" })).toHaveValue(
      "live-other-model"
    );
    await expect.poll(savedModel).toBe("live-other-model");

    // The next message carries the ticked image to the stand-in: its
    // reply says it can see the image, and the request it recorded is
    // on the image-capable model with the image as image input.
    await page.getByPlaceholder(/Ask the builder/).fill("What does my map show?");
    await page.getByRole("button", { name: "Send to builder" }).click();
    await expect(page.getByText("I can see the image you sent.")).toBeVisible();
    const imageChat = fake?.receivedChats.find(
      (chat) => chat.body.model === "live-other-model"
    );
    expect(imageChat).toBeTruthy();
    expect(JSON.stringify(imageChat?.body)).toContain(
      '"type":"image_url"'
    );
    expect(JSON.stringify(imageChat?.body)).toContain(
      `data:image/png;base64,${TINY_PNG.toString("base64")}`
    );

    // With a text-only model picked instead, the still-ticked image
    // refuses the send: the creator is asked to pick a model that can
    // see images, and nothing more reaches the stand-in.
    const chatsBefore = fake?.receivedChats.length;
    await page
      .getByRole("combobox", { name: "Model" })
      .selectOption("live-chat-model");
    await expect(page.getByRole("combobox", { name: "Model" })).toHaveValue(
      "live-chat-model"
    );
    await expect.poll(savedModel).toBe("live-chat-model");

    await page.getByPlaceholder(/Ask the builder/).fill("And this one?");
    await page.getByRole("button", { name: "Send to builder" }).click();
    await expect(
      page.getByText("Pick a model that can see images.")
    ).toBeVisible();
    expect(fake?.receivedChats.length).toBe(chatsBefore);
  });
});
