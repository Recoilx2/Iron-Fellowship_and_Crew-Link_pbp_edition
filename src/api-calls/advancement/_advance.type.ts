/** One advance a character made along a ruleset's path (#1389). */
export interface CharacterAdvance {
  id: string;
  characterId: string;
  /** The Datasworn id and name of the asset advanced into. */
  assetId: string;
  assetName: string;
  /** The stored asset row it added, and the rows it marked completed. */
  newRowId: string | null;
  fromRowIds: string[];
  xp: number;
  createdAt: string;
}
