/**
 * Reads an unknown value as a plain record, or undefined when it is
 * anything else (a primitive, null, or an array). The one copy the
 * builder page's modules share, so the non-object fallback cannot
 * drift between the page, the conversation area and the proposal
 * card; callers that need an empty record fall back themselves
 * (`asRecord(value) ?? {}`).
 */
export function asRecord(
  value: unknown
): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
