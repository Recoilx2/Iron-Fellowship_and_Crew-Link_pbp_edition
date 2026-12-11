import { useStore } from "stores/store";

/**
 * The Datasworn id of the ruleset a play context (a campaign, a lone
 * character, or a character being created) plays by, for the expansion
 * selector. A context carries its ruleset's catalogue id, while
 * expansions match by the content's Datasworn id (decision #272): the
 * copy of a ruleset a user made has a catalogue id of its own but keeps
 * the original's Datasworn id, so it offers the original's expansions.
 *
 * The loaded package is the source of that id, but only once the store
 * has loaded this context's catalogue id: while another ruleset is
 * loaded (or none is), there is no id yet and nothing should be offered
 * for the wrong ruleset.
 */
export function useDataswornRulesetId(
  catalogueRulesetId: string | undefined,
): string | undefined {
  const activeRulesetId = useStore((store) => store.rules.activeRulesetId);
  const baseRuleset = useStore((store) => store.rules.baseRuleset);

  if (!catalogueRulesetId || activeRulesetId !== catalogueRulesetId) {
    return undefined;
  }
  return baseRuleset?._id;
}
