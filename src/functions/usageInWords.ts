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

/** The usage lists that name anybody, campaigns first, in words with their counts. */
function namedGroups(
  usage: UsageInWordsInput
): { words: string; count: number }[] {
  const campaigns = campaignsUsedInWords(usage);
  const characters = charactersUsedInWords(usage);
  const groups: { words: string; count: number }[] = [];
  if (campaigns) {
    groups.push({ words: campaigns, count: countOf(usage.campaigns) });
  }
  if (characters) {
    groups.push({ words: characters, count: countOf(usage.characters) });
  }
  return groups;
}

/**
 * Who uses a ruleset, as sentences a refusal can show: "Saltmere
 * sessions and 2 other campaigns use this ruleset." and "Mara and 1 other
 * character also use it." The verb agrees with a single user ("Mara
 * uses this ruleset."). Empty when nothing uses it.
 */
export function usageSentences(usage: UsageInWordsInput): string[] {
  return namedGroups(usage).map((group, index) => {
    const verb = group.count === 1 ? "uses" : "use";
    return index === 0
      ? `${group.words} ${verb} this ruleset.`
      : `${group.words} also ${verb} it.`;
  });
}

/**
 * Who holds one asset, as sentences a refusal can show: "Mara holds
 * Hawk." and "Saltmere sessions holds Hawk." The verb agrees with a
 * single holder ("Mara and 1 other character hold Hawk."). Empty when
 * nobody holds it. The ruleset page's asset removal (#739, turned into
 * a retire for held assets by #772) names the holders with these,
 * through the shared usage list.
 */
export function assetHolderSentences(
  usage: UsageInWordsInput,
  assetName: string
): string[] {
  return namedGroups(usage).map((group, index) => {
    const verb = group.count === 1 ? "holds" : "hold";
    return index === 0
      ? `${group.words} ${verb} ${assetName}.`
      : `${group.words} also ${verb} ${assetName}.`;
  });
}
