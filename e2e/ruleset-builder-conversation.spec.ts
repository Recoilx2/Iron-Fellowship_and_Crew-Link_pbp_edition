import { type Page } from "@playwright/test";
import { test, expect } from "./test";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import {
  adminClient,
  createPerson,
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
 * The builder page's conversation (spec #248, tickets #317-#318): a
 * GM copies Starforged, opens its builder, sends "hello" and watches
 * the builder's reply stream in; after a reload both messages are
 * still there, read back from the saved conversation. The header's
 * model picker lists the stand-in's models, shows the first allowed
 * one until a pick is saved, and a pick of the second model is saved
 * to the GM's builder settings and used for the next message.
 *
 * The proposal tests (ticket #321) script the stand-in to propose
 * changes with tool calls (#319): a valid added move whose card
 * applies into the copied ruleset (beside an invalid oracle table
 * whose card offers no Apply), and a move dismissed without a trace
 * in the content -- each checked in the database and after a reload.
 * The undo test (ticket #322) applies a proposed move, then undoes
 * it from the ruleset view's applied-changes list and checks the
 * ruleset is without it again, the change reads undone, and the
 * proposal card stays applied.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the GM assistant specs): the spec points the stack's
 * functions container at it over `host.docker.internal` through the
 * shared `GM_ASSISTANT_*` settings the builder routes read, then
 * restores the pristine config, so the run never touches a real
 * provider. Nothing here may skip: setup throws without a running
 * stack copy, so a misconfigured run fails instead of passing
 * silently. The copy's name is fixed by the copy flow, so stale copies
 * under it are cleared first and after, as in the copy spec.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4017);
const TEST_API_KEY = "sk-e2e-builder-conversation-key-001";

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

test.describe("ruleset builder conversation", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let copyId = "";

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
    gm = await createPerson(config, "e2e-ruleset-builder-chat");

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

  // Each test copies Starforged under the same fixed name. Deleting
  // this test's copy afterwards (the ruleset row cascades to its
  // conversations and their messages) keeps the next test's copy the
  // only one under that name; the builder link is still selected by
  // this copy's id below, never by position in a list whose row
  // order the database does not promise.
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

  /** Copies Starforged as the GM, opens the copy's builder, and records the copy's id. */
  async function copyAndOpenBuilder(page: Page) {
    await signInAs(page, config, gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();

    await page.getByRole("button", { name: "Copy Starforged" }).click();
    await expect(
      page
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

    // The creator's copy opens its builder, onto the conversation
    // area. The link is picked by this copy's own href, not the
    // first link with the (shared) copy name: the rulesets list has
    // no promised row order, so `.first()` could open an earlier
    // copy when one is still listed.
    await page.locator(`a[href="/rulesets/${copyId}/builder"]`).click();
    await expect(page).toHaveURL(new RegExp(`/rulesets/${copyId}/builder$`));
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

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

  /** One real action-roll move and the category holding it, searched nested. */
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
            object.roll_type === "action_roll"
          ) {
            return { parentId, object };
          }
        }
      }
      const nested = findMove(node?.collections);
      if (nested) {
        return nested;
      }
    }
    return null;
  }

  /** A proposal adding a clone of a real move under a new id and name. */
  function proposedMove(
    content: unknown,
    suffix: string,
    name: string
  ): { kind: string; operation: string; targetId: string; parentId: string; object: Rec } {
    const found = findMove(asRec(content)?.moves);
    if (!found) {
      throw new Error("e2e: no action-roll move in the copy to propose");
    }
    const object = JSON.parse(JSON.stringify(found.object)) as Rec;
    object._id = `${String(found.object._id)}_${suffix}`;
    object.name = name;
    return {
      kind: "move",
      operation: "add",
      targetId: String(object._id),
      parentId: found.parentId,
      object,
    };
  }

  /**
   * How many builder message rows on this copy's conversations carry
   * the given proposal state for the proposal targeting `targetId`.
   * Scoped to the current copy: copying keeps the Datasworn ids, so
   * another copy's proposal carries the same `targetId`, and only
   * this copy's conversation rows can satisfy the poll for this
   * test's write. (Stale copies themselves are removed by
   * `beforeAll`'s delete-by-name and `afterEach`'s delete-by-id,
   * which cascade to their conversations and messages.)
   */
  async function proposalStateCount(
    state: string,
    targetId: string
  ): Promise<number> {
    const { data: conversations, error: conversationsError } =
      await gm.client
        .from("builder_conversations")
        .select("id")
        .eq("ruleset_id", copyId);
    if (conversationsError) {
      throw new Error(
        `e2e: could not read builder conversations: ${conversationsError.message}`
      );
    }
    const conversationIds = (conversations ?? []).map(
      (row) => (row as { id: string }).id
    );
    if (conversationIds.length === 0) {
      return 0;
    }
    const { data, error } = await gm.client
      .from("builder_messages")
      .select("proposal,proposal_state")
      .eq("proposal_state", state)
      .in("conversation_id", conversationIds);
    if (error) {
      throw new Error(
        `e2e: could not read builder messages: ${error.message}`
      );
    }
    return (data ?? []).filter((row) =>
      JSON.stringify((row as { proposal: unknown }).proposal).includes(
        targetId
      )
    ).length;
  }

  test("streams the builder's reply to a copied ruleset's conversation, keeps it after a reload, and sends with the picked model", async ({
    page,
  }) => {
    await copyAndOpenBuilder(page);

    // With no saved pick, the picker shows the first model the
    // server allows (the stand-in's first listed model).
    await expect(
      page.getByRole("combobox", { name: "Model" })
    ).toHaveValue("live-chat-model");

    // Sending "hello" starts a conversation and streams the stand-in
    // model's reply in ("Hello traveller", in two chunks).
    await page.getByPlaceholder(/Ask the builder/).fill("hello");
    await page.getByRole("button", { name: "Send to builder" }).click();
    await expect(page.getByText("Hello traveller")).toBeVisible();
    await expect(page.getByText("hello", { exact: true })).toBeVisible();

    // The stand-in served the turn with its first allowed model (no
    // saved pick existed, so the picker showed and sent that one).
    expect(
      fake?.receivedChats.some(
        (chat) => chat.body.model === "live-chat-model"
      )
    ).toBe(true);

    // After a reload both messages are read back from the saved
    // conversation.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    await expect(page.getByText("hello", { exact: true })).toBeVisible();
    await expect(page.getByText("Hello traveller")).toBeVisible();

    // Picking the second model the stand-in lists saves it to the
    // GM's builder settings (waited for in the table, so the reload
    // below cannot outrun the save).
    await page
      .getByRole("combobox", { name: "Model" })
      .selectOption("live-other-model");
    await expect(
      page.getByRole("combobox", { name: "Model" })
    ).toHaveValue("live-other-model");
    await expect
      .poll(async () => {
        const { data, error } = await gm.client
          .from("builder_settings")
          .select("model")
          .eq("user_id", gm.userId)
          .maybeSingle();
        if (error) {
          throw new Error(`e2e: could not read the builder settings: ${error.message}`);
        }
        return (data as { model: string } | null)?.model ?? null;
      })
      .toBe("live-other-model");

    // The next message is sent with the picked model: the stand-in
    // records it, and its reply streams in as a second copy.
    await page.getByPlaceholder(/Ask the builder/).fill("hello again");
    await page.getByRole("button", { name: "Send to builder" }).click();
    await expect(page.getByText("Hello traveller")).toHaveCount(2);
    await expect(page.getByText("hello again", { exact: true })).toBeVisible();
    expect(
      fake?.receivedChats.some(
        (chat) => chat.body.model === "live-other-model"
      )
    ).toBe(true);

    // After a reload the picker still shows the saved pick, beside
    // the whole conversation.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Model" })
    ).toHaveValue("live-other-model");
    await expect(page.getByText("hello", { exact: true })).toBeVisible();
    await expect(page.getByText("hello again", { exact: true })).toBeVisible();
    await expect(page.getByText("Hello traveller")).toHaveCount(2);
  });

  test("applies a proposed move from its card and offers no Apply on the invalid oracle card", async ({
    page,
  }) => {
    await copyAndOpenBuilder(page);

    // The stand-in proposes a valid added move and an oracle table
    // whose object id does not match its target (the server's check
    // refuses it, saved invalid): one reply, two cards.
    const { content } = await readCopyRow();
    const moveChange = proposedMove(
      content,
      "e2e321apply",
      "Proposed builder move"
    );
    const oracleParent = asRec(asRec(content)?.oracles);
    const oracleParentId = String(
      Object.values(oracleParent ?? {}).map((node) => asRec(node)?._id)[0] ??
        ""
    );
    if (!oracleParentId) {
      throw new Error("e2e: no oracle collection in the copy");
    }
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here are two proposals."];
    fake.toolCalls = [
      { index: 0, arguments: moveChange },
      {
        index: 1,
        arguments: {
          kind: "oracle-table",
          operation: "add",
          targetId: "oracle_broken_e2e321",
          parentId: oracleParentId,
          object: {
            _id: "oracle_other_e2e321",
            name: "Broken oracle table",
          },
        },
      },
    ];

    await page.getByPlaceholder(/Ask the builder/).fill("propose two changes");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const moveCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Proposed builder move" });
    await expect(moveCard).toBeVisible();
    await expect(
      moveCard.getByRole("button", { name: "Apply proposal" })
    ).toBeVisible();

    const oracleCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "does not match the object _id" });
    await expect(oracleCard).toBeVisible();
    await expect(
      oracleCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);

    // One reply carrying two proposals reads as one message (#591):
    // its text shows once, with both cards under it.
    await expect(
      page.getByText("Here are two proposals.", { exact: true })
    ).toHaveCount(1);

    // Applying the move card writes the move into the copy and marks
    // the proposal applied in the same step.
    await moveCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(moveCard).toContainText("Applied");
    await expect
      .poll(
        async () =>
          JSON.stringify((await readCopyRow()).content).includes(
            moveChange.targetId
          ),
        { timeout: 30_000 }
      )
      .toBe(true);
    await expect
      .poll(() => proposalStateCount("applied", moveChange.targetId), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);

    // After a reload the card still shows applied, from the saved
    // state, and the move is still in the ruleset.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const reloadedMoveCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Proposed builder move" });
    await expect(reloadedMoveCard).toContainText("Applied");
    await expect(
      reloadedMoveCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);
    await expect(
      page.getByText("Here are two proposals.", { exact: true })
    ).toHaveCount(1);
    expect(
      JSON.stringify((await readCopyRow()).content).includes(
        moveChange.targetId
      )
    ).toBe(true);
  });

  test("dismisses a proposed move and leaves the ruleset unchanged after a reload", async ({
    page,
  }) => {
    await copyAndOpenBuilder(page);

    const { content } = await readCopyRow();
    const moveChange = proposedMove(
      content,
      "e2e321dismiss",
      "Dismissed builder move"
    );
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here is a proposal to dismiss."];
    fake.toolCalls = [{ index: 0, arguments: moveChange }];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose a move to dismiss");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const moveCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Dismissed builder move" });
    await expect(moveCard).toBeVisible();

    await moveCard.getByRole("button", { name: "Dismiss proposal" }).click();
    await expect(moveCard).toContainText("Dismissed");
    await expect
      .poll(() => proposalStateCount("dismissed", moveChange.targetId), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);

    // Nothing was written to the ruleset.
    expect(
      JSON.stringify((await readCopyRow()).content).includes(
        moveChange.targetId
      )
    ).toBe(false);

    // After a reload the card still shows dismissed, from the saved
    // state, and the ruleset is still without the move.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const reloadedMoveCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Dismissed builder move" });
    await expect(reloadedMoveCard).toContainText("Dismissed");
    await expect(
      reloadedMoveCard.getByRole("button", { name: "Dismiss proposal" })
    ).toHaveCount(0);
    expect(
      JSON.stringify((await readCopyRow()).content).includes(
        moveChange.targetId
      )
    ).toBe(false);
  });

  test("applies a proposed move, undoes it from the ruleset view, and sees the ruleset without it", async ({
    page,
  }) => {
    await copyAndOpenBuilder(page);

    const { content } = await readCopyRow();
    const moveChange = proposedMove(
      content,
      "e2e322undo",
      "Undoable builder move"
    );
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here is a move to undo."];
    fake.toolCalls = [{ index: 0, arguments: moveChange }];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose a move to undo");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const moveCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Undoable builder move" });
    await expect(moveCard).toBeVisible();
    await moveCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(moveCard).toContainText("Applied");
    await expect
      .poll(
        async () =>
          JSON.stringify((await readCopyRow()).content).includes(
            moveChange.targetId
          ),
        { timeout: 30_000 }
      )
      .toBe(true);

    // The ruleset view lists the applied change with its Undo, and
    // the move itself among the ruleset as it stands.
    const rulesetView = page.getByRole("region", { name: "Ruleset view" });
    await expect(
      rulesetView.getByRole("button", {
        name: "Undo Undoable builder move",
      })
    ).toBeVisible();

    // Undoing removes the move and marks the change undone, in the
    // one apply step.
    await rulesetView
      .getByRole("button", { name: "Undo Undoable builder move" })
      .click();
    await expect(rulesetView).toContainText("Undone");
    await expect
      .poll(
        async () =>
          JSON.stringify((await readCopyRow()).content).includes(
            moveChange.targetId
          ),
        { timeout: 30_000 }
      )
      .toBe(false);

    // After a reload the change still reads undone with no Undo
    // offered, the ruleset is still without the move, and the
    // proposal card stays applied (decision #330).
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const reloadedRulesetView = page.getByRole("region", {
      name: "Ruleset view",
    });
    await expect(reloadedRulesetView).toContainText("Undone");
    await expect(
      reloadedRulesetView.getByRole("button", { name: /^Undo / })
    ).toHaveCount(0);
    const reloadedMoveCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Undoable builder move" });
    await expect(reloadedMoveCard).toContainText("Applied");
    await expect(
      reloadedMoveCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);
    expect(
      JSON.stringify((await readCopyRow()).content).includes(
        moveChange.targetId
      )
    ).toBe(false);
  });
});
