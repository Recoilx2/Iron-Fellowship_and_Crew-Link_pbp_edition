import type { CharacterDocument } from "api-calls/character/_character.type";
import { isActiveCampaignCharacter } from "functions/isActiveCampaignCharacter";

/** One row of the party panel (#345): an active campaign character. */
export interface PartyCharacter {
  id: string;
  name: string;
  stats: Record<string, number | undefined>;
}

/** One stat column of the party panel, taken from the rules store. */
export interface PartyStatColumn {
  key: string;
  label: string;
}

/**
 * The panel's columns follow the stats the campaign's ruleset puts in
 * the rules store (#284) -- never a lookup keyed by game system.
 */
export function getPartyStatColumns(
  ruleStats: Record<string, { label: string }> | undefined | null
): PartyStatColumn[] {
  if (!ruleStats) {
    return [];
  }
  return Object.keys(ruleStats).map((key) => ({
    key,
    label: ruleStats[key].label,
  }));
}

/**
 * The party is the campaign's active characters (#127): retired ones
 * stay off the panel and out of its highest-value maths.
 */
export function getActivePartyCharacters(
  characterMap: Record<string, CharacterDocument>
): PartyCharacter[] {
  return Object.entries(characterMap)
    .filter(([, character]) => isActiveCampaignCharacter(character))
    .map(([id, character]) => ({
      id,
      name: character.name,
      stats: character.stats ?? {},
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/**
 * Who holds the highest value in each stat -- the group-roll rule the
 * panel highlights (#345). Every tied character holds it; a missing
 * stat reads as 0, as everywhere else stats are read. An empty party
 * holds nothing.
 */
export function getHighestStatHolders(
  characters: readonly PartyCharacter[],
  statKeys: readonly string[]
): Map<string, Set<string>> {
  const holders = new Map<string, Set<string>>();
  for (const statKey of statKeys) {
    const heldBy = new Set<string>();
    if (characters.length > 0) {
      const highest = Math.max(
        ...characters.map((character) => character.stats[statKey] ?? 0)
      );
      for (const character of characters) {
        if ((character.stats[statKey] ?? 0) === highest) {
          heldBy.add(character.id);
        }
      }
    }
    holders.set(statKey, heldBy);
  }
  return holders;
}
