import type { PlaysetRandomTableTableRow } from "api-calls/playsets/_getRef";
import type { PlaysetRandomTableProposal } from "../../../../supabase/functions/shared/playsetProposals";

/**
 * The proposal a random table row opens its hand edit with (#745):
 * its name, its die (a stored null -- the default d100 -- opens
 * with no die size set, as the builder's own tables may) and its
 * rows in their stored order. An edit changes only the fields the
 * form shows, so the table stays as it is otherwise.
 */
export function randomTableProposalOf(
  view: PlaysetRandomTableTableRow
): PlaysetRandomTableProposal {
  const proposal: PlaysetRandomTableProposal = {
    kind: "random-table",
    name: view.name,
    rows: view.rows.map((row) => ({
      low: row.low,
      high: row.high,
      result: row.result,
    })),
  };
  if (view.die_size !== null) {
    proposal.dieSize = view.die_size;
  }
  return proposal;
}
