/**
 * Whether a value is a number or null (#390). The one copy, for
 * parsing rows whose nullable number fields are checked field by
 * field.
 */
export function isNumberOrNull(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}
