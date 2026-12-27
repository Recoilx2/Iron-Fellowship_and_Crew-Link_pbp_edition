/**
 * A lenient read of a payload's name, for the states whose payload did
 * not pass the check (invalid, failed): the GM still sees which proposal
 * was refused, beside the problem (ticket #408's text-item cards; the
 * NPC card reads its own copy inline).
 */
export function refusedProposalName(payload: unknown): string | null {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return null;
  }
  const name = (payload as Record<string, unknown>).name;
  return typeof name === "string" && name.trim() ? name : null;
}
