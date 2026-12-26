/**
 * Whether a value is a record: an object that is neither null nor an
 * array (#525). The one copy, for parsing rows, manifests and files whose
 * shape is checked field by field.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
