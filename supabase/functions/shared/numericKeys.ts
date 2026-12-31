/**
 * The numeric keys of a rows-of-columns record, in ascending order:
 * a stored hex map's outer keys are row indexes and its inner keys
 * are column indexes, both written as strings. One helper for the
 * place kind's document mapping (`placeKind.ts`) and the old playset
 * export upgrade (`playsetUpgrade.ts`), which both read that stored
 * shape. Pure and Node-importable like the rest of the shared folder.
 */
export function numericKeys(record: Record<string, unknown>): number[] {
  return Object.keys(record)
    .map((key) => Number.parseInt(key, 10))
    .filter((key) => Number.isFinite(key))
    .sort((a, b) => a - b);
}
