import { Box, Tab, Tabs } from "@mui/material";
import { useId, useState } from "react";
import { MovesSection } from "components/features/charactersAndCampaigns/MovesSection";
import { OracleSection } from "components/features/charactersAndCampaigns/OracleSection";
import { useStore } from "stores/store";
import { RulesetPanel } from "./RulesetPanel";
import { RulesetAssets } from "./RulesetAssets";
import { useAssetCollections } from "./useAssetCollections";

type TabKey = "moves" | "oracles" | "assets";

/**
 * The tabbed panel (#726): the ruleset's moves under their category
 * headings, its oracle tables under their collections and its assets
 * under theirs, each tab with its count. The displays are the Rules
 * page's own and read the rules store, which the page has loaded with
 * this ruleset; in reference mode nothing in them rolls or saves.
 */
export function RulesetContentTabs() {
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
        {tab === "moves" && <MovesSection shouldExpandLocally />}
        {tab === "oracles" && <OracleSection />}
        {tab === "assets" && <RulesetAssets />}
      </Box>
    </RulesetPanel>
  );
}
