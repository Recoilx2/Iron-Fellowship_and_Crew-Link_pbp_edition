/**
 * Shared message/filter helpers for the GM assistant's test seams
 * (ticket #415): `testHarness.ts` (vitest) and the real-model probe
 * (plain Node under an owner-approved paid run) both need the text of a
 * message's content and the meaning of a PostgREST filter, and neither
 * can import the other's module — the harness imports vitest, the probe
 * must load under plain Node. This module imports nothing, so both can.
 * One copy of the semantics, kept in step by construction.
 */

/** The text of a message's content, plain or split into parts. */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (part): part is { type: string; text?: unknown } =>
        !!part && typeof part === "object" && part.type === "text",
    )
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
}

/**
 * Whether one row value satisfies one PostgREST filter (`eq`, `neq`,
 * `ilike`, `in`), as the fake databases answer them. An operator the
 * fake cannot answer is an error, never a silent pass.
 */
export function matchesPostgrestFilter(value: unknown, filter: string): boolean {
  const dot = filter.indexOf(".");
  const operator = filter.slice(0, dot);
  const operand = filter.slice(dot + 1);
  const text = value === null || value === undefined ? "" : String(value);
  if (operator === "eq") return text === operand;
  if (operator === "neq") return text !== operand;
  if (operator === "ilike") {
    return text.toLowerCase().includes(operand.replace(/\*/g, "").toLowerCase());
  }
  if (operator === "in") {
    return operand
      .replace(/^\(|\)$/g, "")
      .split(",")
      .map((entry) => entry.trim())
      .includes(text);
  }
  throw new Error(
    `fake database: unsupported filter "${filter}"`,
  );
}
