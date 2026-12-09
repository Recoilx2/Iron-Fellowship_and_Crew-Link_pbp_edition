import { Alert, Box, Button, LinearProgress, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { list as listRulesets } from "data/rulesetCatalogue";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import { deleteRuleset } from "api-calls/rulesets/deleteRuleset";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";

const SOURCE_LABELS: Record<RulesetCatalogueEntry["source"], string> = {
  "built-in": "Built-in",
  mounted: "Config file",
  user: "User ruleset",
};

/**
 * Every ruleset this server offers (#288): its name and where it came from.
 * A user ruleset names the user who made it, or marks an orphaned one
 * "creator removed" when their account is gone (#305). Only the user who
 * made a ruleset sees its delete action; deleting one a campaign or
 * character still uses is refused and the page says so, while any other
 * failure takes the usual generic message.
 */
export function RulesetsPage() {
  const uid = useStore((store) => store.auth.uid);
  const userMap = useStore((store) => store.users.userMap);
  const loadUserDocuments = useStore(
    (store) => store.users.loadUserDocuments
  );

  const [entries, setEntries] = useState<RulesetCatalogueEntry[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [inUseRulesetId, setInUseRulesetId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listRulesets()
      .then((loaded) => {
        if (!cancelled) {
          setEntries(loaded);
        }
      })
      .catch((e) => {
        logError("RulesetsPage", e);
        if (!cancelled) {
          setLoadFailed(true);
          setEntries([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!entries) {
      return;
    }
    const creatorIds = entries
      .map((entry) => entry.creator)
      .filter((creator): creator is string => creator !== null);
    if (creatorIds.length > 0) {
      loadUserDocuments(creatorIds);
    }
  }, [entries, loadUserDocuments]);

  const sourceLabel = (entry: RulesetCatalogueEntry): string => {
    if (entry.source !== "user") {
      return SOURCE_LABELS[entry.source];
    }
    if (entry.creator === null) {
      return "User ruleset · creator removed";
    }
    const creatorName = userMap[entry.creator]?.doc?.displayName;
    return creatorName ? `User ruleset by ${creatorName}` : "User ruleset";
  };

  const handleDelete = (entry: RulesetCatalogueEntry) => {
    setInUseRulesetId(null);
    setDeletingId(entry.id);
    deleteRuleset({ rulesetId: entry.id })
      .then((result) => {
        if (result === "in-use") {
          setInUseRulesetId(entry.id);
          return;
        }
        setEntries((current) =>
          current ? current.filter((candidate) => candidate.id !== entry.id) : current
        );
      })
      .catch(() => {
        // deleteRuleset already showed the generic failure message.
      })
      .finally(() => {
        setDeletingId(null);
      });
  };

  if (entries === null) {
    return (
      <LinearProgress
        sx={{
          width: "100vw",
          position: "absolute",
          left: 0,
          marginTop: -3,
        }}
      />
    );
  }

  return (
    <>
      <Head title={"Rulesets"} />
      <PageHeader label={"Rulesets"} />
      <PageContent isPaper>
        {loadFailed && <Alert severity={"error"}>Error loading your rulesets.</Alert>}
        {inUseRulesetId && (
          <Alert severity={"warning"} sx={{ mb: 2 }}>
            This ruleset is in use by a campaign or character
          </Alert>
        )}
        {entries.length === 0 && !loadFailed ? (
          <Typography color={"text.secondary"} sx={{ pt: 2, px: { xs: 2, sm: 0 } }}>
            No rulesets found.
          </Typography>
        ) : entries.length === 0 ? null : (
          <Box component={"ul"} sx={{ listStyle: "none", m: 0, p: 0 }}>
            {entries.map((entry) => (
              <Box
                component={"li"}
                key={entry.id}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 2,
                  py: 1.5,
                  px: { xs: 2, sm: 0 },
                }}
              >
                <Stack>
                  <Typography variant={"subtitle1"} component={"h2"}>
                    {entry.name}
                  </Typography>
                  <Typography variant={"body2"} color={"text.secondary"}>
                    {sourceLabel(entry)}
                  </Typography>
                </Stack>
                {entry.creator !== null && entry.creator === uid && (
                  <Button
                    variant={"outlined"}
                    color={"error"}
                    aria-label={`Delete ${entry.name}`}
                    disabled={deletingId === entry.id}
                    onClick={() => handleDelete(entry)}
                  >
                    Delete
                  </Button>
                )}
              </Box>
            ))}
          </Box>
        )}
      </PageContent>
    </>
  );
}
