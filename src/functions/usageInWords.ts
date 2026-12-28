/** Some rows of a usage list by name, and how many more are left unnamed. */
export interface UsageNames {
  named: { name: string }[];
  others: number;
}

/** What a ruleset's usage read holds: the campaigns and the characters on it. */
export interface UsageInWordsInput {
  campaigns: UsageNames;
  characters: UsageNames;
}

/**
 * Names first, then the rest counted: "Saltmere sessions, Lantern Hill
 * and 2 other campaigns", "Mara and 1 other character". Null when there
 * are no names and no others. The shared wording for every place that
 * says who uses a ruleset: the usage notice, Delete's refusal and,
 * later, the Remove confirmations.
 */
export function namesInWords(
  names: string[],
  others: number,
  noun: string
): string | null {
  const parts = [...names];
  if (others > 0) {
    parts.push(`${others} other ${others === 1 ? noun : `${noun}s`}`);
  }
  if (parts.length === 0) {
    return null;
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The campaigns of a usage list in words, or null for none. */
export function campaignsUsedInWords(usage: UsageInWordsInput): string | null {
  return namesInWords(
    usage.campaigns.named.map((row) => row.name),
    usage.campaigns.others,
    "campaign"
  );
}

/** The characters of a usage list in words, or null for none. */
export function charactersUsedInWords(usage: UsageInWordsInput): string | null {
  return namesInWords(
    usage.characters.named.map((row) => row.name),
    usage.characters.others,
    "character"
  );
}

/** Whether any campaign or character, named or not, is in the usage list. */
export function isUsed(usage: UsageInWordsInput): boolean {
  return (
    usage.campaigns.named.length +
      usage.campaigns.others +
      usage.characters.named.length +
      usage.characters.others >
    0
  );
}

function countOf(list: UsageNames): number {
  return list.named.length + list.others;
}

/**
 * Who uses a ruleset, as sentences a refusal can show: "Saltmere
 * sessions and 2 other campaigns use this ruleset." and "Mara and 1 other
 * character also use it." The verb agrees with a single user ("Mara
 * uses this ruleset."). Empty when nothing uses it.
 */
export function usageSentences(usage: UsageInWordsInput): string[] {
  const sentences: string[] = [];
  const campaigns = campaignsUsedInWords(usage);
  const characters = charactersUsedInWords(usage);
  if (campaigns) {
    const verb = countOf(usage.campaigns) === 1 ? "uses" : "use";
    sentences.push(`${campaigns} ${verb} this ruleset.`);
  }
  if (characters) {
    const verb = countOf(usage.characters) === 1 ? "uses" : "use";
    sentences.push(
      campaigns
        ? `${characters} also ${verb} it.`
        : `${characters} ${verb} this ruleset.`
    );
  }
  return sentences;
}

/**
 * Who holds one asset, as sentences a refusal can show: "Mara holds
 * Hawk." and "Saltmere sessions holds Hawk." The verb agrees with a
 * single holder ("Mara and 1 other character hold Hawk."). Empty when
 * nobody holds it. The asset ticket (#739) refuses a held asset's
 * removal with these, naming the holders through the shared usage list.
 */
export function assetHolderSentences(
  usage: UsageInWordsInput,
  assetName: string
): string[] {
  const sentences: string[] = [];
  const campaigns = campaignsUsedInWords(usage);
  const characters = charactersUsedInWords(usage);
  if (campaigns) {
    const verb = countOf(usage.campaigns) === 1 ? "holds" : "hold";
    sentences.push(`${campaigns} ${verb} ${assetName}.`);
  }
  if (characters) {
    const verb = countOf(usage.characters) === 1 ? "holds" : "hold";
    sentences.push(
      campaigns
        ? `${characters} also ${verb} ${assetName}.`
        : `${characters} ${verb} ${assetName}.`
    );
  }
  return sentences;
}
