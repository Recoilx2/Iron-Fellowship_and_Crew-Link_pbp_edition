import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { copyRulesetKeepingName } from "./rulesetCopyHelper";

/**
 * A GM copies a ruleset and opens its builder (spec #248, ticket #314):
 * copying Starforged from the rulesets page creates "Copy of
 * Starforged" created by the GM, carrying Starforged's content and
 * settings with copied_from set; the creator opens the builder's
 * three areas, and a second signed-in user opening the same address
 * sees only the plain creator refusal.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("ruleset copy and builder", () => {
  // Opening the builder loads its model list, which the pristine stack
  // answers 503 (no model server is configured there); the browser logs
  // the failed resource while the builder areas under test open fine.
  // Declared here, for this spec only (#986).
  test.use({
    allowedConsoleStatuses: {
      statuses: [
        {
          status: 503,
          reason:
            "opening the builder loads its model list, which the pristine stack answers 503 (no model server is configured there); the browser logs the failed resource while the builder areas under test open fine",
        },
      ],
    },
  });
  let config: StackConfig;
  let gm: E2EPerson;
  let otherPerson: E2EPerson;
  let copyId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    // The copy's name is fixed by the spec, so a stale copy from an
    // interrupted earlier run would duplicate its heading on this
    // stack: clear every row under that name first (this stack is
    // dedicated to these tests, and no other spec uses the name).
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    gm = await createPerson(config, "e2e-ruleset-builder");
    otherPerson = await createPerson(config, "e2e-ruleset-builder-other");
  });

  test.afterAll(async () => {
    if (copyId) {
      await adminClient(config).from("rulesets").delete().eq("id", copyId);
    }
    // Any copy this run made under the copy's name goes too, so a
    // failed run leaves the catalogue as it found it.
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("copies Starforged, opens its builder as its creator, and refuses a second user there", async ({
    browser,
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();

    await copyRulesetKeepingName(page, "Starforged");
    await expect(
      page
        .getByRole("heading", { name: "Copy of Starforged", exact: true })
        .first()
    ).toBeVisible();

    // The copy the page just made: the GM created it, it carries
    // Starforged's content (its moves among it) and settings, and it
    // points back at Starforged.
    const { data: copies, error } = await gm.client
      .from("rulesets")
      .select("id,name,creator,source,content,settings,copied_from")
      .eq("name", "Copy of Starforged")
      .eq("creator", gm.userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !copies || copies.length === 0) {
      throw new Error(`e2e: could not read the copy: ${error?.message}`);
    }
    const copy = copies[0] as {
      id: string;
      creator: string;
      source: string;
      copied_from: string;
      settings: unknown;
      content: { _id: string; moves?: unknown };
    };
    copyId = copy.id;
    expect(copy.creator).toBe(gm.userId);
    expect(copy.source).toBe("user");
    expect(copy.copied_from).toBe("starforged");
    expect(copy.settings).toEqual({});
    expect(copy.content._id).toBe("starforged");
    expect(JSON.stringify(copy.content.moves)).toContain("face_danger");

    // The creator's copy offers Open builder, onto the three areas.
    // It navigates, so it is a link styled as a button, not a button.
    await page
      .getByRole("link", { name: "Open builder for Copy of Starforged" })
      .first()
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/rulesets/${copyId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Documents", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Ruleset view", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Copy of Starforged").first()).toBeVisible();

    const builderPath = new URL(page.url()).pathname;

    // A second signed-in user at the same address sees only the refusal.
    const otherContext = await browser.newContext();
    try {
      const otherPage = await otherContext.newPage();
      await signInAs(otherPage, config, otherPerson, builderPath);
      await expect(
        otherPage.getByText(
          "Only this ruleset's creator can open its builder."
        )
      ).toBeVisible();
      await expect(
        otherPage.getByRole("heading", { name: "Conversation", exact: true })
      ).toHaveCount(0);
      await expect(
        otherPage.getByRole("heading", { name: "Documents", exact: true })
      ).toHaveCount(0);
      await expect(
        otherPage.getByRole("heading", { name: "Ruleset view", exact: true })
      ).toHaveCount(0);
    } finally {
      await otherContext.close().catch(() => undefined);
    }
  });
});
