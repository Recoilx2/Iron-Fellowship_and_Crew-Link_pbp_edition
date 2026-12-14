import { useStore } from "stores/store";
import {
  Box,
  FormControlLabel,
  FormGroup,
  Switch,
  Typography,
} from "@mui/material";
import { EmptyState } from "components/shared/EmptyState";
import { includedExpansions } from "data/rulesets";
import { ExpansionRow } from "./ExpansionRow";
import { buildExpansionChanges } from "./expansionCascade";

export interface ExpansionSelectorProps {
  /**
   * The Datasworn id of the ruleset to offer expansions for, not its
   * catalogue id: a user copy of `classic` keeps the Datasworn id
   * `classic`, so it is offered classic's expansions (decision #272).
   * Undefined while that ruleset has not loaded, so nothing is offered.
   */
  dataswornRulesetId?: string;
  /**
   * The catalogue id of the same ruleset. Homebrew collections are
   * filed by Datasworn id (the create-expansion dialog stores the
   * loaded ruleset's Datasworn id; #304), so a homebrew expansion
   * matches either id: the Datasworn match offers one made under the
   * built-in `classic` on a user copy of it, and the catalogue match
   * keeps offering collections filed by catalogue id before #304, one
   * of them made under that copy.
   */
  catalogueRulesetId?: string;
  enabledExpansionMap: Record<string, boolean>;
  toggleEnableExpansion: (changes: Record<string, boolean>) => void;
}

export function ExpansionSelector(props: ExpansionSelectorProps) {
  const {
    catalogueRulesetId,
    dataswornRulesetId,
    enabledExpansionMap,
    toggleEnableExpansion,
  } = props;

  const homebrewExpansionMap = useStore((store) => store.homebrew.collections);
  const sortedExpansionIds = useStore(
    (store) => store.homebrew.sortedHomebrewCollectionIds,
  );

  const rulesetExpansions = dataswornRulesetId
    ? Object.values(includedExpansions[dataswornRulesetId] ?? {})
    : [];

  const officialExpansions = rulesetExpansions.filter((c) => !c.isHomebrew);
  const thirdPartyExpansions = rulesetExpansions.filter((c) => c.isHomebrew);

  const homebrewExpansionIds = sortedExpansionIds.filter((expansionId) => {
    const filedRulesetId =
      homebrewExpansionMap[expansionId]?.base?.rulesetId;
    return (
      filedRulesetId !== undefined &&
      (filedRulesetId === dataswornRulesetId ||
        filedRulesetId === catalogueRulesetId)
    );
  });

  const notFoundExpansionIds = Object.keys(enabledExpansionMap).filter(
    (key) =>
      !rulesetExpansions.some((c) => c.id === key) &&
      !homebrewExpansionIds.includes(key),
  );

  const handleToggle = (expansionId: string, checked: boolean) => {
    toggleEnableExpansion(buildExpansionChanges(expansionId, checked));
  };

  return (
    <Box>
      {officialExpansions.length > 0 && (
        <Box>
          <Typography variant={"overline"}>Official Expansions</Typography>
          <FormGroup>
            {officialExpansions.map((config) => (
              <ExpansionRow
                key={config.id}
                config={config}
                checked={enabledExpansionMap[config.id] ?? false}
                onChange={(checked) => handleToggle(config.id, checked)}
              />
            ))}
          </FormGroup>
        </Box>
      )}
      {thirdPartyExpansions.length > 0 && (
        <Box mt={officialExpansions.length > 0 ? 4 : 0}>
          <Typography variant={"overline"}>Third-Party Expansions</Typography>
          <FormGroup>
            {thirdPartyExpansions.map((config) => (
              <ExpansionRow
                key={config.id}
                config={config}
                checked={enabledExpansionMap[config.id] ?? false}
                onChange={(checked) => handleToggle(config.id, checked)}
              />
            ))}
          </FormGroup>
        </Box>
      )}
      <Box
        mt={
          officialExpansions.length > 0 || thirdPartyExpansions.length > 0
            ? 4
            : 0
        }
      >
        <Typography variant={"overline"}>Homebrew Expansions</Typography>
        {homebrewExpansionIds.length > 0 ? (
          <FormGroup>
            {homebrewExpansionIds.map((expansionId) => (
              <FormControlLabel
                key={expansionId}
                control={
                  <Switch
                    checked={enabledExpansionMap[expansionId] ?? false}
                    onChange={(_, checked) => handleToggle(expansionId, checked)}
                  />
                }
                label={
                  homebrewExpansionMap[expansionId]?.base?.title ?? "Loading"
                }
              />
            ))}
            {notFoundExpansionIds.map((expansionId) => (
              <FormControlLabel
                key={expansionId}
                control={
                  <Switch
                    checked={enabledExpansionMap[expansionId] ?? false}
                    onChange={(_, checked) => handleToggle(expansionId, checked)}
                  />
                }
                label={
                  homebrewExpansionMap[expansionId]?.base?.title ??
                  "Deleted Homebrew Expansion"
                }
              />
            ))}
          </FormGroup>
        ) : (
          <EmptyState leftAlign message={"No homebrew expansions found"} />
        )}
      </Box>
    </Box>
  );
}
