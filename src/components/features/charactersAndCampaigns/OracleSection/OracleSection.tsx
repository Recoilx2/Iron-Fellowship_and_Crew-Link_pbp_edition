import type { Datasworn } from "@datasworn-community/core";
import { Box, Input, InputAdornment, List, Typography } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import { useFilterOracles } from "./useFilterOracles";
import { EmptyState } from "components/shared/EmptyState";
import { OracleCollection } from "./OracleCollection";
import { AskTheOracleButtons } from "./AskTheOracleButtons";
import { useReferenceMode } from "hooks/useReferenceMode";

export interface OraclesSectionProps {
  actionIsHide?: boolean
  /** Edits an oracle table by hand; each table row shows its Edit button only when given. */
  onEditOracleTable?: (table: Datasworn.OracleRollableTable) => void;
  /** Removes an oracle table; each table row shows its Remove button only when given. */
  onRemoveOracleTable?: (table: Datasworn.OracleRollableTable) => void;
}

export function OracleSection(props: OraclesSectionProps) {
  const { actionIsHide = false, onEditOracleTable, onRemoveOracleTable } = props;
  const isReferenceMode = useReferenceMode();

  const {
    oracleCollections,
    setSearch,
    oracles,
    visibleOracleCollectionIds,
    visibleOracleIds,
    isSearchActive,
    isEmpty,
    rootOracles,
    enhancesCollections,
  } = useFilterOracles();

  return (
    <>
      {!actionIsHide && (
        <Box
          color={(theme) => theme.palette.darkGrey.contrastText}
          bgcolor={(theme) => theme.palette.darkGrey.dark}
          borderBottom={(theme) => `1px solid ${theme.palette.darkGrey.dark}`}
        >
          {!isReferenceMode && (
            <Box
              color={(theme) => theme.palette.darkGrey.contrastText}
              bgcolor={(theme) => theme.palette.darkGrey.dark}
              borderBottom={(theme) => `1px solid ${theme.palette.darkGrey.dark}`}
            >
              <Typography
                variant={"body2"}
                component={"div"}
                textAlign={"center"}
                fontFamily={(theme) => theme.fontFamilyTitle}
              >
                Ask the Oracle
              </Typography>
              <AskTheOracleButtons />
            </Box>
          )}
          <Input
            fullWidth
            startAdornment={
              <InputAdornment position={"start"}>
                <SearchIcon
                  sx={(theme) => ({ color: theme.palette.grey[300] })}
                />
              </InputAdornment>
            }
            inputProps={{ "aria-label": "Filter Oracles" }}
            placeholder={"Filter Oracles"}
            onChange={(evt) => setSearch(evt.currentTarget.value)}
            color={"primary"}
            sx={(theme) => ({
              backgroundColor: theme.palette.darkGrey.main,
              color: "#fff",
              px: 2,
              borderBottomColor: theme.palette.darkGrey.light,
            })}
          />
        </Box>
      )}
      {!isEmpty ? (
        <List
          sx={(theme) => ({
            overflow: "auto",
            flexGrow: 1,
            py: 0,
            scrollbarColor: `${theme.palette.divider} rgba(0, 0, 0, 0)`,
            scrollbarWidth: "thin",
          })}
        >
          {rootOracles.map((collectionId) => (
            <OracleCollection
              key={collectionId}
              collectionId={collectionId}
              collections={oracleCollections}
              oracles={oracles}
              forceOpen={isSearchActive}
              visibleCollections={visibleOracleCollectionIds}
              visibleOracles={visibleOracleIds}
              enhancesCollections={enhancesCollections}
              actionIsHide={actionIsHide}
              onEditOracleTable={onEditOracleTable}
              onRemoveOracleTable={onRemoveOracleTable}
            />
          ))}
        </List>
      ) : (
        <Box
          sx={{
            overflow: "auto",
            flexGrow: 1,
          }}
        >
          <EmptyState message={"No Oracles Found"} sx={{ pb: 2 }} />
        </Box>
      )}
    </>
  );
}
