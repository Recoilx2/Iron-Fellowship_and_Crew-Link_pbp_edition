/**
 * A stat roll's displayed action total: the total itself, or the cap with
 * `maximumLabel` when the total is above it -- "12 (Max)" on the roll card
 * and in the copied text, "12, the maximum" in a sentence.
 */
export function formatActionTotal(
  total: number,
  actionTotalCap: number,
  maximumLabel = " (Max)"
): string {
  return total > actionTotalCap
    ? `${actionTotalCap}${maximumLabel}`
    : `${total}`;
}
