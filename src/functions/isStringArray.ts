/**
 * Whether a value is an array of strings, as image filenames and
 * tags are on a stored row. The one copy, for parsing rows whose
 * shape is checked field by field.
 */
export function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}
