import { Box, Typography } from "@mui/material";
import { useId } from "react";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { useStore } from "stores/store";
import { RulesetPanel } from "./RulesetPanel";

interface Term {
  key: string;
  label: string;
  description: string;
}

function TermList(props: { title: string; terms: Term[] }) {
  const { title, terms } = props;
  const titleId = useId();

  return (
    <Box sx={{ px: 2, py: 1.5 }}>
      <Typography
        variant={"overline"}
        component={"h3"}
        id={titleId}
        color={"text.secondary"}
      >
        {title}
      </Typography>
      {terms.length === 0 ? (
        <Typography color={"text.secondary"}>None in this ruleset.</Typography>
      ) : (
        <Box
          component={"dl"}
          aria-labelledby={titleId}
          sx={{ m: 0 }}
        >
          {terms.map((term) => (
            <Box key={term.key} sx={{ py: 1 }}>
              <Typography
                component={"dt"}
                variant={"subtitle1"}
                sx={{ textTransform: "capitalize" }}
              >
                {term.label}
              </Typography>
              <Box component={"dd"} sx={{ m: 0 }}>
                <MarkdownRenderer markdown={term.description} />
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

/**
 * The Stats and condition meters panel (#726): each stat and each
 * condition meter the loaded ruleset has, by label and description, as
 * the Rules page lists them.
 */
export function RulesetTermsPanel() {
  const headingId = useId();
  const stats = useStore((store) => store.rules.stats);
  const conditionMeters = useStore((store) => store.rules.conditionMeters);

  const statTerms = Object.entries(stats ?? {}).map(([key, stat]) => ({
    key,
    label: stat.label,
    description: stat.description,
  }));
  const meterTerms = Object.entries(conditionMeters ?? {}).map(
    ([key, meter]) => ({
      key,
      label: meter.label,
      description: meter.description,
    })
  );

  return (
    <RulesetPanel heading={"Stats and condition meters"} headingId={headingId}>
      <TermList title={"Stats"} terms={statTerms} />
      <Box sx={{ borderTop: 1, borderColor: "divider" }}>
        <TermList title={"Condition meters"} terms={meterTerms} />
      </Box>
    </RulesetPanel>
  );
}
