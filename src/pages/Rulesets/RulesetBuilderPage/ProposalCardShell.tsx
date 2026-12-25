import { Box, Chip, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import type { BuilderProposalState } from "api-calls/builder/_builder.type";

/**
 * The state one builder proposal card shows (#321, #379): whether
 * the proposal is pending, applied or dismissed (or was marked
 * invalid by the server's check), plus the problem to show -- for
 * an invalid proposal, the problem the server's check named; for a
 * pending one, the host's refusal from its latest Apply (or
 * Dismiss) attempt, shown while the proposal stays pending.
 * Shared by the ruleset and playset proposal cards.
 */
export interface ProposalCardState {
  status: BuilderProposalState;
  problem?: string;
}

/** One labelled preview field on a proposal card. */
export function ProposalCardField(props: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Box>
      <Typography variant={"caption"} color={"text.secondary"}>
        {props.label}
      </Typography>
      <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
        {props.children}
      </Typography>
    </Box>
  );
}

/**
 * The frame every builder proposal card renders in (#321, #379):
 * a section named "Builder proposal" headed by its eyebrow (what
 * kind of proposal this is) and, once the proposal has landed,
 * its Applied or Dismissed chip.
 */
export function ProposalCardShell(props: {
  eyebrow: string;
  state: ProposalCardState;
  children: ReactNode;
}) {
  const { eyebrow, state, children } = props;
  return (
    <Box
      component={"section"}
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1, mt: 1 }}
      aria-label={"Builder proposal"}
    >
      <Stack
        direction={"row"}
        spacing={1}
        alignItems={"center"}
        sx={{ flexWrap: "wrap" }}
      >
        <Typography
          variant={"caption"}
          color={"text.secondary"}
          sx={{ textTransform: "uppercase" }}
        >
          {eyebrow}
        </Typography>
        {state.status === "applied" && (
          <Chip size={"small"} label={"Applied"} />
        )}
        {state.status === "dismissed" && (
          <Chip size={"small"} label={"Dismissed"} />
        )}
      </Stack>
      {children}
    </Box>
  );
}
