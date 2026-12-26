/**
 * The columns one input names under a field-to-column map; fields
 * left undefined stay unsent, null clears a nullable column. The one
 * shared copy behind every area's input mappers (playsets, worlds,
 * random tables), so the areas cannot drift (#390 review).
 */
export function definedColumns(
  input: Record<string, unknown>,
  fieldToColumn: Record<string, string>
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(fieldToColumn)) {
    const value = input[field];
    if (value !== undefined) {
      columns[column] = value;
    }
  }
  return columns;
}
