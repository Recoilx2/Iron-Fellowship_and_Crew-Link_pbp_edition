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
 * Moves by hand on a ruleset's page (spec #707, ticket #737): a ruleset's
 * creator adds a move in the shared move form, edits it, sees both in the
 * page history and undoes the edit; an open campaign picks the move up
 * without a reload; removing it while a campaign plays by the ruleset
 * names that campaign before confirming; and on a phone the form opens
 * full screen with the usage notice at its top.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const MOVE_NAME = "Read the Tides";
const MOVE_TEXT = "When you read the tides, roll +wits.";
const EDITED_TEXT = "When you read the very same tides, roll +wits, carefully.";

test.describe("a ruleset's creator adds, edits and removes moves by hand", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const rulesetIds: string[] = [];
  const campaignIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-moves-by-hand-gm");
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

  /** The stored text of the named move in a ruleset copy's content. */
  async function storedMoveText(
    rulesetId: string,
    moveName: string,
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
        record.type === "move" &&
        record.name === moveName &&
        typeof record.text === "string"
      ) {
        return record.text;
      }
      for (const entry of Object.values(record)) {
        const hit = find(entry);
        if (hit !== null) return hit;
      }
      return null;
    };
    return find(data.content);
  }

  /** Shows one move row on the ruleset page by filtering the moves list. */
  async function showMoveRow(page: Page, moveName: string) {
    const filter = page.getByRole("textbox", { name: "Filter Moves" });
    await filter.fill(moveName);
    const row = page.getByRole("button", { name: moveName, exact: true });
    await expect(row).toBeVisible();
    return row;
  }

  /** Adds Read the Tides (an action roll with +wits) through the form. */
  async function addReadTheTides(page: Page) {
    await page.getByRole("button", { name: "Add move" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Name", { exact: true }).fill(MOVE_NAME);

    // The category picker offers the ruleset's own categories.
    await dialog.getByLabel("Move category").click();
    await page
      .getByRole("option", { name: /adventure/i })
      .first()
      .click();

    const editor = dialog.getByRole("textbox", { name: "Move text" });
    await editor.click();
    await editor.pressSequentially(MOVE_TEXT);

    await dialog.getByRole("button", { name: /Action roll/ }).click();
    const stats = dialog.getByLabel("Stats");
    await stats.click();
    await page.getByRole("option", { name: "Wits" }).click();

    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await showMoveRow(page, MOVE_NAME);
  }

  /** Rewrites the move's text through its Edit button. */
  async function editReadTheTidesText(page: Page) {
    await showMoveRow(page, MOVE_NAME);
    await page
      .getByRole("button", { name: `Edit ${MOVE_NAME}` })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(MOVE_TEXT);
    const editor = dialog.getByRole("textbox", { name: "Move text" });
    await editor.click();
    await editor.press("Control+a");
    await editor.pressSequentially(EDITED_TEXT);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
  }

  for (const sourceName of ["Ironsworn", "Starforged"] as const) {
    test(`on a copy of ${sourceName}, the creator adds a move, edits it, finds both in the history and undoes the edit`, async ({
      page,
    }) => {
      const rulesetId = await openCopy(page, sourceName);

      await addReadTheTides(page);
      expect(await storedMoveText(rulesetId, MOVE_NAME)).toContain(
        "read the tides",
      );

      await editReadTheTidesText(page);
      expect(await storedMoveText(rulesetId, MOVE_NAME)).toContain(
        "very same tides",
      );

      await expect(
        page.getByText(`Added the move ${MOVE_NAME}`),
      ).toBeVisible();
      const editedEntry = page.locator("li", {
        hasText: `Edited the move ${MOVE_NAME}`,
      });
      await expect(editedEntry).toBeVisible();
      await editedEntry.getByRole("button", { name: "Undo" }).click();

      await expect
        .poll(() => storedMoveText(rulesetId, MOVE_NAME))
        .toContain("read the tides");
      await expect
        .poll(() => storedMoveText(rulesetId, MOVE_NAME))
        .not.toContain("very same tides");
    });
  }

  test("a campaign open on the ruleset shows the added move without a reload", async ({
    browser,
  }) => {
    const creatorContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    const creatorPage = await creatorContext.newPage();
    const viewerPage = await viewerContext.newPage();
    try {
      const rulesetId = await openCopy(creatorPage, "Ironsworn");
      const campaignId = await playBy(
        `Tidewatch sessions ${stamp}`,
        rulesetId,
      );

      // The campaign stands open in the second browser, without the move.
      await signInAs(viewerPage, config, gm, campaignUrl(campaignId));
      await expect(
        viewerPage.getByRole("heading", {
          name: `Tidewatch sessions ${stamp}`,
        }),
      ).toBeVisible();
      const viewerFilter = viewerPage.getByRole("textbox", {
        name: "Filter Moves",
      });
      await viewerFilter.fill(MOVE_NAME);
      await expect(
        viewerPage.getByRole("button", { name: MOVE_NAME, exact: true }),
      ).toHaveCount(0);
      await viewerFilter.fill("");
      // A reload would erase this marker; the move must arrive live.
      await viewerPage.evaluate(() => {
        (window as unknown as { e2eMovesByHandMarker?: string }).e2eMovesByHandMarker =
          "still-here";
      });

      await addReadTheTides(creatorPage);

      await viewerFilter.fill(MOVE_NAME);
      await expect(
        viewerPage.getByRole("button", { name: MOVE_NAME, exact: true }),
      ).toBeVisible();
      const marker = await viewerPage.evaluate(
        () =>
          (window as unknown as { e2eMovesByHandMarker?: string })
            .e2eMovesByHandMarker,
      );
      expect(marker).toBe("still-here");
    } finally {
      await creatorContext.close();
      await viewerContext.close();
    }
  });

  test("removing a move while a campaign plays by the ruleset names the campaign before confirming, and the move is gone afterwards", async ({
    page,
  }) => {
    const rulesetId = await openCopy(page, "Ironsworn");
    const campaignName = `Saltmere sessions ${stamp}`;
    await playBy(campaignName, rulesetId);
    await addReadTheTides(page);

    // The creator belongs to the campaign, so the usage list names it.
    await showMoveRow(page, MOVE_NAME);
    await page
      .getByRole("button", { name: `Remove ${MOVE_NAME}` })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(campaignName);
    await expect(dialog).toContainText("leaves their games");
    await expect(dialog).toContainText("Past rolls keep their text");

    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(dialog).toBeHidden();

    const filter = page.getByRole("textbox", { name: "Filter Moves" });
    await filter.fill(MOVE_NAME);
    await expect(
      page.getByRole("button", { name: MOVE_NAME, exact: true }),
    ).toHaveCount(0);
    expect(await storedMoveText(rulesetId, MOVE_NAME)).toBeNull();
  });

  test("on a phone the form opens full screen with the usage notice at its top and the layout check passes", async ({
    page,
  }) => {
    // Copy at desktop width: on a phone the catalogue row's Copy hides
    // behind the row's menu. Then shrink and reload so the page reads
    // the usage it now has.
    const rulesetId = await openCopy(page, "Ironsworn");
    await playBy(`Phone-watch sessions ${stamp}`, rulesetId);
    await page.setViewportSize(PHONE);
    await page.goto(`/rulesets/${rulesetId}`);
    const addMove = page.getByRole("button", { name: "Add move" });
    await expect(addMove).toBeVisible();
    await layoutCheck(page, addMove);

    await addMove.click();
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
      const nameField = document.querySelector('input[name="label"]');
      return Boolean(
        nameField &&
          element.compareDocumentPosition(nameField) & 4 &&
          element.getBoundingClientRect().top <=
            nameField.getBoundingClientRect().top,
      );
    });
    expect(noticeFirst).toBe(true);

    await layoutCheck(
      page,
      dialog.getByRole("button", { name: "Save", exact: true }),
    );
  });
});
