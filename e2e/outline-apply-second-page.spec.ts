import { test, expect } from "./test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  waitForSavedNoteText,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  type FakeAssistantUpstream,
} from "../src/api-calls/testing/fakeAssistantUpstream";
import { startStandIn } from "./standIn";

/**
 * Outline Apply shown in a second page (spec #424, ticket #431): the
 * campaign outline's Apply writes through the Note document module, so
 * applying in one page while the same outline is open in a second page
 * shows the change in both, and it is still there after a reload. The
 * fake assistant upstream stands in for the model, as in the outline
 * revision spec; nothing here may skip.
 */

const ORIGINAL = `E2E two-page original ${Date.now()} the bell rings twice`;
const PROPOSED = "E2E two-page revised plan: the bell cracks in act one.";

test.describe("outline apply with a second page open", () => {
  let config: StackConfig;
  let fake: FakeAssistantUpstream | null = null;
  let campaignId: string;
  const campaignName = `E2E Two-Page ${Date.now()}`;
  let gm: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-two-page-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    fake = await startStandIn("outline-apply-second-page.spec.ts");
    fake.chunks = [
      "<<<OUTLINE-BEGIN>>>\n",
      `${PROPOSED}\n`,
      "<<<OUTLINE-END>>>",
    ];
  });

  test.afterAll(async () => {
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
      const outlineRef = { kind: "campaign" as const, id: await outlineId() };
      await waitForSavedNoteText(gm.client, outlineRef, ORIGINAL);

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
      await waitForSavedNoteText(gm.client, outlineRef, PROPOSED);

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
