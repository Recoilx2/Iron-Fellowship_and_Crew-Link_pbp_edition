import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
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
  createCharacterOnRuleset,
  createRulesetCampaign,
  openRulesetCopy,
  type RulesetAssetsWorld,
} from "./rulesetAssetsHelper";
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
import { asRecord as asRec } from "../src/pages/Rulesets/RulesetBuilderPage/asRecord";

/**
 * A builder proposal that removes a held asset (spec #707, ticket
 * #741): the stand-in model proposes removing Hawk, which Mara's
 * character holds; the card names Mara and says Hawk will be retired
 * before Apply, and applying through the ruleset change module
 * retires it -- Mara's card still shows Hawk afterwards.
 *
 * The fake OpenAI-compatible server stands in for the model (the
 * pattern of the builder conversation spec): the spec points the
 * stack's functions container at it over `host.docker.internal`
 * through the shared `GM_ASSISTANT_*` settings, then restores the
 * pristine config. Nothing here may skip: setup throws without a
 * running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4041);
const TEST_API_KEY = "sk-e2e-builder-remove-key-001";
const PHONE = { width: 390, height: 844 };
const HAWK_ID = "asset:classic/companion/hawk";
const HAWK_NAME = "Hawk";

test.describe("a builder proposal removing a held asset", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let world: RulesetAssetsWorld;
  const rulesetIds: string[] = [];
  const campaignIds: string[] = [];
  const characterIds: string[] = [];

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
    gm = await createPerson(config, "e2e-builder-remove-gm");
    world = { config, gm, rulesetIds, campaignIds, characterIds };

    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
    });
    // Marked configured before the readiness wait: from here on the
    // container points at the fake, so afterAll must put it back
    // even when that wait throws.
    configured = true;
    await waitForFunctionsReady(functionsBase);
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
      for (const id of characterIds) {
        await gm.client
          .from("character_assets")
          .delete()
          .eq("character_id", id)
          .then(
            () => undefined,
            () => undefined
          );
        await gm.client
          .from("characters")
          .delete()
          .eq("id", id)
          .then(
            () => undefined,
            () => undefined
          );
      }
      for (const id of campaignIds) {
        await deleteCampaignAsAdmin(config, id).catch(() => {});
      }
      for (const id of rulesetIds) {
        await adminClient(config)
          .from("rulesets")
          .delete()
          .eq("id", id)
          .then(
            () => undefined,
            () => undefined
          );
      }
      if (gm) {
        await deletePerson(config, gm.userId).catch(() => {});
      }
    }
  });

  type Rec = Record<string, unknown>;

  /** The category holding the asset with `assetId`, searched nested. */
  function findAssetParentId(section: unknown, assetId: string): string {
    const walk = (value: unknown): string | null => {
      const record = asRec(value);
      if (!record) return null;
      const contents = asRec(record.contents);
      const parentId = record._id;
      if (contents && typeof parentId === "string") {
        for (const entry of Object.values(contents)) {
          if (asRec(entry)?._id === assetId) {
            return parentId;
          }
        }
      }
      for (const child of Object.values(record)) {
        const hit = walk(child);
        if (hit) return hit;
      }
      return null;
    };
    const hit = walk(section);
    if (!hit) {
      throw new Error(`e2e: no parent for asset ${assetId} in the copy`);
    }
    return hit;
  }

  /** The copy's row, read back from the database. */
  async function readCopyRow(rulesetId: string): Promise<{
    content: unknown;
    settings: unknown;
  }> {
    const { data, error } = await gm.client
      .from("rulesets")
      .select("content,settings")
      .eq("id", rulesetId)
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not read the copy row: ${error?.message}`);
    }
    return data as { content: unknown; settings: unknown };
  }

  /** The retired asset ids in the copy's stored settings. */
  function storedRetiredIds(settings: unknown): string[] {
    const retired =
      settings && typeof settings === "object"
        ? (settings as Rec).retiredAssets
        : undefined;
    return Array.isArray(retired)
      ? retired.filter((id): id is string => typeof id === "string")
      : [];
  }

  async function openBuilder(page: Page, rulesetId: string) {
    await page.goto(`/rulesets/${rulesetId}/builder`);
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

  test("the card names the holder and says retired first, Apply retires, and the holder keeps Hawk", async ({
    page,
  }) => {
    const stamp = Date.now();
    const rulesetId = await openRulesetCopy(page, world, "Ironsworn");
    const holderName = `Mara ${stamp}`;
    const campaignId = await createRulesetCampaign(
      world,
      `Hawkwatch sessions ${stamp}`,
      rulesetId
    );
    const characterId = await createCharacterOnRuleset(
      world,
      holderName,
      rulesetId,
      campaignId,
      HAWK_ID
    );

    const { content } = await readCopyRow(rulesetId);
    const parentId = findAssetParentId(asRec(content)?.assets, HAWK_ID);
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here is a proposal to remove Hawk."];
    fake.toolCalls = [
      {
        index: 0,
        arguments: {
          kind: "asset",
          operation: "remove",
          targetId: HAWK_ID,
          parentId,
        },
      },
    ];

    await openBuilder(page, rulesetId);
    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose removing Hawk");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const card = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: HAWK_NAME });
    await expect(card).toBeVisible();
    await expect(card).toContainText(`${holderName} holds ${HAWK_NAME}.`);
    await expect(card).toContainText(
      `${holderName} keeps ${HAWK_NAME}; no one else can pick it.`
    );
    await expect(card).toContainText(`Applying this retires ${HAWK_NAME}.`);

    // At phone width the usage paragraph wraps inside the card and
    // its buttons stay at least 44 px.
    await page.setViewportSize(PHONE);
    const applyButton = card.getByRole("button", { name: "Apply proposal" });
    await expect(applyButton).toBeVisible();
    await expect
      .poll(async () => {
        const box = await applyButton.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll, so a resize re-render cannot race it
        return box?.height ?? 0;
      })
      .toBeGreaterThanOrEqual(44);
    await expect
      .poll(async () => {
        const box = await applyButton.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll, so a resize re-render cannot race it
        return box?.width ?? 0;
      })
      .toBeGreaterThanOrEqual(44);
    const dismissButton = card.getByRole("button", {
      name: "Dismiss proposal",
    });
    await expect
      .poll(async () => {
        const box = await dismissButton.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll, so a resize re-render cannot race it
        return box?.height ?? 0;
      })
      .toBeGreaterThanOrEqual(44);
    await expect
      .poll(async () => {
        const box = await dismissButton.boundingBox(); // eslint-disable-line no-restricted-syntax -- polling read inside expect.poll, so a resize re-render cannot race it
        return box?.width ?? 0;
      })
      .toBeGreaterThanOrEqual(44);

    await applyButton.click();
    await expect(card).toContainText("Applied");
    await expect
      .poll(async () =>
        storedRetiredIds((await readCopyRow(rulesetId)).settings)
      )
      .toContain(HAWK_ID);
    // Retired, not deleted: Hawk's definition stays in the content.
    expect(JSON.stringify((await readCopyRow(rulesetId)).content)).toContain(
      HAWK_ID
    );

    // Mara's sheet still shows Hawk.
    await signInAs(page, config, gm, `/characters/${characterId}`);
    await expect(
      page.getByRole("heading", { name: holderName })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: HAWK_NAME, exact: true })
    ).toBeVisible();
  });
});
