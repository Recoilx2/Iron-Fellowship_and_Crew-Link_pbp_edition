import { TokenKind, type Token } from "api-calls/world/tokens/_token.type";
import { getColumnCountForRow } from "./mapDimensions";

/**
 * The party token's holder while they are still a campaign member:
 * the named holder when `memberIds` (the campaign's current roster)
 * still includes them, else undefined — a holder who left counts as
 * unassigned, here as in the database. A token that is not a held
 * party token has no effective holder.
 */
export function effectivePartyHolderId(
  token: Token,
  memberIds: readonly string[] | undefined
): string | undefined {
  if (token.kind !== TokenKind.Party || !token.holderId) {
    return undefined;
  }
  return memberIds?.includes(token.holderId) ? token.holderId : undefined;
}

/**
 * Groups a location's tokens by map cell (`row-col`), naming each with
 * its character's or NPC's name from `tokenNames` (keyed by the subject's
 * id); a party token, which stands for the whole group, is named
 * "Party", with its holder's name from `tokenNames` (keyed by the
 * holder's user id) appended when the caller knows one — a holder with
 * no name there (unassigned, or no longer a campaign member) stays
 * plain "Party". A token on a cell a map resize removed (outside the
 * current rows, or past the short odd rows) is not drawn.
 */
export function groupTokensByCell(
  tokens: Token[],
  tokenNames: Record<string, string>,
  rows: number,
  cols: number
): Map<string, { tokenId: string; name: string }[]> {
  const tokensByCell = new Map<
    string,
    { tokenId: string; name: string }[]
  >();
  for (const token of tokens) {
    if (
      token.row < 0 ||
      token.row >= rows ||
      token.col < 0 ||
      token.col >= getColumnCountForRow(cols, token.row)
    ) {
      continue;
    }
    const key = `${token.row}-${token.col}`;
    const subjectId = token.characterId ?? token.npcId;
    const holderName =
      token.kind === TokenKind.Party && token.holderId
        ? tokenNames[token.holderId]
        : undefined;
    const name =
      token.kind === TokenKind.Party
        ? holderName
          ? `Party (${holderName})`
          : "Party"
        : subjectId
          ? tokenNames[subjectId] ?? "Token"
          : "Token";
    tokensByCell.set(key, [
      ...(tokensByCell.get(key) ?? []),
      { tokenId: token.id, name },
    ]);
  }
  return tokensByCell;
}
