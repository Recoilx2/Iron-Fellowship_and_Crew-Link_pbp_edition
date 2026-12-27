import { applyRulesetChange } from "api-calls/rulesets/applyRulesetChange";
import type { AppliedRulesetChange } from "api-calls/rulesets/listRulesetChanges";
import { undoRulesetChange } from "api-calls/rulesets/undoRulesetChange";
import { withReference } from "components/shared/Conversation/conversationFailure";
import { dataswornPackageProblem } from "data/mountedRulesets";
import { asRecord } from "pages/Rulesets/RulesetBuilderPage/asRecord";
import { toBuilderFailure } from "pages/Rulesets/RulesetBuilderPage/builderFailure";
import {
  applyChange,
  recordedChange,
  type RulesetChange,
  type RulesetContent,
  type RulesetSettings,
} from "../../../supabase/functions/shared/rulesetChanges";

/**
 * The one browser-side ruleset change module (#717): every caller
 * that changes a user ruleset -- the builder's Apply and Undo, and
 * the hand editors after them -- runs the same sequence here: the
 * pure change functions over the caller's snapshot, the Datasworn
 * package check, the creator-only apply function with the snapshot's
 * `updated_at`, and a refresh when the database refuses. Callers
 * keep only their own screen state (busy flags, a refusal per card
 * or form).
 *
 * The result is the new snapshot with the recorded change's id, or
 * `refused`: the text to show.
 */

/** A user ruleset as the caller last read it. */
export interface RulesetSnapshot {
  content: RulesetContent;
  settings: RulesetSettings;
  /** The `updated_at` the content and settings were read at. */
  updatedAt: string;
}

/**
 * The snapshot one ruleset row carries for a screen that applies changes, or
 * null when the row lacks the `updated_at` the apply function checks
 * (#320): a listing row, say, which never selects it. Such a read is
 * incomplete for this page -- never an empty timestamp to send.
 */
export function snapshotFromRow(row: {
  content: unknown;
  settings: unknown;
  updated_at?: string;
}): RulesetSnapshot | null {
  if (!row.updated_at) {
    return null;
  }
  return {
    content: asRecord(row.content) ?? {},
    settings: asRecord(row.settings) ?? {},
    updatedAt: row.updated_at,
  };
}

export type RulesetChangeOutcome =
  | { snapshot: RulesetSnapshot; changeId: string }
  | { refused: string };

export interface RulesetChangeOptions {
  rulesetId: string;
  /**
   * Called after a database refusal, so a retry runs against the
   * ruleset as it now stands instead of resending the stale
   * timestamp. Best-effort: a refresh that fails changes nothing
   * about the refusal returned.
   */
  refresh: () => Promise<unknown>;
}

/**
 * The builder's fixed failure text with its reference, for a failure
 * that carries no wording of its own to show (#592).
 */
function builderFailureText(error: unknown): string {
  const failure = toBuilderFailure(error);
  return withReference(failure.message, failure.ref);
}

/**
 * The wording of a refused change for the screen: the database
 * error's own message -- naming the stale ruleset, say -- which the
 * apply call carries through for exactly this (#320), or the
 * builder's fixed failure text with its reference for any other
 * failure (#592). A database refusal is the PostgREST error the
 * apply call throws: a non-Error object whose `code` is the
 * refusal's SQLSTATE. A network failure arrives in the same
 * plain-object shape but with an empty code (postgrest-js builds it
 * client-side), and any other thrown error carries no SQLSTATE at
 * all; neither reaches the screen in its own wording. The builder's
 * proposal actions re-export it for the other proposal cards.
 */
export function refusalText(error: unknown): string {
  if (!(error instanceof Error)) {
    const record = asRecord(error);
    const message = record?.message;
    const code = record?.code;
    if (
      typeof message === "string" &&
      message.trim().length > 0 &&
      typeof code === "string" &&
      code.trim().length > 0
    ) {
      return message;
    }
  }
  return builderFailureText(error);
}

async function refreshQuietly(refresh: () => Promise<unknown>): Promise<void> {
  try {
    await refresh();
  } catch {
    // A failed refresh leaves the refusal showing.
  }
}

/**
 * Applies one change to the snapshot's ruleset. A refusal by the
 * change functions or the Datasworn validator comes back in their
 * words with no database call; the apply function's refusal (a
 * stale snapshot, a non-creator) comes back worded by
 * `refusalText` and calls `refresh`. `proposalMessageId` names the
 * builder proposal this applies, which the database marks applied
 * in the same step; a hand edit leaves it out.
 */
export async function apply(
  snapshot: RulesetSnapshot,
  change: RulesetChange,
  options: RulesetChangeOptions & { proposalMessageId?: string }
): Promise<RulesetChangeOutcome> {
  const result = applyChange(
    { content: snapshot.content, settings: snapshot.settings },
    change,
    (changed) => dataswornPackageProblem(changed)
  );
  if ("refused" in result) {
    return { refused: result.refused };
  }
  try {
    const applied = await applyRulesetChange({
      rulesetId: options.rulesetId,
      content: result.content,
      settings: result.settings,
      // A remove records the position its object occupied, so
      // undoing it restores the object there (#322, decision #328);
      // every other change records as proposed.
      change: recordedChange(change, result.beforeIndex),
      before: result.before,
      after: result.after,
      expectedUpdatedAt: snapshot.updatedAt,
      proposalMessageId: options.proposalMessageId,
    });
    return {
      snapshot: {
        content: result.content,
        settings: result.settings,
        updatedAt: applied.updatedAt,
      },
      changeId: applied.changeId,
    };
  } catch (error) {
    const refused = refusalText(error);
    await refreshQuietly(options.refresh);
    return { refused };
  }
}

/**
 * Undoes one recorded change on the snapshot's ruleset, through the
 * undo call: the inverse is built over the ruleset as it stands and
 * applied with `undoOf`, so restoring and marking undone happen in
 * one step. Any refusal comes back worded by `refusalText` -- the
 * change functions' own undo refusals show as the fixed failure
 * text, as they did before this module (#592) -- and calls
 * `refresh`.
 */
export async function undo(
  snapshot: RulesetSnapshot,
  recorded: AppliedRulesetChange,
  options: RulesetChangeOptions
): Promise<RulesetChangeOutcome> {
  try {
    const undone = await undoRulesetChange({
      rulesetId: options.rulesetId,
      content: snapshot.content,
      settings: snapshot.settings,
      expectedUpdatedAt: snapshot.updatedAt,
      recorded,
      validate: (changed) => dataswornPackageProblem(changed),
    });
    return {
      snapshot: {
        content: undone.content,
        settings: undone.settings,
        updatedAt: undone.updatedAt,
      },
      changeId: undone.changeId,
    };
  } catch (error) {
    const refused = refusalText(error);
    await refreshQuietly(options.refresh);
    return { refused };
  }
}
