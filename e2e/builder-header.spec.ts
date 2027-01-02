import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  clearRulesetCopies,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { startStandIn } from "./standIn";
import { copyRulesetKeepingNameAndGetId } from "./rulesetCopyHelper";
import { layoutCheck } from "./layoutCheck";

/**
 * Both builders share one title style with a link back (spec #707,
 * ticket #751): each builder page is titled "Builder", shows the
 * target's kind and name under the title, and its back link opens
 * the target's page. On a phone the shared layout check passes
 * with the back link in view (its touch-size part included); on a
 * desktop it passes without that part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const adventureName = `E2E Builder Header Adventure ${stamp}`;

test.describe("the builder header", () => {
  let config: StackConfig;
  let standIn: Awaited<ReturnType<typeof startStandIn>> | null = null;
  let gm: E2EPerson;
  let rulesetId = "";
  let adventureId = "";

  test.beforeAll(async () => {
    // The builder and the assistant panel ask the model server for its
    // models on load; holding the shared stand-in keeps that answer
    // from another spec's script (#1380).
    standIn = await startStandIn("builder-header.spec.ts");
    config = stackConfig();
    // The copy's name is fixed, so a stale copy from an interrupted
    // earlier run would duplicate its heading on this stack: clear
    // the rows nobody is using under that name first (specs run in parallel,
    // so another spec's live copy is left alone).
    await clearRulesetCopies(config, "Copy of Starforged");
    gm = await createPerson(config, "e2e-builder-header");

    const adventure = await gm.client
      .from("playsets")
      .insert({ name: adventureName, creator: gm.userId })
      .select("id")
      .single();
    if (adventure.error || !adventure.data) {
      throw new Error(
        `e2e: could not insert the adventure: ${adventure.error?.message}`
      );
    }
    adventureId = adventure.data.id;
  });

  test.afterAll(async () => {
    await standIn?.close().catch(() => undefined);
    if (adventureId) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", adventureId)
        .then(() => undefined, () => undefined);
    }
    await clearRulesetCopies(config, "Copy of Starforged", gm ? [gm.userId] : []);
    if (rulesetId) {
      await adminClient(config).from("rulesets").delete().eq("id", rulesetId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => undefined);
    }
  });

  /** Copies Starforged as the GM and returns the copy's id. */
  async function copiedRulesetId(page: Page): Promise<string> {
    if (rulesetId) {
      return rulesetId;
    }
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    rulesetId = await copyRulesetKeepingNameAndGetId(page, gm, "Starforged");
    return rulesetId;
  }

  /**
   * The header in order (#751): the back link above the "Builder"
   * title above the kind-and-name line, and no filled (contained)
   * button standing in the header.
   */
  async function expectHeaderOrder(page: Page, kindPrefix: string) {
    const order = await page.evaluate((prefix) => {
      const back = Array.from(document.querySelectorAll("a")).find((a) =>
        (a.textContent ?? "").includes("Back to the")
      );
      const title = document.querySelector("h1");
      const line = Array.from(document.querySelectorAll("h2")).find((h) =>
        (h.textContent ?? "").startsWith(prefix)
      );
      if (!back || !title || !line) {
        return null;
      }
      const top = (el: Element) => el.getBoundingClientRect().top;
      return {
        backTop: top(back),
        titleTop: top(title),
        lineTop: top(line),
        filled: back.className.includes("MuiButton-contained"),
      };
    }, kindPrefix);
    expect(order).not.toBeNull();
    expect(order!.backTop).toBeLessThan(order!.titleTop);
    expect(order!.titleTop).toBeLessThan(order!.lineTop);
    expect(order!.filled).toBe(false);
  }

  /**
   * Nothing wider than the phone screen (#751), naming any element
   * that runs past it so a failure says what overflows.
   */
  async function expectNothingWiderThanPhone(page: Page) {
    const wide = await page.evaluate(() => {
      const found: string[] = [];
      const clippedByAncestor = (el: Element): boolean => {
        for (
          let node: Element | null = el.parentElement;
          node && node !== document.body;
          node = node.parentElement
        ) {
          if (
            /hidden|clip|scroll|auto/.test(
              getComputedStyle(node).overflowX
            )
          ) {
            return true;
          }
        }
        return false;
      };
      for (const el of Array.from(document.querySelectorAll("*"))) {
        const rect = el.getBoundingClientRect();
        const visible = (el as HTMLElement).checkVisibility({
          checkVisibilityCSS: true,
        });
        if (
          visible &&
          rect.width > 0 &&
          rect.right > window.innerWidth + 1 &&
          !clippedByAncestor(el)
        ) {
          const text = (el.textContent ?? "").trim().replace(/\s+/g, " ");
          const style = getComputedStyle(el);
          const cls =
            typeof el.className === "string"
              ? el.className.slice(0, 80)
              : "";
          found.push(
            `<${el.tagName.toLowerCase()} class="${cls}"> "${text.slice(0, 60)}" left=${Math.round(rect.left)} width=${Math.round(rect.width)} right=${Math.round(rect.right)} visible=${visible} position=${style.position} transform=${style.transform === "none" ? "none" : "set"}`
          );
        }
      }
      return found.slice(0, 5);
    });
    expect(wide, `elements wider than the phone screen: ${wide.join("; ")}`).toEqual(
      []
    );
  }

  test("the ruleset builder shows Builder, the kind and name, and a back link that opens the ruleset page", async ({
    page,
  }) => {
    const id = await copiedRulesetId(page);
    await signInAs(page, config, gm, `/rulesets/${id}/builder`);

    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "Ruleset: Copy of Starforged",
        exact: true,
      })
    ).toBeVisible();

    const back = page.getByRole("link", {
      name: "Back to the ruleset",
      exact: true,
    });
    await expect(back).toHaveAttribute("href", `/rulesets/${id}`);
    await expectHeaderOrder(page, "Ruleset:");
    await back.click();
    await expect(page).toHaveURL(new RegExp(`/rulesets/${id}$`));
    await expect(
      page.getByRole("heading", { name: "Copy of Starforged", exact: true }).first()
    ).toBeVisible();
  });

  test("the adventure builder shows Builder, the kind and name, and a back link that opens the adventure page", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/adventures/${adventureId}/builder`);

    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: `Adventure: ${adventureName}`,
        exact: true,
      })
    ).toBeVisible();

    const back = page.getByRole("link", {
      name: "Back to the adventure",
      exact: true,
    });
    await expect(back).toHaveAttribute("href", `/adventures/${adventureId}`);
    await expectHeaderOrder(page, "Adventure:");
    await back.click();
    await expect(page).toHaveURL(new RegExp(`/adventures/${adventureId}$`));
    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toHaveCount(0);
  });

  test("on a phone both builders pass the layout check with the back link in view, and on a desktop without the touch-size part", async ({
    page,
  }) => {
    const id = await copiedRulesetId(page);

    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, `/rulesets/${id}/builder`);
    const rulesetBack = page.getByRole("link", {
      name: "Back to the ruleset",
      exact: true,
    });
    await expect(rulesetBack).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    expect(
      await rulesetBack.evaluate((el) => el.getBoundingClientRect().height)
    ).toBeGreaterThanOrEqual(44);
    await expectNothingWiderThanPhone(page);
    await layoutCheck(page, rulesetBack);

    await page.setViewportSize(DESKTOP);
    await layoutCheck(page, rulesetBack, { touchSize: false });

    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, `/adventures/${adventureId}/builder`);
    const adventureBack = page.getByRole("link", {
      name: "Back to the adventure",
      exact: true,
    });
    await expect(adventureBack).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Builder", exact: true })
    ).toBeVisible();
    expect(
      await adventureBack.evaluate((el) => el.getBoundingClientRect().height)
    ).toBeGreaterThanOrEqual(44);
    await expectNothingWiderThanPhone(page);
    await layoutCheck(page, adventureBack);

    await page.setViewportSize(DESKTOP);
    await layoutCheck(page, adventureBack, { touchSize: false });
  });
});
