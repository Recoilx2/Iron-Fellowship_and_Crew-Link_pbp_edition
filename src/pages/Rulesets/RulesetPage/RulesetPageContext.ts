import { createContext, useContext } from "react";

/**
 * The id of the ruleset the page shows (#726): the catalogue id for a
 * built-in or config-file ruleset, the row's id for a user ruleset. The
 * page's sections read it from here. A section that changes the ruleset
 * (a hand edit, Undo, rename, Import over, retire, restore) refreshes the
 * displays once its change succeeds by calling the rules store's
 * `setRuleset` with this same id again, which reloads the ruleset and
 * rebuilds the rules the displays read.
 */
export const RulesetPageIdContext = createContext<string | null>(null);

export function useRulesetPageId(): string {
  const id = useContext(RulesetPageIdContext);
  if (id === null) {
    throw new Error("useRulesetPageId needs a RulesetPageIdContext provider");
  }
  return id;
}
