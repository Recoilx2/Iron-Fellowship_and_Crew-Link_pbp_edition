/**
 * The one faithful copy of `proposalAlreadyApplied` the GM assistant
 * suites' module mocks share (#1239): an error saying the proposal was
 * already applied, the refusal another tab's apply produces.
 */
export function proposalAlreadyApplied(error: unknown): boolean {
  return error instanceof Error && /already been applied/i.test(error.message);
}
