import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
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
import { copyRulesetKeepingName } from "./rulesetCopyHelper";
import { layoutCheck } from "./layoutCheck";

/**
 * Oracle tables by hand on a ruleset's page (spec #707, ticket #738): a
 * ruleset's creator adds an oracle table in the shared oracle table
 * form, edits a row, sees both in the page history and undoes the edit;
 * a campaign on the ruleset rolls the added table; removing it while a
 * campaign plays by the ruleset names that campaign before confirming;
 * and on a phone the form opens full screen with the usage notice at
 * its top.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const TABLE_NAME = "Harbour Rumours";
const ROW_TEXTS = [
  "A ship is overdue",
  "The lighthouse is dark",
  "Smugglers use the cove",
  "A storm is coming",
];
const EDITED_TEXT = "The lighthouse is dark, and getting darker";

test.describe("a ruleset's creator adds, edits and removes oracle tables by hand", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const rulesetIds: string[] = [];
  const campaignIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-oracle-tables-by-hand-gm");
  });

  test.afterAll(async () => {
    for (const id of campaignIds) {
      await deleteCampaignAsAdmin(config, id).catch(() => {});
    }
    for (const id of rulesetIds) {
      await adminClient(config).from("rulesets").delete().eq("id", id);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  /** Copies a built-in ruleset as the GM and opens the copy's page. */
  async function openCopy(
    page: Page,
    sourceName: "Ironsworn" | "Starforged",
  ): Promise<string> {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: sourceName, exact: true }),
    ).toBeVisible();
    await copyRulesetKeepingName(page, sourceName);
    const { data: copies, error } = await gm.client
      .from("rulesets")
      .select("id")
      .eq("name", `Copy of ${sourceName}`)
      .eq("creator", gm.userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !copies || copies.length === 0) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    const id = (copies[0] as { id: string }).id;
    rulesetIds.push(id);
    await page.goto(`/rulesets/${id}`);
    await expect(page.getByRole("button", { name: "Add move" })).toBeVisible();
    return id;
  }

  async function playBy(
    name: string,
    rulesetId: string,
  ): Promise<string> {
    const id = await createCampaignAs(gm, name, "co-op", rulesetId);
    campaignIds.push(id);
    return id;
  }

  /** Opens the Oracle tables tab, where Add oracle table is the main action. */
  async function openOraclesTab(page: Page) {
    await page.getByRole("tab", { name: /Oracle tables/ }).click();
    await expect(
      page.getByRole("button", { name: "Add oracle table" }),
    ).toBeVisible();
  }

  /** The stored row texts of the named oracle table in a ruleset copy's content. */
  async function storedTableRowTexts(
    rulesetId: string,
    tableName: string,
  ): Promise<string | null> {
    const { data, error } = await gm.client
      .from("rulesets")
      .select("content")
      .eq("id", rulesetId)
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    type Rec = Record<string, unknown>;
    const find = (value: unknown): string | null => {
      if (Array.isArray(value)) {
        for (const entry of value) {
          const hit = find(entry);
          if (hit !== null) return hit;
        }
        return null;
      }
      if (!value || typeof value !== "object") return null;
      const record = value as Rec;
      if (
        record.type === "oracle_rollable" &&
        record.name === tableName &&
        Array.isArray(record.rows)
      ) {
        return record.rows
          .map((row) =>
            row && typeof row === "object" && "text" in row
              ? String((row as Rec).text)
              : "",
          )
          .join(" | ");
      }
      for (const entry of Object.values(record)) {
        const hit = find(entry);
        if (hit !== null) return hit;
      }
      return null;
    };
    return find(data.content);
  }

  /** Shows one table row on the ruleset page by filtering the oracles list. */
  async function showTableRow(page: Page, tableName: string) {
    const filter = page.getByRole("textbox", { name: "Filter Oracles" });
    await filter.fill(tableName);
    const row = page.getByRole("button", { name: tableName, exact: true });
    await expect(row).toBeVisible();
    return row;
  }

  /** Adds Harbour Rumours (1d100, four rows) through the form. */
  async function addHarbourRumours(page: Page) {
    await openOraclesTab(page);
    await page.getByRole("button", { name: "Add oracle table" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // The textbox role: the collection picker's label also ends in "Name".
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(TABLE_NAME);
    await dialog.getByLabel("Dice").fill("1d100");

    for (let i = 0; i < ROW_TEXTS.length; i++) {
      await dialog.getByRole("button", { name: "Add Row" }).click();
    }
    const chances = dialog.getByPlaceholder("Roll");
    const results = dialog.getByPlaceholder("Result");
    for (let i = 0; i < ROW_TEXTS.length; i++) {
      await chances.nth(i).fill("25");
      await results.nth(i).fill(ROW_TEXTS[i]);
    }

    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await showTableRow(page, TABLE_NAME);
  }

  /** Rewrites the first row's result text through its Edit button. */
  async function editFirstRowText(page: Page) {
    await showTableRow(page, TABLE_NAME);
    await page
      .getByRole("button", { name: `Edit ${TABLE_NAME}` })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // Row results live in input values, not dialog text.
    await expect(dialog.getByPlaceholder("Result").first()).toHaveValue(
      ROW_TEXTS[0],
    );
    await dialog.getByPlaceholder("Result").first().fill(EDITED_TEXT);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  for (const sourceName of ["Ironsworn", "Starforged"] as const) {
    test(`on a copy of ${sourceName}, the creator adds an oracle table, edits a row, finds both in the history and undoes the edit`, async ({
      page,
    }) => {
      const rulesetId = await openCopy(page, sourceName);

      await addHarbourRumours(page);
      expect(await storedTableRowTexts(rulesetId, TABLE_NAME)).toContain(
        ROW_TEXTS[0],
      );

      await editFirstRowText(page);
      expect(await storedTableRowTexts(rulesetId, TABLE_NAME)).toContain(
        "getting darker",
      );

      await expect(
        page.getByText(`Added the oracle table ${TABLE_NAME}`),
      ).toBeVisible();
      const editedEntry = page.locator("li", {
        hasText: `Edited the oracle table ${TABLE_NAME}`,
      });
      await expect(editedEntry).toBeVisible();
      await editedEntry.getByRole("button", { name: "Undo" }).click();

      await expect
        .poll(() => storedTableRowTexts(rulesetId, TABLE_NAME))
        .toContain(ROW_TEXTS[0]);
      await expect
        .poll(() => storedTableRowTexts(rulesetId, TABLE_NAME))
        .not.toContain("getting darker");
    });
  }

  test("a campaign on the ruleset rolls the added table and gets one of its results", async ({
    page,
  }) => {
    const rulesetId = await openCopy(page, "Ironsworn");
    const campaignId = await playBy(
      `Harbour-watch sessions ${stamp}`,
      rulesetId,
    );
    await addHarbourRumours(page);

    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    await page.getByRole("button", { name: "Oracles", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder("Search oracles").fill(TABLE_NAME);
    await expect(dialog.getByText(TABLE_NAME)).toBeVisible();
    await dialog.getByText(TABLE_NAME).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Rolled. Add text, then send.")).toBeVisible();

    const message = `What tidings from the harbour ${stamp}`;
    await page.getByRole("textbox", { name: /Post in #/ }).fill(message);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(message)).toBeVisible();
    await expect(
      page
        .getByText(
          new RegExp(ROW_TEXTS.map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")),
        )
        .first(),
    ).toBeVisible();
  });

  test("a campaign open on the ruleset shows the added table without a reload", async ({
    browser,
  }) => {
    const creatorContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    const creatorPage = await creatorContext.newPage();
    const viewerPage = await viewerContext.newPage();
    try {
      const rulesetId = await openCopy(creatorPage, "Ironsworn");
      const campaignId = await playBy(
        `Live-harbour sessions ${stamp}`,
        rulesetId,
      );

      // The campaign stands open in the second browser, without the table.
      await signInAs(viewerPage, config, gm, campaignUrl(campaignId));
      await expect(
        viewerPage.getByRole("heading", {
          name: `Live-harbour sessions ${stamp}`,
        }),
      ).toBeVisible();
      await viewerPage.getByRole("button", { name: "Oracles", exact: true }).click();
      const viewerDialog = viewerPage.getByRole("dialog");
      await expect(viewerDialog).toBeVisible();
      await viewerDialog.getByPlaceholder("Search oracles").fill(TABLE_NAME);
      await expect(viewerDialog.getByText(TABLE_NAME)).toHaveCount(0);
      // A reload would erase this marker; the table must arrive live.
      await viewerPage.evaluate(() => {
        (window as unknown as { e2eOraclesByHandMarker?: string }).e2eOraclesByHandMarker =
          "still-here";
      });

      await addHarbourRumours(creatorPage);

      // The oracles dialog never closed: the table arrives in it live.
      await viewerDialog.getByPlaceholder("Search oracles").fill(TABLE_NAME);
      await expect(viewerDialog.getByText(TABLE_NAME)).toBeVisible();
      const marker = await viewerPage.evaluate(
        () =>
          (window as unknown as { e2eOraclesByHandMarker?: string })
            .e2eOraclesByHandMarker,
      );
      expect(marker).toBe("still-here");
    } finally {
      await creatorContext.close();
      await viewerContext.close();
    }
  });

  test("removing an oracle table while a campaign plays by the ruleset names the campaign before confirming, and the table is gone afterwards", async ({
    page,
  }) => {
    const rulesetId = await openCopy(page, "Ironsworn");
    const campaignName = `Saltmere harbour sessions ${stamp}`;
    await playBy(campaignName, rulesetId);
    await addHarbourRumours(page);

    // The creator belongs to the campaign, so the usage list names it.
    await showTableRow(page, TABLE_NAME);
    await page
      .getByRole("button", { name: `Remove ${TABLE_NAME}` })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(campaignName);
    await expect(dialog).toContainText("leaves their games");
    await expect(dialog).toContainText("Past rolls keep their text");

    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(dialog).toBeHidden();

    const filter = page.getByRole("textbox", { name: "Filter Oracles" });
    await filter.fill(TABLE_NAME);
    await expect(
      page.getByRole("button", { name: TABLE_NAME, exact: true }),
    ).toHaveCount(0);
    expect(await storedTableRowTexts(rulesetId, TABLE_NAME)).toBeNull();
  });

  test("on a phone the form opens full screen with the usage notice at its top and the layout check passes", async ({
    page,
  }) => {
    // Copy at desktop width: on a phone the catalogue row's Copy hides
    // behind the row's menu. Then shrink and reload so the page reads
    // the usage it now has.
    const rulesetId = await openCopy(page, "Ironsworn");
    await playBy(`Phone-harbour sessions ${stamp}`, rulesetId);
    await page.setViewportSize(PHONE);
    await page.goto(`/rulesets/${rulesetId}`);
    await openOraclesTab(page);
    const addTable = page.getByRole("button", { name: "Add oracle table" });
    await layoutCheck(page, addTable);

    await addTable.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Full screen at phone width, with the usage notice first in the form.
    const paper = page.locator(".MuiDialog-paperFullScreen");
    await expect
      .poll(() =>
        paper.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return [rect.width, rect.height];
        }),
      )
      .toEqual([PHONE.width, PHONE.height]);
    const notice = dialog.getByText(/campaign uses this ruleset; changes apply/);
    await expect(notice).toBeVisible();
    const noticeFirst = await notice.evaluate((element) => {
      const nameField = document.querySelector('input[name="name"]');
      return Boolean(
        nameField &&
          element.compareDocumentPosition(nameField) & 4 &&
          element.getBoundingClientRect().top <=
            nameField.getBoundingClientRect().top,
      );
    });
    expect(noticeFirst).toBe(true);

    // The rows editor fits the phone width with a row in it: no sideways
    // scroll anywhere on the page.
    await dialog.getByRole("button", { name: "Add Row" }).click();
    await expect(dialog.getByPlaceholder("Roll")).toBeVisible();

    // Move focus to the name field: the description editor's skip link
    // overlays only while it holds focus (by design, like skip-to-content).
    await dialog.getByRole("textbox", { name: "Name", exact: true }).click();

    await layoutCheck(
      page,
      dialog.getByRole("button", { name: "Save", exact: true }),
    );
  });
});
