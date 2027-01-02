/**
 * The outcome text a shipped move carries, read from the built-in ruleset
 * data at run time (spec #1389). A spec that names a shipped move's wording
 * would copy a published book into the repository and break whenever a
 * ruleset rewords it, so the strings a page must show come from the same
 * data the page is built from.
 */

/** The result names a move view and a roll post use, in their own order. */
export const OUTCOME_LABELS = ["Strong Hit", "Weak Hit", "Miss"] as const;
export type OutcomeLabel = (typeof OUTCOME_LABELS)[number];

const KEY_BY_LABEL: Record<OutcomeLabel, string> = {
  "Strong Hit": "strong_hit",
  "Weak Hit": "weak_hit",
  Miss: "miss",
};

/**
 * One stored outcome's opening sentence as the page shows it: Markdown
 * marks and links gone, and the "On a strong hit," lead-in left off, since
 * the page writes that as its own heading and emphasis. Enough to find the
 * outcome on screen without restating it.
 */
export function outcomePhrase(markdown: string): string {
  const paragraph = markdown.split("\n")[0];
  const plain = paragraph
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[_*]/g, "");
  const afterLeadIn = plain.slice(plain.indexOf(", ") + 2);
  return afterLeadIn.split(/\.(?:\s|$)/)[0].trim();
}

/** A shipped move's outcome phrases, by the result name the page shows. */
export function shippedOutcomePhrases(
  move: unknown,
): Record<OutcomeLabel, string> {
  const outcomes = (move as { outcomes?: Record<string, { text?: unknown }> })
    ?.outcomes;
  const phrases = {} as Record<OutcomeLabel, string>;
  for (const label of OUTCOME_LABELS) {
    const text = outcomes?.[KEY_BY_LABEL[label]]?.text;
    if (typeof text !== "string") {
      throw new Error(`e2e: the shipped move has no ${label} outcome text`);
    }
    const phrase = outcomePhrase(text);
    if (phrase.length < 10) {
      throw new Error(
        `e2e: the shipped move's ${label} text has no usable phrase`,
      );
    }
    phrases[label] = phrase;
  }
  return phrases;
}
