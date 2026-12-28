/**
 * A lenient read of one named field of a payload (`name` by default, or
 * the `channel` a post draft named), for the states whose payload did
 * not pass the check (invalid, failed): the GM still sees which proposal
 * was refused, beside the problem (ticket #408's text-item cards; the
 * NPC and post-draft cards read through this same helper).
 */
export function refusedProposalName(
  payload: unknown,
  field: string = "name"
): string | null {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return null;
  }
  const value = (payload as Record<string, unknown>)[field];
  return typeof value === "string" && value.trim() ? value : null;
}
