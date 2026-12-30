import { Box, Button, Tab, Tabs } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useId, useState } from "react";
import type { Datasworn } from "@datasworn-community/core";
import { MovesSection } from "components/features/charactersAndCampaigns/MovesSection";
import { OracleSection } from "components/features/charactersAndCampaigns/OracleSection";
import { useStore } from "stores/store";
import { RulesetPanel } from "./RulesetPanel";
import { RulesetAssets } from "./RulesetAssets";
import { useAssetCollections } from "./useAssetCollections";

type TabKey = "moves" | "oracles" | "assets";

export interface RulesetContentTabsProps {
  /** The creator adds a move by hand (#737); the Moves tab's main action. */
  onAddMove?: () => void;
  /** Edits a move by hand; given only for the creator. */
  onEditMove?: (move: Datasworn.Move) => void;
  /** Removes a move; given only for the creator. */
  onRemoveMove?: (move: Datasworn.Move) => void;
  /** The creator adds an oracle table by hand (#738); the Oracle tables tab's main action. */
  onAddOracleTable?: () => void;
  /** Edits an oracle table by hand; given only for the creator. */
  onEditOracleTable?: (table: Datasworn.OracleRollableTable) => void;
  /** Removes an oracle table; given only for the creator. */
  onRemoveOracleTable?: (table: Datasworn.OracleRollableTable) => void;
  /** The creator adds an asset by hand (#739); the Assets tab's main action. */
  onAddAsset?: () => void;
  /** Edits an asset by hand; given only for the creator. */
  onEditAsset?: (asset: Datasworn.Asset) => void;
  /** Removes an asset; given only for the creator. */
  onRemoveAsset?: (asset: Datasworn.Asset) => void;
  /** The ruleset's retired asset ids (#772), listed apart on the Assets tab. */
  retiredAssetIds?: string[];
  /** Restores a retired asset; given only for the creator (#772). */
  onRestoreAsset?: (asset: Datasworn.Asset) => void;
  /** The asset being restored, if any (#772). */
  restoringAssetId?: string | null;
  /** Why a restore was refused, shown under Retired (#772). */
  restoreError?: string;
}

/**
 * The tabbed panel (#726): the ruleset's moves under their category
 * headings, its oracle tables under their collections and its assets
 * under theirs, each tab with its count. The displays are the Rules
 * page's own and read the rules store, which the page has loaded with
 * this ruleset; in reference mode nothing in them rolls or saves. For
 * the creator the Moves tab carries Add move, the page's main action
 * there, and each move row its Edit and Remove buttons (#737); the
 * Oracle tables tab likewise carries Add oracle table and each table
 * row its Edit and Remove buttons (#738); the Assets tab likewise
 * carries Add asset and each asset card its Edit and Remove buttons
 * (#739).
 */
export function RulesetContentTabs(props: RulesetContentTabsProps) {
  const {
    onAddMove,
    onEditMove,
    onRemoveMove,
    onAddOracleTable,
    onEditOracleTable,
    onRemoveOracleTable,
    onAddAsset,
    onEditAsset,
    onRemoveAsset,
    retiredAssetIds,
    onRestoreAsset,
    restoringAssetId,
    restoreError,
  } = props;
  const idBase = useId();
  const [tab, setTab] = useState<TabKey>("moves");

  const moveMap = useStore((store) => store.rules.moveMaps.moveMap);
  const oracleRollableMap = useStore(
    (store) => store.rules.oracleMaps.oracleRollableMap
  );
  const assetCollections = useAssetCollections();

  const counts: Record<TabKey, number> = {
    moves: Object.keys(moveMap ?? {}).length,
    oracles: Object.keys(oracleRollableMap ?? {}).length,
    assets: assetCollections.reduce(
      (total, collection) => total + collection.assetIds.length,
      0
    ),
  };
  const tabs: { key: TabKey; label: string }[] = [
    { key: "moves", label: "Moves" },
    { key: "oracles", label: "Oracle tables" },
    { key: "assets", label: "Assets" },
  ];

  return (
    <RulesetPanel>
      <Tabs
        value={tab}
        onChange={(_evt, next: TabKey) => setTab(next)}
        variant={"fullWidth"}
        aria-label={"Ruleset content"}
        sx={{ borderBottom: 1, borderColor: "divider" }}
      >
        {tabs.map(({ key, label }) => (
          <Tab
            key={key}
            value={key}
            label={`${label} (${counts[key]})`}
            id={`${idBase}-${key}-tab`}
            aria-controls={`${idBase}-${key}-panel`}
            sx={{ minWidth: 0 }}
          />
        ))}
      </Tabs>
      <Box
        role={"tabpanel"}
        id={`${idBase}-${tab}-panel`}
        aria-labelledby={`${idBase}-${tab}-tab`}
      >
        {tab === "moves" && (
          <>
            {onAddMove ? (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 2,
                  px: 2,
                  py: 1.5,
                }}
              >
                <Box
                  sx={(theme) => ({
                    ...theme.typography.body2,
                    color: "text.secondary",
                  })}
                >
                  Moves you can change
                </Box>
                <Button
                  variant={"contained"}
                  color={"primary"}
                  startIcon={<AddIcon />}
                  onClick={onAddMove}
                  sx={{ minHeight: 44, flexShrink: 0 }}
                >
                  Add move
                </Button>
              </Box>
            ) : null}
            <MovesSection
              shouldExpandLocally
              onEditMove={onEditMove}
              onRemoveMove={onRemoveMove}
            />
          </>
        )}
        {tab === "oracles" && (
          <>
            {onAddOracleTable ? (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 2,
                  px: 2,
                  py: 1.5,
                }}
              >
                <Box
                  sx={(theme) => ({
                    ...theme.typography.body2,
                    color: "text.secondary",
                  })}
                >
                  Oracle tables you can change
                </Box>
                <Button
                  variant={"contained"}
                  color={"primary"}
                  startIcon={<AddIcon />}
                  onClick={onAddOracleTable}
                  sx={{ minHeight: 44, flexShrink: 0 }}
                >
                  Add oracle table
                </Button>
              </Box>
            ) : null}
            <OracleSection
              onEditOracleTable={onEditOracleTable}
              onRemoveOracleTable={onRemoveOracleTable}
            />
          </>
        )}
        {tab === "assets" && (
          <>
            {onAddAsset ? (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 2,
                  px: 2,
                  py: 1.5,
                }}
              >
                <Box
                  sx={(theme) => ({
                    ...theme.typography.body2,
                    color: "text.secondary",
                  })}
                >
                  Assets you can change
                </Box>
                <Button
                  variant={"contained"}
                  color={"primary"}
                  startIcon={<AddIcon />}
                  onClick={onAddAsset}
                  sx={{ minHeight: 44, flexShrink: 0 }}
                >
                  Add asset
                </Button>
              </Box>
            ) : null}
            <RulesetAssets
              onEditAsset={onEditAsset}
              onRemoveAsset={onRemoveAsset}
              retiredAssetIds={retiredAssetIds}
              onRestoreAsset={onRestoreAsset}
              restoringAssetId={restoringAssetId}
              restoreError={restoreError}
            />
          </>
        )}
      </Box>
    </RulesetPanel>
  );
}
