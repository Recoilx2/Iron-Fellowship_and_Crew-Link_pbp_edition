import { InitiativeStatus } from "api-calls/character/_character.type";
import { useRulesetProfile } from "hooks/useRulesetProfile";

export function useInitiativeStatusText(shortVariants?: boolean) {
  const profile = useRulesetProfile();

  return {
    [InitiativeStatus.HasInitiative]: profile.initiative.has,
    [InitiativeStatus.DoesNotHaveInitiative]: shortVariants
      ? profile.initiative.doesNotShort
      : profile.initiative.doesNot,
    [InitiativeStatus.OutOfCombat]: profile.initiative.outOfCombat,
  };
}
