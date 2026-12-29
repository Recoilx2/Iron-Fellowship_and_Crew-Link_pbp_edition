import { Alert, Box, Button, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getPlaysetRow } from "api-calls/playsets/getPlaysetRow";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { listPlaysetLocations } from "api-calls/playsets/listPlaysetLocations";
import { listPlaysetLore } from "api-calls/playsets/listPlaysetLore";
import { listPlaysetRandomTables } from "api-calls/playsets/playsetRandomTables";
import { listPlaysetPlotSteps } from "api-calls/playsets/playsetPlotSteps";
import { logError } from "functions/errorReference";
import { BuilderContentsRows } from "pages/Rulesets/RulesetBuilderPage/BuilderContentsRows";
import { constructPlaysetPath } from "../routes";

/**
 * The adventure builder's contents panel (#752): what the adventure
 * already holds, in plain words, beside the conversation -- each
 * kind (people, places, lore entries, random tables and plot steps)
 * with its count and its names to expand, and whether there is an
 * introduction. Read-only: nothing here edits the adventure; the
 * panel links to the adventure's page instead. It reads the
 * adventure's items on open and re-reads whenever the page bumps
 * `refreshToken` (after a proposal is applied in the conversation),
 * so a newly landed item appears here without a reload.
 */
export function AdventureContentsPanel(props: {
  playsetId: string;
  playsetName: string;
  /** Bump to re-read what the adventure holds. */
  refreshToken?: number;
}) {
  const { playsetId, playsetName, refreshToken } = props;
  const [sections, setSections] = useState<
    { heading: string; items: string[] }[]
  >([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      listPlaysetNPCs({ playsetId }),
      listPlaysetLocations({ playsetId }),
      listPlaysetLore({ playsetId }),
      listPlaysetRandomTables({ playsetId }),
      listPlaysetPlotSteps({ playsetId }),
      getPlaysetRow({ playsetId }),
    ])
      .then(([people, places, lore, tables, steps, row]) => {
        if (cancelled) {
          return;
        }
        setLoadFailed(false);
        setSections([
          {
            heading: "People",
            items: people.map((entry) => entry.npc.name),
          },
          {
            heading: "Places",
            items: places.map((entry) => entry.location.name),
          },
          {
            heading: "Lore entries",
            items: lore.map((entry) => entry.lore.name),
          },
          {
            heading: "Random tables",
            items: tables.map((table) => table.name),
          },
          {
            heading: "Plot steps",
            items: steps.map((step) => step.title),
          },
          {
            heading: "Introduction",
            items: row?.introduction.trim() ? [row.introduction] : [],
          },
        ]);
      })
      .catch((e) => {
        logError("AdventureContentsPanel", e);
        if (!cancelled) {
          setLoadFailed(true);
          setSections([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId, refreshToken]);

  return (
    <Box
      component={"section"}
      aria-label={"Adventure contents"}
      sx={{
        flex: "1 1 360px",
        maxWidth: 360,
        width: "100%",
        minWidth: 0,
      }}
    >
      <Typography variant={"h6"} component={"h2"}>
        Adventure contents
      </Typography>
      <Typography variant={"subtitle1"} sx={{ overflowWrap: "anywhere" }}>
        {playsetName}
      </Typography>
      <Box sx={{ mt: 1 }}>
        <Button
          component={Link}
          to={constructPlaysetPath(playsetId)}
          variant={"outlined"}
          sx={{ minHeight: 44 }}
        >
          {`Open ${playsetName}`}
        </Button>
      </Box>
      {loadFailed && (
        <Alert severity={"error"} sx={{ mt: 2 }}>
          Error loading adventure contents.
        </Alert>
      )}
      <Box sx={{ mt: 1 }}>
        <BuilderContentsRows sections={sections} />
      </Box>
    </Box>
  );
}
