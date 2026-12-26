import { applyDocumentUpdate } from "api-calls/applyDocumentUpdate";

/**
 * The one shared update-to-columns merge behind every world item's
 * `*UpdateToColumns` wrapper: apply the app-level update (dotted
 * field paths included) over the current row read by document field,
 * then keep only the columns the update touched. Wrappers supply the
 * row-by-field reading and the field-to-column map -- fields absent
 * from the map (NPC/location bonds and connections) stay excluded,
 * because players write those through the bond function instead.
 */
export function buildUpdateColumns(
  rowByDocumentField: Record<string, unknown>,
  update: Record<string, unknown>,
  fieldToColumn: Record<string, string>
): Record<string, unknown> {
  const merged = applyDocumentUpdate(rowByDocumentField, update);
  const touched = new Set(
    Object.keys(update).map((path) => path.split(".")[0])
  );
  const columns: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(fieldToColumn)) {
    if (touched.has(field)) {
      columns[column] = merged[field] ?? null;
    }
  }
  return columns;
}
