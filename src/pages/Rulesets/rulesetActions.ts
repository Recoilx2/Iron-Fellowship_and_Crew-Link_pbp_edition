import { withReference } from "components/shared/Conversation/conversationFailure";
import { copyRuleset } from "api-calls/rulesets/copyRuleset";
import { load as loadRuleset } from "data/rulesetCatalogue";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import {
  RULESET_FILE_MAX_BYTES,
  RULESET_FILE_TOO_LARGE_MESSAGE,
  parseRulesetFile,
  type RulesetFileContents,
} from "data/rulesetFile";
import { shownReference } from "functions/errorReference";

/** The import picker's own accept attribute, shared with the drop target. */
export const RULESET_FILE_ACCEPT = "application/json,.json";

export const SOURCE_LABELS: Record<RulesetCatalogueEntry["source"], string> = {
  "built-in": "Built-in",
  mounted: "Config file",
  user: "User ruleset",
};

/**
 * Copies a ruleset under the chosen name and resolves to the new
 * ruleset's id. The copy loads through the catalogue, so built-in and
 * config-file rulesets copy too. Throws when nobody is signed in;
 * either failure (the load or the copy) throws to the caller, which
 * shows the generic failure text.
 */
export async function copyRulesetUnderName(params: {
  uid: string | null | undefined;
  entry: RulesetCatalogueEntry;
  name: string;
}): Promise<string> {
  const { uid, entry, name } = params;
  if (!uid) {
    throw new Error("Copying a ruleset needs a signed-in user.");
  }
  const loaded = await loadRuleset(entry.id);
  const copyId = await copyRuleset({
    creator: uid,
    sourceName: loaded.name,
    package: loaded.package,
    settings: loaded.settings,
    // copied_from references a rulesets row, so a source with no row
    // yet (a config-file ruleset the table has not caught up with)
    // copies with it null rather than failing the insert.
    copiedFrom: entry.hasRow ? entry.id : null,
    name,
  });
  return copyId;
}

/**
 * The failure text a copy dialog shows: the generic wording for the
 * verb, with the reference the failure was logged under.
 */
export function rulesetCopyFailure(
  verb: "copy" | "create",
  error: unknown
): string {
  return withReference(
    `Failed to ${verb} ruleset.`,
    shownReference(error)
  );
}

export type ReadRulesetFileResult =
  | { contents: RulesetFileContents }
  | { error: string };

/**
 * Reads a picked or dropped ruleset file down the import picker's own
 * checks, in the pages' order: the size check, then the parse, then
 * the sign-in check. Resolves to the parsed contents, or to the first
 * problem's message for the page to show.
 */
export async function readRulesetFile(
  file: File,
  uid: string | null | undefined
): Promise<ReadRulesetFileResult> {
  if (file.size > RULESET_FILE_MAX_BYTES) {
    return { error: RULESET_FILE_TOO_LARGE_MESSAGE };
  }
  let contents: RulesetFileContents;
  try {
    contents = parseRulesetFile(await file.text());
  } catch (e) {
    return {
      error:
        e instanceof Error ? e.message : "Ruleset file could not be read.",
    };
  }
  if (!uid) {
    return { error: "Sign in to import a ruleset." };
  }
  return { contents };
}
