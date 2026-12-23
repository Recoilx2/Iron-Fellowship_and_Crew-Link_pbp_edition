import { Themes } from "providers/ThemeProvider/themes/theme.types";
import { LegacyTrack } from "types/LegacyTrack.type";
import type { ContentFilterSelection } from "functions/contentFilter";

export enum CampaignType {
  Solo = "solo",
  Coop = "co-op",
  Guided = "guided",
}

/**
 * A campaign's content filter (#374): at most one built-in preset id
 * and/or rule lines, empty by default. It hides matching ruleset
 * content from pickers only; content a character already has is never
 * filtered (decision #396).
 */
export type CampaignContentFilter = ContentFilterSelection;

export interface CampaignDocument {
  name: string;
  users: string[];
  characters: { uid: string; characterId: string }[];
  gmIds?: string[];
  worldId?: string;
  expansionIds?: string[];
  hiddenAssetIds?: string[];
  hiddenOracleIds?: string[];
  customTracks?: Record<string, number>;
  conditionMeters?: Record<string, number>;
  specialTracks?: Record<string, LegacyTrack>;
  type?: CampaignType;
  theme?: Themes;
  /** The catalogue id of the ruleset this campaign plays by; fixed at creation. */
  rulesetId?: string;
  /** Whether players may move tokens; on by default, GMs switch it (#387). */
  playersMoveTokens?: boolean;
  /** The content filter hiding ruleset content from this campaign's pickers (#374). */
  contentFilter?: CampaignContentFilter;
}
