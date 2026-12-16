import { TokenKind, type Token } from "api-calls/world/tokens/_token.type";
import { getColumnCountForRow } from "./mapDimensions";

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
