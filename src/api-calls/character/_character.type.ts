import { Nullable } from "api-calls/helpers.type";
import { Themes } from "providers/ThemeProvider/themes/theme.types";

export type StatsMap = Record<string, number>;

export enum InitiativeStatus {
  HasInitiative = "initiative",
  DoesNotHaveInitiative = "noInitiative",
  OutOfCombat = "outOfCombat",
}

export interface SpecialTrack {
  value: number;
  // Starforged only
  spentExperience?: { [index: number]: boolean };
  isLegacy?: boolean;
}

export interface CharacterDocument {
  uid: string;

  campaignId?: Nullable<string>;

  /**
   * The catalogue id of the ruleset this character plays by (#285). A
   * character in a campaign always carries that campaign's ruleset (the
   * database refuses a mismatch); a lone character defaults to classic
   * until the picker in #302 names one at creation.
   */
  rulesetId?: string;

  /**
   * Whether the character is the player's active character in its
   * campaign (#127): at most one per player per campaign. Retired
   * characters stay in the campaign as inactive. Always set: the column
   * is NOT NULL DEFAULT true and the mapper copies it.
   */
  isActive: boolean;

  // If the character is in a campaign, this ID will be ignored
  worldId?: Nullable<string>;

  name: string;
  stats: StatsMap;
  conditionMeters?: Record<string, number>; // Health, Sprit, Supply, etc.

  initiativeStatus?: InitiativeStatus;
  momentum: number;

  specialTracks?: Record<string, SpecialTrack>; // Bonds, Quests, Discoveries, etc.
  // Ironsworn only - starforged XP is stored on specialTracks
  experience?: {
    earned?: number;
    spent?: number;
  };

  debilities?: {
    [key: string]: boolean;
  };
  adds?: number;

  profileImage?: Nullable<{
    filename: string;
    position: {
      x: number;
      y: number;
    };
    scale: number;
  }>;

  expansionIds?: string[];
  customTracks?: {
    [trackName: string]: number;
  };

  theme?: Themes;
}
