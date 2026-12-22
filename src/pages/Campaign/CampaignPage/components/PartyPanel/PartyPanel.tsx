import {
  Box,
  Card,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { SectionHeading } from "components/shared/SectionHeading";
import { useStore } from "stores/store";
import {
  getActivePartyCharacters,
  getHighestStatHolders,
  getPartyStatColumns,
} from "./partyStats";

/**
 * The party panel (#345): the campaign's active characters and their
 * stats, highest value in each stat highlighted so the table knows who
 * should make a group roll. Read-only -- it never rolls.
 *
 * Columns come from the rules store's stats (#284), the rows from the
 * campaign's characters. Composed into the campaign page's sidebar
 * beside (never inside) the shared moves-and-oracles sidebar, so it
 * shows for every campaign type, solo and guided-player views included.
 */
export function PartyPanel() {
  const ruleStats = useStore((store) => store.rules.stats);
  const characterMap = useStore(
    (store) =>
      store.campaigns.currentCampaign.characters.characterMap ?? {}
  );

  const columns = getPartyStatColumns(ruleStats);
  const party = getActivePartyCharacters(characterMap);
  const holders = getHighestStatHolders(
    party,
    columns.map((column) => column.key)
  );

  return (
    <Card
      variant={"outlined"}
      component={"section"}
      aria-label={"Party"}
      data-testid={"party-panel"}
      sx={{
        // Shrinkable with an internal scroll (below) so a long party
        // list scrolls inside the panel instead of pushing the moves
        // and oracles below it out of the clipped sidebar.
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        minWidth: 250,
      }}
    >
      <SectionHeading label={"Party"} headingComponent={"h3"} />
      {party.length === 0 ? (
        <Typography
          variant={"body2"}
          color={"text.secondary"}
          sx={{ px: 2, py: 1.5 }}
        >
          No active characters
        </Typography>
      ) : (
        <Box sx={{ overflowY: "auto", minHeight: 0, flexGrow: 1 }}>
          <Table size={"small"} aria-label={"Party stats"}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ py: 0.75, px: 1 }}>Character</TableCell>
                {columns.map((column) => (
                  <TableCell
                    key={column.key}
                    align={"center"}
                    sx={{ py: 0.75, px: 0.75 }}
                  >
                    {column.label}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {party.map((character) => (
                <TableRow key={character.id}>
                  <TableCell
                    component={"th"}
                    scope={"row"}
                    sx={{ py: 0.75, px: 1, fontWeight: 600 }}
                  >
                    {character.name}
                  </TableCell>
                  {columns.map((column) => {
                    const value = character.stats[column.key] ?? 0;
                    const isHighest =
                      holders.get(column.key)?.has(character.id) ?? false;
                    return (
                      <TableCell
                        key={column.key}
                        align={"center"}
                        data-testid={`party-cell-${character.id}-${column.key}`}
                        data-highest={isHighest ? "true" : undefined}
                        sx={[
                          { py: 0.75, px: 0.75 },
                          isHighest
                            ? (theme) => ({
                                backgroundColor: theme.palette.primary.main,
                                color: theme.palette.primary.contrastText,
                                fontWeight: 700,
                              })
                            : {},
                        ]}
                      >
                        {value}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
    </Card>
  );
}
