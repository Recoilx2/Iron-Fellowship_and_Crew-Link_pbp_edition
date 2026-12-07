import { Datasworn } from "@datasworn-community/core";

/**
 * A truth option's sub-table rows, from the first oracle table it carries.
 * Datasworn took the old single `table` and made it an `oracles` dictionary;
 * the truth chooser still treats the first table as the option's choices.
 */
export function getTruthOptionSubTableRows(
  truthOption: Datasworn.TruthOption
): { text: string }[] {
  const table = Object.values(truthOption.oracles ?? {}).find(
    (oracle) => oracle.rows.length > 0
  );
  return table?.rows ?? [];
}
