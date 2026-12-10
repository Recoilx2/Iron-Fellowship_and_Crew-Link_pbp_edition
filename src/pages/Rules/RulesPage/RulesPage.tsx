import { Alert, Box, TextField, Typography } from "@mui/material";
import { useCallback, useEffect, useId, useState } from "react";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { SectionHeading } from "components/shared/SectionHeading";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { MovesSection } from "components/features/charactersAndCampaigns/MovesSection";
import { OracleSection } from "components/features/charactersAndCampaigns/OracleSection";
import { ReferenceModeContext } from "hooks/useReferenceMode";
import { useStore } from "stores/store";
import {
  list as listRulesets,
  type RulesetCatalogueEntry,
} from "data/rulesetCatalogue";
import { logError } from "functions/errorReference";

interface RuleTerm {
  key: string;
  label: string;
  description: string;
}

function RuleTermList(props: { labelledBy: string; terms: RuleTerm[] }) {
  const { labelledBy, terms } = props;

  return (
    <Box
      component={"ul"}
      role={"list"}
      aria-labelledby={labelledBy}
      sx={{ listStyle: "none", m: 0, py: 1, px: { xs: 2, sm: 0 } }}
    >
      {terms.map((term) => (
        <Box component={"li"} key={term.key} py={1}>
          <Typography
            variant={"subtitle1"}
            component={"h3"}
            sx={{ textTransform: "capitalize" }}
          >
            {term.label}
          </Typography>
          <MarkdownRenderer markdown={term.description} />
        </Box>
      ))}
    </Box>
  );
}

/**
 * What players see, to look up: moves, oracles, stats and condition meters of
 * the picked ruleset (decision #277). This page has no play context, so it
 * defaults to `classic`, lists the catalogue, and shows the pick with no
 * expansions (decision #305). It needs no character or campaign, and in
 * reference mode nothing on it rolls or saves.
 */
export function RulesPage() {
  const statsHeadingId = useId();
  const metersHeadingId = useId();
  const stats = useStore((store) => store.rules.stats);
  const conditionMeters = useStore((store) => store.rules.conditionMeters);
  const rulesetLoadError = useStore(
    (store) => store.rules.rulesetLoadError
  );
  const setRuleset = useStore((store) => store.rules.setRuleset);
  const setExpansionIds = useStore((store) => store.rules.setExpansionIds);

  const [entries, setEntries] = useState<RulesetCatalogueEntry[] | null>(
    null
  );
  const [catalogueFailed, setCatalogueFailed] = useState(false);
  const [pickedId, setPickedId] = useState<string>("classic");

  const loadPicked = useCallback(
    (id: string) => {
      setExpansionIds([]);
      setRuleset(id).catch((e) => logError("RulesPage", e));
    },
    [setExpansionIds, setRuleset]
  );

  // Opening the page shows classic with no expansions; the catalogue read
  // only fills the picker (and names a fallback if classic is not listed).
  useEffect(() => {
    loadPicked("classic");
  }, [loadPicked]);

  useEffect(() => {
    let cancelled = false;
    listRulesets()
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setEntries(loaded);
        if (!loaded.some((entry) => entry.id === "classic") && loaded[0]) {
          setPickedId(loaded[0].id);
          loadPicked(loaded[0].id);
        }
      })
      .catch((e) => {
        logError("RulesPage", e);
        if (!cancelled) {
          setCatalogueFailed(true);
          setEntries([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadPicked]);

  const handlePick = (id: string) => {
    setPickedId(id);
    loadPicked(id);
  };

  const statTerms = Object.entries(stats).map(([key, stat]) => ({
    key,
    label: stat.label,
    description: stat.description,
  }));
  const meterTerms = Object.entries(conditionMeters).map(([key, meter]) => ({
    key,
    label: meter.label,
    description: meter.description,
  }));

  return (
    <ReferenceModeContext.Provider value={true}>
      <Head title={"Rules"} />
      <PageHeader label={"Rules"} />
      <PageContent isPaper>
        <Box sx={{ pt: 2, px: { xs: 2, sm: 0 } }}>
          <TextField
            select
            label={"Ruleset"}
            value={pickedId}
            onChange={(evt) => handlePick(evt.target.value)}
            SelectProps={{ native: true }}
            disabled={entries === null || catalogueFailed}
            sx={{ minWidth: 220 }}
          >
            {(entries ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </TextField>
        </Box>
        {catalogueFailed && (
          <Alert severity={"error"} sx={{ mt: 2 }}>
            Error loading your rulesets.
          </Alert>
        )}
        {rulesetLoadError && (
          <Alert severity={"error"} sx={{ mt: 2 }}>
            {rulesetLoadError}
          </Alert>
        )}
        <Typography color={"text.secondary"} sx={{ pt: 2, px: { xs: 2, sm: 0 } }}>
          Look up moves, oracles, stats and condition meters.
        </Typography>
        <SectionHeading
          breakContainer
          label={"Stats"}
          headingId={statsHeadingId}
        />
        <RuleTermList labelledBy={statsHeadingId} terms={statTerms} />
        <SectionHeading
          breakContainer
          label={"Condition Meters"}
          headingId={metersHeadingId}
        />
        <RuleTermList labelledBy={metersHeadingId} terms={meterTerms} />
        <SectionHeading breakContainer label={"Moves"} />
        <MovesSection shouldExpandLocally />
        <SectionHeading breakContainer label={"Oracles"} />
        <OracleSection />
      </PageContent>
    </ReferenceModeContext.Provider>
  );
}
