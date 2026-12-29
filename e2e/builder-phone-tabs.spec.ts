import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  resolveEnvFile,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { copyRulesetKeepingNameAndGetId } from "./rulesetCopyHelper";
import { layoutCheck } from "./layoutCheck";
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
 * The builder on a phone (#776, spec #707): below the sm
 * breakpoint each builder opens on the conversation with its
 * message box and Send in view and a tab row above it --
 * Conversation, Documents, Earlier conversations, Contents --
 * with one panel at a time and panel state (typed text) kept
 * across a tab switch. Earlier conversations lists the target's
 * conversations from the builder's conversation area; pressing
 * one opens it in the Conversation tab. At desktop size there
 * are no tabs and the panels sit beside the conversation.
 *
 * The stand-in model server stands in as in the other builder
 * specs, so the composer is enabled and text can be typed:
 * nothing here may skip, and setup throws without a running
 * stack copy. The copy's name is fixed by the copy flow, so
 * stale copies are cleared first, as in the other builder specs.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4033);
const TEST_API_KEY = "sk-e2e-builder-phone-tabs-key-001";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const adventureName = `E2E Phone Adventure ${stamp}`;

test.describe("the builder phone tabs", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let creator: E2EPerson;
  let playsetId = "";
  let copyId = "";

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
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    creator = await createPerson(config, "e2e-builder-phone-tabs");

    const playset = await creator.client
      .from("playsets")
      .insert({ name: adventureName, creator: creator.userId })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    playsetId = playset.data.id;

    for (const name of ["Harbour master Ilse", "Old Tam"]) {
      const npc = await creator.client.from("playset_npcs").insert({
        playset_id: playsetId,
        name,
        shared_with_players: false,
        image_filenames: [],
      });
      if (npc.error) {
        throw new Error(`e2e: could not insert the NPC: ${npc.error.message}`);
      }
    }

    // Two conversations on the adventure: the newer opens on
    // load; last week's is reached through Earlier conversations.
    for (const seed of [
      {
        title: "Ferry times",
        updatedAt: "2026-12-15T12:01:00.000Z",
        content: "When does the ferry leave?",
      },
      {
        title: "Harbour plans",
        updatedAt: "2026-12-08T12:01:00.000Z",
        content: "Last week we planned the harbour.",
      },
    ]) {
      const conversation = await creator.client
        .from("builder_conversations")
        .insert({
          owner_id: creator.userId,
          playset_id: playsetId,
          ruleset_id: null,
          title: seed.title,
          updated_at: seed.updatedAt,
        })
        .select("id")
        .single();
      if (conversation.error || !conversation.data) {
        throw new Error(
          `e2e: could not insert the conversation: ${conversation.error?.message}`
        );
      }
      const message = await creator.client.from("builder_messages").insert({
        conversation_id: conversation.data.id,
        role: "user",
        content: seed.content,
        stopped_partway: false,
        proposal: null,
        proposal_state: null,
        edited_proposal: null,
      });
      if (message.error) {
        throw new Error(
          `e2e: could not insert the message: ${message.error.message}`
        );
      }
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
      await adminClient(config)
        .from("rulesets")
        .delete()
        .eq("name", "Copy of Starforged")
        .then(() => undefined, () => undefined);
      if (creator) {
        await deletePerson(config, creator.userId).catch(() => undefined);
      }
    }
  });

  test.afterEach(async () => {
    if (!copyId) {
      return;
    }
    const id = copyId;
    copyId = "";
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("id", id)
      .then(
        () => undefined,
        () => undefined
      );
  });

  /** The four phone tabs, in order. */
  async function expectPhoneTabs(page: Page) {
    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(4);
    await expect(tabs.nth(0)).toHaveText("Conversation");
    await expect(tabs.nth(1)).toHaveText("Documents");
    await expect(tabs.nth(2)).toHaveText("Earlier conversations");
    await expect(tabs.nth(3)).toHaveText("Contents");
    for (let index = 0; index < 4; index += 1) {
      // Poll the tab's box until the row has laid out: each tab is
      // at least 44 px tall and inside the phone width (#776).
      await expect
        .poll(async () =>
          tabs.nth(index).evaluate((el, phoneWidth) => {
            const box = el.getBoundingClientRect();
            return (
              box.height >= 44 &&
              box.left >= 0 &&
              box.right <= phoneWidth + 1 &&
              // The label is not clipped by the tab's hidden
              // overflow (#776 review).
              el.scrollWidth <= el.clientWidth + 1
            );
          }, PHONE.width)
        )
        .toBe(true);
    }
  }

  /** Whether an element sits fully inside the viewport, unscrolled. */
  async function expectInViewport(page: Page, name: string) {
    const rect = await page
      .getByRole("button", { name })
      .evaluate((el) => {
        const box = el.getBoundingClientRect();
        return {
          top: box.top,
          bottom: box.bottom,
          left: box.left,
          right: box.right,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      });
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeLessThanOrEqual(rect.innerHeight);
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(rect.innerWidth);
  }

  test("the adventure builder on a phone opens on the conversation, tabs across its panels, and keeps typed text", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, creator, `/adventures/${playsetId}/builder`);
    await expect(page).toHaveURL(
      new RegExp(`/adventures/${playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();

    const messageBox = page.getByPlaceholder(/Ask the builder/);
    await expect(messageBox).toBeVisible();
    await expectPhoneTabs(page);
    await expect(
      page.getByRole("tab", { name: "Conversation", exact: true })
    ).toHaveAttribute("aria-selected", "true");
    await expectInViewport(page, "Send to builder");
    await layoutCheck(page, messageBox);

    // Typed text survives visiting Contents and coming back.
    await messageBox.fill("Draft harbour question");
    await expect(
      page.getByRole("button", { name: "Send to builder" })
    ).toBeEnabled();
    await page.getByRole("tab", { name: "Contents", exact: true }).click();
    const contents = page.getByRole("region", {
      name: "Adventure contents",
    });
    await expect(contents).toBeVisible();
    await expect(
      contents.getByRole("button", { name: "People (2)" })
    ).toBeVisible();
    await page.getByRole("tab", { name: "Documents", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await page.getByRole("tab", { name: "Conversation", exact: true }).click();
    await expect(messageBox).toHaveValue("Draft harbour question");

    // Earlier conversations lists last week's; pressing it opens
    // it in the Conversation tab.
    await page.getByRole("tab", { name: "Earlier conversations", exact: true }).click();
    const earlier = page.locator('[aria-label="Earlier conversations"]');
    await expect(earlier.getByText("Harbour plans")).toBeVisible();
    await earlier.getByText("Harbour plans").click();
    await expect(
      page.getByRole("tab", { name: "Conversation", exact: true })
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByText("Last week we planned the harbour.")
    ).toBeVisible();

    // On desktop there are no tabs and the panels sit beside the
    // conversation.
    await page.setViewportSize(DESKTOP);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(contents).toBeVisible();
    await layoutCheck(page, messageBox, { touchSize: false });
  });

  test("the ruleset builder on a phone opens on the conversation and its Contents tab shows the summary", async ({
    page,
  }) => {
    // The copy takes the desktop width: at phone width the Copy
    // button collapses into the row's menu on the Rulesets page.
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    copyId = await copyRulesetKeepingNameAndGetId(page, creator, "Starforged");

    await page.setViewportSize(PHONE);
    await signInAs(page, config, creator, `/rulesets/${copyId}/builder`);
    await expect(page).toHaveURL(new RegExp(`/rulesets/${copyId}/builder$`));
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();

    const messageBox = page.getByPlaceholder(/Ask the builder/);
    await expect(messageBox).toBeVisible();
    await expectPhoneTabs(page);
    await expectInViewport(page, "Send to builder");
    await layoutCheck(page, messageBox);

    await page.getByRole("tab", { name: "Contents", exact: true }).click();
    const summary = page.getByRole("region", { name: "Ruleset view" });
    await expect(summary).toBeVisible();
    await expect(
      summary.getByRole("button", { name: /^Moves \(\d+\)$/ })
    ).toBeVisible();

    await page.getByRole("tab", { name: "Earlier conversations", exact: true }).click();
    await expect(
      page
        .locator('[aria-label="Earlier conversations"]')
        .getByText("No earlier conversations yet")
    ).toBeVisible();

    await page.setViewportSize(DESKTOP);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(summary).toBeVisible();
    await layoutCheck(page, messageBox, { touchSize: false });
  });
});
