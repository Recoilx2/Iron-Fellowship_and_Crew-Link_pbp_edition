import { test, expect } from "@playwright/test";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import {
  adminClient,
  campaignUrl,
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
import { asRecord as asRec } from "../src/pages/Rulesets/RulesetBuilderPage/asRecord";

/**
 * An applied builder change reaches an open campaign without a reload
 * (spec #248, ticket #323, owner Q41): a GM copies Starforged, opens a
 * campaign on the copy in one browser, and in a second browser applies
 * a proposed move in the copy's builder. The apply writes the ruleset
 * row through `apply_ruleset_change`, whose update fires spec #247's
 * per-ruleset broadcast; the open campaign's listener reloads the
 * ruleset through the catalogue and its moves sidebar rebuilds — proven
 * by a window marker that a reload would erase.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the builder conversation spec): the spec points the
 * stack's functions container at it over `host.docker.internal` through
 * the shared `GM_ASSISTANT_*` settings the builder routes read, then
 * restores the pristine config, so the run never touches a real
 * provider. Nothing here may skip: setup throws without a running
 * stack copy, so a misconfigured run fails instead of passing
 * silently. The copy's name is fixed by the copy flow, so stale copies
 * under it are cleared first and after, as in the copy spec.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4018);
const TEST_API_KEY = "sk-e2e-builder-live-update-key-001";
const stamp = Date.now();
const campaignName = `E2E Builder Live Campaign ${stamp}`;
const proposedMoveName = `Builder Live Move ${stamp}`;

/**
 * Where the stack copy's env file is. Playwright runs from the repo
 * root while `ENV_FILE` is written for `supabase/` (which `e2e.sh`
 * enforces and absolutizes before exporting): anchor a relative value
 * at the `supabase/` dir beside the `e2e/` dir instead of the test
 * runner's working directory, so the lookup works from anywhere.
 */
function resolveEnvFile(value: string): string {
  if (isAbsolute(value)) {
    return value;
  }
  return resolve(dirname(__dirname), "supabase", basename(value));
}

test.describe("an applied builder change reaches an open campaign live", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let copyId = "";
  let campaignId = "";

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
    // A stale copy from an interrupted earlier run would duplicate its
    // heading on this stack: clear every row under the copy's name.
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    gm = await createPerson(config, "e2e-ruleset-builder-live");

    // Point the functions container at the fake model server. The
    // builder routes share the GM assistant's endpoint variables, the
    // fake runs on the host, the container reaches it over
    // host.docker.internal, and the API key is a throwaway test value.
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
      // The campaign references the copy, so it goes first: deleting a
      // ruleset still in use is refused by its foreign key.
      if (campaignId) {
        await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
      }
      if (copyId) {
        await adminClient(config)
          .from("rulesets")
          .delete()
          .eq("id", copyId)
          .then(() => undefined, () => undefined);
      }
      await adminClient(config)
        .from("rulesets")
        .delete()
        .eq("name", "Copy of Starforged")
        .then(() => undefined, () => undefined);
      if (gm) {
        await deletePerson(config, gm.userId).catch(() => undefined);
      }
    }
  });

  type Rec = Record<string, unknown>;

  /** The current copy's row, read back from the database. */
  async function readCopyRow(): Promise<{ content: unknown }> {
    const { data, error } = await gm.client
      .from("rulesets")
      .select("content")
      .eq("id", copyId)
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not read the copy row: ${error?.message}`);
    }
    return data as { content: unknown };
  }

  /**
   * One real action-roll move from a top-level category's own contents,
   * and the category holding it. The campaign sidebar renders the
   * top-level categories and their direct contents, so the clone must
   * live in one of those to be seen there; a move that replaces a
   * sibling is skipped, so neither it nor its clone is dropped from
   * that list in favour of the move it replaces.
   */
  function findMove(
    section: unknown
  ): { parentId: string; object: Rec } | null {
    for (const nodeValue of Object.values(asRec(section) ?? {})) {
      const node = asRec(nodeValue);
      const parentId = node?._id;
      const contents = asRec(node?.contents);
      if (node && contents && typeof parentId === "string") {
        for (const entry of Object.values(contents)) {
          const object = asRec(entry);
          if (
            object?.type === "move" &&
            object.roll_type === "action_roll" &&
            object.replaces === undefined
          ) {
            return { parentId, object };
          }
        }
      }
    }
    return null;
  }

  /** A proposal adding a clone of a real move under a new id and name. */
  function proposedMove(
    content: unknown,
    suffix: string,
    name: string
  ): {
    originalName: string;
    proposal: {
      kind: string;
      operation: string;
      targetId: string;
      parentId: string;
      object: Rec;
    };
  } {
    const found = findMove(asRec(content)?.moves);
    if (!found) {
      throw new Error("e2e: no action-roll move in the copy to propose");
    }
    const object = JSON.parse(JSON.stringify(found.object)) as Rec;
    object._id = `${String(found.object._id)}_${suffix}`;
    object.name = name;
    return {
      originalName: String(found.object.name),
      proposal: {
        kind: "move",
        operation: "add",
        targetId: String(object._id),
        parentId: found.parentId,
        object,
      },
    };
  }

  test("the applied move appears in a second browser's open campaign, with no reload", async ({
    browser,
  }) => {
    const builderContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    const builderPage = await builderContext.newPage();
    const viewerPage = await viewerContext.newPage();
    try {
      // The GM copies Starforged from the rulesets page (the copy its
      // builder opens on), as in the builder conversation spec.
      await signInAs(builderPage, config, gm, "/rulesets");
      await expect(
        builderPage.getByRole("heading", { name: "Starforged", exact: true })
      ).toBeVisible();
      await builderPage.getByRole("button", { name: "Copy Starforged" }).click();
      await expect(
        builderPage
          .getByRole("heading", { name: "Copy of Starforged", exact: true })
          .first()
      ).toBeVisible();

      const { data: copies, error } = await gm.client
        .from("rulesets")
        .select("id")
        .eq("name", "Copy of Starforged")
        .eq("creator", gm.userId)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error || !copies || copies.length === 0) {
        throw new Error(`e2e: could not read the copy: ${error?.message}`);
      }
      copyId = (copies[0] as { id: string }).id;

      // A co-op campaign on the copy: co-op makes the founder a GM, so
      // the campaign page shows the moves sidebar the assertions read.
      const created = await gm.client.rpc("create_campaign", {
        cname: campaignName,
        ctype: "co-op",
        cruleset: copyId,
      });
      if (created.error) {
        throw new Error(
          `e2e: could not create campaign: ${created.error.message}`
        );
      }
      campaignId = Array.isArray(created.data)
        ? String(created.data[0])
        : String(created.data);

      // The stand-in will propose a clone of a real move in the copy
      // under this run's unique name, beside the original it clones.
      const { content } = await readCopyRow();
      const moveChange = proposedMove(content, "e2e323live", proposedMoveName);
      if (!fake) {
        throw new Error("e2e: stand-in model server is not running");
      }

      // In the second browser the campaign on the copied ruleset is
      // open: its sidebar plays by the copy as it stands, with the
      // original move in it and the proposed one absent.
      await signInAs(viewerPage, config, gm, campaignUrl(campaignId));
      await expect(
        viewerPage.getByRole("heading", { name: campaignName })
      ).toBeVisible();
      const filter = viewerPage.getByRole("textbox", { name: "Filter Moves" });
      await filter.fill(moveChange.originalName);
      await expect(
        viewerPage.getByRole("button", {
          name: moveChange.originalName,
          exact: true,
        })
      ).toBeVisible();
      await filter.fill(proposedMoveName);
      await expect(
        viewerPage.getByRole("button", { name: proposedMoveName, exact: true })
      ).toHaveCount(0);
      await filter.fill("");

      // A reload would erase this marker; the change must arrive live.
      await viewerPage.evaluate(() => {
        (
          window as unknown as { e2eBuilderLiveUpdateMarker?: string }
        ).e2eBuilderLiveUpdateMarker = "still-here";
      });

      // In the first browser, open the copy's builder and have the
      // stand-in model propose the move there.
      await builderPage.locator(`a[href="/rulesets/${copyId}/builder"]`).click();
      await expect(builderPage).toHaveURL(
        new RegExp(`/rulesets/${copyId}/builder$`)
      );
      await expect(
        builderPage.getByRole("heading", { name: "Conversation", exact: true })
      ).toBeVisible();
      fake.chunks = ["Here is a proposal to apply live."];
      fake.toolCalls = [{ index: 0, arguments: moveChange.proposal }];
      await builderPage
        .getByPlaceholder(/Ask the builder/)
        .fill("propose a move that should reach the open campaign");
      await builderPage.getByRole("button", { name: "Send to builder" }).click();

      const moveCard = builderPage
        .getByRole("region", { name: "Builder proposal" })
        .filter({ hasText: proposedMoveName });
      await expect(moveCard).toBeVisible();
      await moveCard.getByRole("button", { name: "Apply proposal" }).click();
      await expect(moveCard).toContainText("Applied");
      // Applying writes the move into the copy's row in the same step;
      // that row update is what fires the broadcast to the viewer.
      await expect
        .poll(
          async () =>
            JSON.stringify((await readCopyRow()).content).includes(
              moveChange.proposal.targetId
            ),
          { timeout: 30_000 }
        )
        .toBe(true);

      // Without any reload, the viewer's campaign rebuilds its rules:
      // the applied move shows up in its moves sidebar.
      await filter.fill(proposedMoveName);
      await expect(
        viewerPage.getByRole("button", { name: proposedMoveName, exact: true })
      ).toBeVisible();

      const marker = await viewerPage.evaluate(() => {
        return (window as unknown as { e2eBuilderLiveUpdateMarker?: string })
          .e2eBuilderLiveUpdateMarker;
      });
      expect(marker).toBe("still-here");
    } finally {
      await builderContext.close().catch(() => {});
      await viewerContext.close().catch(() => {});
    }
  });
});
