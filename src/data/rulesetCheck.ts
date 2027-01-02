import {
  ADVANCEMENT_SETTING,
  collectionItems,
} from "../../supabase/functions/shared/advancement";
import { checkRulesetFile } from "./rulesetFile";

export {
  RULESET_FILE_MAX_BYTES,
  RULESET_FILE_TOO_LARGE_MESSAGE,
} from "./rulesetFile";

/**
 * What `npm run ruleset:check <file>` prints (#1389): the same check as
 * import, as lines for a terminal. `ok` is true only when the file is
 * clean, and then `lines` is the one summary line; otherwise `lines`
 * holds every problem, one per line, each with its path.
 */
export interface RulesetCheckReport {
  ok: boolean;
  lines: string[];
}

function counted(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Checks a ruleset file's text and reports every problem, or a one-line summary. */
export function rulesetCheckReport(text: string): RulesetCheckReport {
  const { contents, problems } = checkRulesetFile(text);
  if (!contents) {
    return { ok: false, lines: problems };
  }
  const { name, package: content, settings } = contents;
  const advancement = settings[ADVANCEMENT_SETTING];
  const counts = [
    counted(collectionItems(content.moves).length, "move", "moves"),
    counted(collectionItems(content.assets).length, "asset", "assets"),
    counted(collectionItems(content.oracles).length, "oracle", "oracles"),
    counted(
      Array.isArray(advancement) ? advancement.length : 0,
      "advancement path",
      "advancement paths",
    ),
  ];
  return { ok: true, lines: [`OK: ${name}: ${counts.join(", ")}`] };
}
