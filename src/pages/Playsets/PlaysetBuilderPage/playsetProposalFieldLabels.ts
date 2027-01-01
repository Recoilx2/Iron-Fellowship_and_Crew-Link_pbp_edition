/**
 * The GM details field labels for one playset proposal kind, in
 * reading order (#379, #381): the one mapping the proposal card's
 * preview and the edit form both render, so a renamed field stays
 * named the same in each.
 */
export const PLAYSET_NPC_GM_LABELS: Array<[string, string]> = [
  ["goal", "Goal"],
  ["role", "Role"],
  ["descriptor", "Descriptor"],
  ["disposition", "Disposition"],
  ["activity", "Activity"],
  ["firstLook", "First look"],
  ["revealedAspect", "Revealed aspect"],
];

export const PLAYSET_LOCATION_GM_LABELS: Array<[string, string]> = [
  ["descriptor", "Descriptor"],
  ["trouble", "Trouble"],
  ["locationFeatures", "Location features"],
];

/**
 * The "Label: value" lines for one stored GM details row, in the
 * order of `labels`, skipping empty fields. The stored row names each
 * field in snake case (`first_look`), the proposal in camel case
 * (`firstLook`), so the playset page reads its NPC and location GM
 * details through the same labels the proposal card and edit form do.
 */
export function gmDetailLines(
  labels: Array<[string, string]>,
  row: object | undefined
): string[] {
  const values = storedGMDetailValues(labels, row);
  const lines: string[] = [];
  for (const [field, label] of labels) {
    const value = values[field];
    if (value) {
      lines.push(`${label}: ${value}`);
    }
  }
  return lines;
}

/**
 * One stored GM details row back as proposal fields (#743): the
 * camel-case field each label names, with its stored snake-case
 * column's value, skipping empties -- the reverse of the lines
 * above, so a hand edit opens with the GM details the page shows.
 */
export function storedGMDetailValues(
  labels: Array<[string, string]>,
  row: object | undefined
): Record<string, string> {
  const values: Record<string, string> = {};
  if (!row) {
    return values;
  }
  const columns = row as Record<string, unknown>;
  for (const [field] of labels) {
    const value = columns[field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)];
    if (typeof value === "string" && value.length > 0) {
      values[field] = value;
    }
  }
  return values;
}
