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
 * A map image becomes a proposed location (#383, spec #250): the
 * creator uploads a Markdown document and a map image to the
 * builder for a playset, the stand-in model proposes an NPC and a
 * location naming the uploaded image (#378), and the creator
 * applies both cards. The location card previews the image under
 * a hex grid before Apply; applying copies the image into
 * `playset-images` as the new location's map background, so the
 * playset's Locations section previews the location's hex map on
 * that background. As in the other builder specs, the stand-in
 * model server is reached by the functions container over
 * `host.docker.internal` and the pristine config is restored
 * afterwards. Nothing here may skip: setup throws without a
 * running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4025);
const TEST_API_KEY = "sk-e2e-playset-builder-map-image-key-001";
const stamp = Date.now();
const playsetName = `E2E Playset Builder Map Image ${stamp}`;
const npcName = "Miri Tidewalker";
const locationName = `E2E Mapped Harbour ${stamp}`;
const DOCUMENT_NAME = "invented-adventure.md";
const IMAGE_NAME = "harbour-map.png";
const ADVENTURE_TEXT =
  "# Invented adventure\n\nWhen the lantern is lit, roll twice.\n";

// A real 1x1 PNG, valid down to its checksums so the browser decodes it:
// applying the map card runs it through the browser's image shrinking,
// which logs an error for a source it cannot decode, and the e2e fixture
// fails any test that logs one (#532).
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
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

test.describe("a map image becomes a proposed location", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let creator: E2EPerson;
  let playsetId = "";
  let appliedLocationId = "";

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
    creator = await createPerson(config, "e2e-playset-builder-map-image");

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
        const admin = adminClient(config);
        await admin.storage
          .from("builder-documents")
          .remove([
            `${creator.userId}/playset-${playsetId}/${DOCUMENT_NAME}`,
            `${creator.userId}/playset-${playsetId}/${IMAGE_NAME}`,
          ])
          .catch(() => {});
        if (appliedLocationId) {
          await admin.storage
            .from("playset-images")
            .remove([`${playsetId}/${appliedLocationId}/${IMAGE_NAME}`])
            .catch(() => {});
        }
        await admin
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

  /** The applied location row naming the map image, or null. */
  async function appliedLocation(): Promise<{
    id: string;
    map_background_image_filename: string | null;
    map: unknown;
  } | null> {
    const { data, error } = await creator.client
      .from("playset_locations")
      .select("id,map_background_image_filename,map")
      .eq("playset_id", playsetId)
      .eq("name", locationName)
      .maybeSingle();
    if (error) {
      throw new Error(
        `e2e: could not read the playset locations: ${error.message}`
      );
    }
    return data;
  }

  test("the creator uploads a document and a map image, applies a scripted NPC and a scripted location naming the image, and sees both in the playset with the map background", async ({
    page,
  }) => {
    await openBuilder(page);

    // The creator uploads the invented Markdown document and the
    // invented PNG map image to the playset's builder folder.
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: DOCUMENT_NAME,
      mimeType: "text/markdown",
      buffer: Buffer.from(ADVENTURE_TEXT),
    });
    await expect(page.getByText(DOCUMENT_NAME)).toBeVisible();
    await page.locator('input[aria-label="Upload document file"]').setInputFiles({
      name: IMAGE_NAME,
      mimeType: "image/png",
      buffer: TINY_PNG,
    });
    await expect(page.getByText(IMAGE_NAME)).toBeVisible();

    // The stand-in proposes an NPC and a location naming the
    // uploaded image as its map background: one reply, two cards.
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here are the harbour proposals."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_playset_item",
        arguments: {
          kind: "npc",
          name: npcName,
          voice: "Low and quick",
          gmDetails: { goal: "Get the ferry running" },
        },
      },
      {
        index: 1,
        name: "propose_playset_item",
        arguments: {
          kind: "location",
          name: locationName,
          mapBackgroundImageFilename: IMAGE_NAME,
          gmDetails: { descriptor: "A harbour under the lantern" },
          notes: { public: "Mind the tide." },
        },
      },
    ];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose an NPC and a mapped location");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const locationCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: locationName });
    await expect(locationCard).toBeVisible();

    // The card previews the named image under a hex grid.
    const cardPreview = locationCard.getByRole("img", {
      name: `Map preview for ${locationName}`,
    });
    await expect(cardPreview).toBeVisible();
    await expect(
      cardPreview.locator("image[href^='blob:']:not([clip-path])")
    ).toBeVisible();
    expect(await cardPreview.locator("polygon").count()).toBeGreaterThan(0);

    const npcCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: npcName });
    await expect(npcCard).toBeVisible();

    // The model was told the uploaded image's file name.
    const sent = JSON.stringify(fake.receivedChats.at(-1)?.body ?? {});
    expect(sent).toContain(IMAGE_NAME);

    // Applying the location card copies the image and writes the
    // location with it as the map background.
    await locationCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(locationCard).toContainText("Applied");
    await expect.poll(appliedLocation, { timeout: 30_000 }).not.toBeNull();
    const location = await appliedLocation();
    if (!location) {
      throw new Error("e2e: the applied location row is missing");
    }
    appliedLocationId = location.id;
    expect(location.map_background_image_filename).toBe(IMAGE_NAME);
    expect(location.map).not.toBeNull();

    // The copied bytes in playset-images are the uploaded image's.
    const copied = await creator.client.storage
      .from("playset-images")
      .download(`${playsetId}/${location.id}/${IMAGE_NAME}`);
    if (copied.error || !copied.data) {
      throw new Error(
        `e2e: copied map image unreadable: ${copied.error?.message}`
      );
    }
    expect(new Uint8Array(await copied.data.arrayBuffer())).toEqual(
      new Uint8Array(TINY_PNG)
    );

    // Applying the NPC card writes the NPC into the playset.
    await npcCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(npcCard).toContainText("Applied");

    // The playset page shows both, the location with its hex map
    // preview on the copied background.
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(page.getByText(npcName)).toBeVisible();
    await expect(page.getByText(locationName)).toBeVisible();
    const preview = page.getByRole("img", {
      name: `Map preview for ${locationName}`,
    });
    await expect(preview).toBeVisible();
    await expect(
      preview.locator("image[href^='blob:']:not([clip-path])")
    ).toBeVisible();
    expect(await preview.locator("polygon").count()).toBeGreaterThan(0);
  });
});
