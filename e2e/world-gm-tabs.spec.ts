import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  joinCampaignAs,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The World page's GM-only tabs (ticket #803): the world's GM opens
 * Threats, Pictures and Book after Story (#851, which the Plot steps
 * tab became), sees each empty state, and a reload keeps the tab. A
 * player in the linked campaign sees none of the three tabs, and a
 * player's tab=book address shows World Details. The tabs' contents
 * are later tickets' work.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const NEW_TABS: Array<{ label: string; tab: string; empty: string }> = [
  { label: "Threats", tab: "threats", empty: "No threats yet." },
  { label: "Pictures", tab: "pictures", empty: "No pictures yet." },
  {
    label: "Book",
    tab: "book",
    empty: "No source book: this campaign didn't start from an adventure with one.",
  },
];

test.describe("world GM tabs", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const campaignName = `E2E World GM Tabs ${Date.now()}`;
  const worldName = "E2E GM tabs world";
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-world-gm-tabs-gm");
    player = await createPerson(config, "e2e-world-gm-tabs-player");
    people = [gm, player];
    // Co-op: its founder is a campaign GM. The GM owns the world, so
    // they are a world GM; the player only joins the campaign.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: worldName,
      owner_ids: [gm.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
    }
    if (worldId) {
      try {
        await gm.client.from("worlds").delete().eq("id", worldId);
      } catch {
        // Cleanup only.
      }
    }
    await Promise.all(
      people.map((person) =>
        deletePerson(config, person.userId).catch(() => undefined)
      )
    );
    people = [];
  });

  async function openTab(page: Page, label: string, empty: string) {
    const tab = page.getByRole("tab", { name: label, exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(page.getByText(empty, { exact: true })).toBeVisible();
  }

  test("the GM opens each new tab, sees its empty state, and a reload keeps the tab; a player sees none of them", async ({
    browser,
    page,
  }) => {
    const playerContext = await browser.newContext();
    try {
      // The GM opens the world's page and each new tab after Plot
      // steps, in order, each landing in the address.
      await signInAs(page, config, gm, `/worlds/${worldId}`);
      await expect(
        page.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      const story = page.getByRole("tab", { name: "Story", exact: true });
      await expect(story).toBeVisible();
      for (const { label, tab, empty } of NEW_TABS) {
        await openTab(page, label, empty);
        await expect
          .poll(() => new URL(page.url()).searchParams.get("tab"), {
            timeout: 30000,
          })
          .toBe(tab);
      }

      // A reload keeps the Book tab and its empty state.
      await page.reload();
      await expect(
        page.getByText(NEW_TABS[2].empty, { exact: true })
      ).toBeVisible({ timeout: 30000 });
      expect(new URL(page.url()).searchParams.get("tab")).toBe("book");

      // A player in the same campaign sees none of the new tabs.
      const playerPage = await playerContext.newPage();
      await signInAs(playerPage, config, player, `/worlds/${worldId}`);
      await expect(
        playerPage.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      for (const { label } of NEW_TABS) {
        await expect(
          playerPage.getByRole("tab", { name: label, exact: true })
        ).toHaveCount(0);
      }

      // A player's tab=book address becomes the details address once
      // the GM check settles, showing World Details instead of the
      // Book tab's empty state.
      await signInAs(
        playerPage,
        config,
        player,
        `/worlds/${worldId}?tab=book`
      );
      await expect(
        playerPage.getByRole("tab", { name: "World Details" })
      ).toBeVisible();
      await expect
        .poll(() => new URL(playerPage.url()).searchParams.get("tab"), {
          timeout: 30000,
        })
        .toBe("details");
      await expect(
        playerPage.getByText(NEW_TABS[2].empty, { exact: true })
      ).toHaveCount(0);
    } finally {
      await playerContext.close().catch(() => undefined);
    }
  });

  test("at 390x844 the GM can open the Book tab and nothing is wider than the screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, config, gm, `/worlds/${worldId}`);
    await expect(
      page.getByRole("tab", { name: "World Details" })
    ).toBeVisible();
    await page
      .getByRole("tab", { name: "Book", exact: true })
      .click();
    await expect(
      page.getByText(NEW_TABS[2].empty, { exact: true })
    ).toBeVisible();
    const wider = await page.evaluate(
      () =>
        Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth
        ) > document.documentElement.clientWidth
    );
    expect(wider, "nothing wider than the 390px screen").toBe(false);
    // The strip itself scrolls sideways instead of clipping the
    // outer tabs: MUI's scroller wraps the tablist and takes the
    // overflow, wider than the strip.
    const strip = await page.evaluate(() => {
      const el = document
        .querySelector('[role="tablist"]')
        ?.parentElement;
      if (!el) return null;
      return {
        isScroller: el.classList.contains("MuiTabs-scroller"),
        overflowX: getComputedStyle(el).overflowX,
        scrollable: el.scrollWidth > el.clientWidth,
      };
    });
    expect(strip?.isScroller, "found the tab strip scroller").toBe(true);
    expect(strip?.overflowX, "tab strip scrolls sideways").toBe("auto");
    expect(strip?.scrollable, "tab strip content overflows sideways").toBe(
      true
    );
  });
});
