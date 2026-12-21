export enum TokenKind {
  Character = "character",
  Npc = "npc",
  Party = "party",
}

/**
 * A marker on a location's hex map for one campaign: the character, NPC
 * or party it stands for, and the map cell (row and column) it stands
 * on. The party token's holder is the player assigned to move it.
 */
export interface Token {
  id: string;
  campaignId: string;
  locationId: string;
  kind: TokenKind;
  characterId?: string;
  npcId?: string;
  holderId?: string;
  row: number;
  col: number;
  createdDate: Date;
  updatedDate: Date;
}
