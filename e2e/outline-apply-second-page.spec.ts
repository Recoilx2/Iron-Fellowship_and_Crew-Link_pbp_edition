import { test, expect } from "@playwright/test";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import * as Y from "yjs";
import { TiptapTransformer } from "@hocuspocus/transformer";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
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
 * Outline Apply shown in a second page (spec #424, ticket #431): the
 * campaign outline's Apply writes through the Note document module, so
 * applying in one page while the same outline is open in a second page
 * shows the change in both, and it is still there after a reload. The
 * fake assistant upstream stands in for the model, as in the outline
 * revision spec; nothing here may skip.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4013);
const TEST_API_KEY = "sk-e2e-outline-apply-second-page-key-001";
const ORIGINAL = `E2E two-page original ${Date.now()} the bell rings twice`;
const PROPOSED = "E2E two-page revised plan: the bell cracks in act one.";

function resolveEnvFile(value: string): string {
  if (isAbsolute(value)) {
    return value;
  }
  return resolve(dirname(__dirname), "supabase", basename(value));
}

function inlineText(node: unknown): string {
  if (Array.isArray(node)) {
    return node.map(inlineText).join("");
  }
  if (node && typeof node === "object") {
    const record = node as { text?: unknown; content?: unknown };
    if (typeof record.text === "string") {
      return record.text;
    }
    if (Array.isArray(record.content)) {
      return inlineText(record.content);
    }
  }
  return "";
}

function outlineBytesToText(content: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(Buffer.from(content, "base64")));
  const json = TiptapTransformer.fromYdoc(doc, "default") as {
    content?: unknown;
  };
  const blocks = Array.isArray(json.content) ? json.content : [];
  const tipTap = blocks.map(inlineText).join("\n");
  if (tipTap.trim().length > 0) {
    return tipTap;
  }
  return doc.getText("body").toString();
}

test.describe("outline apply with a second page open", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let campaignId: string;
  const campaignName = `E2E Two-Page ${Date.now()}`;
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
    gm = await createPerson(config, "e2e-two-page-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    fake.chunks = [
      "<<<OUTLINE-BEGIN>>>\n",
      `${PROPOSED}\n`,
      "<<<OUTLINE-END>>>",
    ];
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

  async function outlineId(): Promise<string> {
    const { data, error } = await gm.client
      .from("campaign_notes")
      .select("id")
      .eq("campaign_id", campaignId)
      .eq("kind", "outline");
    expect(error).toBeNull();
    const id = (data?.[0] as { id?: unknown } | undefined)?.id;
    expect(typeof id).toBe("string");
    return id as string;
  }

  async function outlineContents(): Promise<string | null> {
    const id = await outlineId();
    const { data, error } = await gm.client
      .from("campaign_note_contents")
      .select("content")
      .eq("note_id", id);
    expect(error).toBeNull();
    const content = (data?.[0] as { content?: unknown } | undefined)?.content;
    if (typeof content !== "string") {
      return null;
    }
    return outlineBytesToText(content)
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .join("\n");
  }

  async function openOutlineTab(page: Parameters<typeof signInAs>[0]) {
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Assistant", exact: true })
      .click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    await page.getByRole("tab", { name: "Outline" }).click();
    await expect(
      page.getByText("GM-only. Never shared with players.")
    ).toBeVisible();
  }

  test("apply in one page shows in a second open page and survives reload", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const firstContext = await browser.newContext();
    const secondContext = await browser.newContext();
    try {
      const firstPage = await firstContext.newPage();
      await signInAs(firstPage, config, gm, campaignUrl(campaignId));
      await expect(firstPage.getByRole("tab", { name: "Chat" })).toBeVisible();
      await openOutlineTab(firstPage);

      const firstEditor = firstPage.getByRole("textbox", {
        name: "Note text",
      });
      await expect(firstEditor).toBeVisible();
      await firstEditor.click();
      await firstPage.keyboard.type(ORIGINAL);
      await expect(firstEditor).toContainText(ORIGINAL);
      await expect
        .poll(() => outlineContents(), { timeout: 30000 })
        .toBe(ORIGINAL);

      // The same outline, open in a second page, shows the seeded text.
      const secondPage = await secondContext.newPage();
      await signInAs(secondPage, config, gm, campaignUrl(campaignId));
      await expect(
        secondPage.getByRole("tab", { name: "Chat" })
      ).toBeVisible();
      await openOutlineTab(secondPage);
      const secondEditor = secondPage.getByRole("textbox", {
        name: "Note text",
      });
      await expect(secondEditor).toBeVisible();
      await expect(secondEditor).toContainText(ORIGINAL);

      // Apply in the first page, through the fake assistant's proposal.
      await firstPage.getByRole("button", { name: "Revise outline" }).click();
      await firstPage
        .getByPlaceholder("How should the outline change?")
        .fill("Tighten act one.");
      await firstPage
        .getByRole("button", { name: "Request outline revision" })
        .click();
      await expect(firstPage.getByText("Proposed outline")).toBeVisible();
      await expect(firstPage.getByLabel("Proposed outline text")).toContainText(
        PROPOSED
      );
      await firstPage.getByRole("button", { name: "Apply to outline" }).click();
      await expect(firstPage.getByText("Replace the outline?")).toBeVisible();
      await firstPage.getByRole("button", { name: "Confirm replace" }).click();
      await expect(firstPage.getByText("Applied.")).toBeVisible();

      // Both open editors show the applied text live.
      await expect(firstEditor).toContainText(PROPOSED);
      await expect(secondEditor).toContainText(PROPOSED);
      await expect
        .poll(() => outlineContents(), { timeout: 30000 })
        .toBe(PROPOSED);

      // After a reload, the second page still shows it.
      await secondPage.reload();
      await expect(secondPage.getByRole("tab", { name: "Chat" })).toBeVisible();
      await openOutlineTab(secondPage);
      await expect(
        secondPage.getByRole("textbox", { name: "Note text" })
      ).toContainText(PROPOSED);
    } finally {
      await firstContext.close().catch(() => undefined);
      await secondContext.close().catch(() => undefined);
    }
  });
});
