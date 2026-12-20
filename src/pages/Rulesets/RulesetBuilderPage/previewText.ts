/**
 * The small text readings the builder page's previews share (#322):
 * a non-empty string out of unknown data, and a JSON-shaped value
 * shown as text. One copy, so the proposal card and the ruleset
 * view cannot drift apart on what they show.
 */
export function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "(not set)";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}
