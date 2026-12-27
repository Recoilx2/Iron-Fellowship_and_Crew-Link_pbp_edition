import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import EditIcon from "@mui/icons-material/Edit";
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { saveAs } from "file-saver";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageLoadingBar } from "components/shared/PageLoadingBar";
import { EmptyState } from "components/shared/EmptyState";
import { ChangeHistory } from "components/features/rulesets/ChangeHistory";
import { CopyRulesetDialog } from "components/features/rulesets/CopyRulesetDialog";
import { RulesetUsageNotice } from "components/features/rulesets/RulesetUsageNotice";
import { ReferenceModeContext } from "hooks/useReferenceMode";
import {
  list as listRulesets,
  load as loadRuleset,
} from "data/rulesetCatalogue";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import { rulesetFileName, writeRulesetFile } from "data/rulesetFile";
import { copyRuleset } from "api-calls/rulesets/copyRuleset";
import { getRulesetRow } from "api-calls/rulesets/getRulesetRow";
import { renameRuleset } from "api-calls/rulesets/renameRuleset";
import {
  snapshotFromRow,
  type RulesetSnapshot,
} from "api-calls/rulesets/rulesetChangeModule";
import {
  campaignCount,
  getRulesetUsage,
  type RulesetUsage,
} from "api-calls/rulesets/getRulesetUsage";
import { useStore } from "stores/store";
import { logError, shownReference } from "functions/errorReference";
import {
  constructRulesetBuilderPath,
  constructRulesetPath,
} from "pages/Rulesets/routes";
import { BASE_ROUTES, basePaths } from "routes";
import { RulesetPageIdContext } from "./RulesetPageContext";
import { RulesetContentTabs } from "./RulesetContentTabs";
import { RulesetTermsPanel } from "./RulesetTermsPanel";
import { RulesetPanel } from "./RulesetPanel";
import { RulesetSettingsPanel } from "./RulesetSettingsPanel";

const SOURCE_LABELS: Record<RulesetCatalogueEntry["source"], string> = {
  "built-in": "Built-in",
  mounted: "Config file",
  user: "User ruleset",
};

type PageState =
  | { status: "loading" }
  | { status: "not-found" }
  | { status: "failed"; ref: string }
  | {
      status: "ready";
      entry: RulesetCatalogueEntry;
      /** The name of the ruleset this one was copied from, when it is a copy. */
      copiedFromName: string | null;
    };

function RulesetsBackLink() {
  return (
    <Button
      component={Link}
      to={basePaths[BASE_ROUTES.RULESETS]}
      startIcon={<ArrowBackIcon />}
      color={"inherit"}
      sx={{ alignSelf: "flex-start", ml: -1 }}
    >
      Rulesets
    </Button>
  );
}

/**
 * One ruleset's page (#726), at /rulesets and the ruleset's id: what a
 * campaign plays by, in plain words -- its moves by category, oracle
 * tables by collection and assets by collection, then its stats,
 * condition meters and settings. Anyone signed in reads it, for a
 * built-in, config-file or user ruleset alike. Copy, the main action for
 * anyone who did not make the ruleset, asks for the new name and opens
 * the copy's page; Export downloads the ruleset as the Rulesets page
 * does; the creator also sees Open builder, a pencil beside the title
 * that renames the ruleset in place (#736, a plain name update that is
 * not a recorded change), and the History panel: the ruleset's recorded
 * changes in words with Undo, the same piece the builder shows.
 *
 * The displays read the rules store, so the page loads its ruleset into
 * it as the Rules page does: no expansions, then the store's
 * `setRuleset` with the page's id. Inside reference mode nothing on the
 * page rolls or saves. The id is available to the page's sections
 * through `useRulesetPageId`; a change that lands (an Undo) calls
 * `setRuleset` with it again to refresh the displays.
 */
export function RulesetPage() {
  const { rulesetId } = useParams();

  // A keyed body starts fresh for each ruleset: opening a copy's page
  // from this one is a new page, not an update to this one.
  return rulesetId ? (
    <RulesetPageBody key={rulesetId} rulesetId={rulesetId} />
  ) : (
    <RulesetNotFound />
  );
}

function RulesetNotFound() {
  return (
    <PageContent setup>
      <Head title={"Ruleset not found"} />
      <EmptyState
        isPageTitle
        title={"Ruleset not found"}
        message={"There is no ruleset at this address."}
        callToAction={
          <Button
            component={Link}
            to={basePaths[BASE_ROUTES.RULESETS]}
            variant={"contained"}
          >
            Rulesets
          </Button>
        }
      />
    </PageContent>
  );
}

function RulesetPageBody(props: { rulesetId: string }) {
  const { rulesetId } = props;
  const navigate = useNavigate();

  const uid = useStore((store) => store.auth.uid);
  const setRuleset = useStore((store) => store.rules.setRuleset);
  const setExpansionIds = useStore((store) => store.rules.setExpansionIds);

  const [pageState, setPageState] = useState<PageState>({ status: "loading" });
  // Whether the rules store holds this ruleset yet: until it does, the
  // displays would show whatever it held before.
  const [rulesLoaded, setRulesLoaded] = useState(false);
  const [rulesFailedRef, setRulesFailedRef] = useState<string | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyFailure, setCopyFailure] = useState<string | undefined>();
  const [exporting, setExporting] = useState(false);
  const [exportFailure, setExportFailure] = useState<string | null>(null);
  // The ruleset as its creator last read it, for the change module's
  // Undo: content, settings and the `updated_at` they were read at.
  const [snapshot, setSnapshot] = useState<RulesetSnapshot | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameFailure, setRenameFailure] = useState<string | null>(null);
  const historyHeadingId = useId();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const entries = await listRulesets();
        const entry = entries.find((candidate) => candidate.id === rulesetId);
        if (!entry) {
          if (!cancelled) {
            setPageState({ status: "not-found" });
          }
          return;
        }
        // Only a user ruleset can be a copy, and only its row says of what.
        let copiedFromName: string | null = null;
        let rowSnapshot: RulesetSnapshot | null = null;
        if (entry.source === "user") {
          try {
            const row = await getRulesetRow({ rulesetId });
            copiedFromName =
              entries.find((candidate) => candidate.id === row?.copied_from)
                ?.name ?? null;
            rowSnapshot = row ? snapshotFromRow(row) : null;
          } catch (e) {
            logError("RulesetPage", e);
          }
        }
        if (!cancelled) {
          setSnapshot(rowSnapshot);
          setPageState({ status: "ready", entry, copiedFromName });
        }
      } catch (e) {
        const ref = shownReference(e);
        if (!cancelled) {
          setPageState({ status: "failed", ref });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rulesetId]);

  const isReady = pageState.status === "ready";
  const isCreatorOfReady =
    pageState.status === "ready" &&
    pageState.entry.creator !== null &&
    pageState.entry.creator === uid;

  // Where the ruleset is used (#728), asked only of its creator: the
  // database function refuses everyone else. A failed read shows no
  // notice; the page reads on without it.
  const [usage, setUsage] = useState<RulesetUsage | null>(null);
  useEffect(() => {
    setUsage(null);
    if (!isCreatorOfReady) {
      return;
    }
    let cancelled = false;
    getRulesetUsage({ rulesetId })
      .then((result) => {
        if (!cancelled) {
          setUsage(result);
        }
      })
      .catch((e) => logError("RulesetPage", e));
    return () => {
      cancelled = true;
    };
  }, [isCreatorOfReady, rulesetId]);

  // Load the ruleset into the rules store the way the Rules page does:
  // no official expansions, then the page's id. A campaign or character
  // screen loads its own rules again when opened.
  useEffect(() => {
    if (!isReady) {
      return;
    }
    let cancelled = false;
    setRulesLoaded(false);
    setRulesFailedRef(null);
    setExpansionIds([]);
    setRuleset(rulesetId)
      .then(() => {
        if (!cancelled) {
          setRulesLoaded(true);
        }
      })
      .catch((e) => {
        const ref = shownReference(e);
        if (!cancelled) {
          setRulesFailedRef(ref);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isReady, rulesetId, setRuleset, setExpansionIds]);

  if (pageState.status === "loading") {
    return <PageLoadingBar />;
  }
  if (pageState.status === "not-found") {
    return <RulesetNotFound />;
  }
  if (pageState.status === "failed") {
    return (
      <PageContent setup>
        <Head title={"Ruleset"} />
        <BackLinkAndAlert>{`This ruleset could not be loaded. (ref: ${pageState.ref})`}</BackLinkAndAlert>
      </PageContent>
    );
  }

  const { entry, copiedFromName } = pageState;
  const isCreator = entry.creator !== null && entry.creator === uid;
  const sourceChip = copiedFromName
    ? `Copy of ${copiedFromName}`
    : SOURCE_LABELS[entry.source];

  const handleCopy = async (name: string) => {
    setCopyFailure(undefined);
    try {
      if (!uid) {
        throw new Error("Copying a ruleset needs a signed-in user.");
      }
      const loaded = await loadRuleset(entry.id);
      const copyId = await copyRuleset({
        creator: uid,
        sourceName: loaded.name,
        package: loaded.package,
        settings: loaded.settings,
        // copied_from references a rulesets row, so a source with no row
        // yet (a config-file ruleset the table has not caught up with)
        // copies with it null rather than failing the insert.
        copiedFrom: entry.hasRow ? entry.id : null,
        name,
      });
      setCopyOpen(false);
      navigate(constructRulesetPath(copyId));
    } catch (e) {
      setCopyFailure(`Failed to copy ruleset. (ref: ${shownReference(e)})`);
      throw e;
    }
  };

  const startRenaming = () => {
    setRenameDraft(entry.name);
    setRenameFailure(null);
    setRenaming(true);
  };

  const handleRename = async (evt: FormEvent) => {
    evt.preventDefault();
    const name = renameDraft.trim();
    if (!name || renameSaving) {
      return;
    }
    if (name === entry.name) {
      setRenaming(false);
      return;
    }
    setRenameFailure(null);
    setRenameSaving(true);
    try {
      const renamed = await renameRuleset({ rulesetId: entry.id, name });
      setPageState((previous) =>
        previous.status === "ready"
          ? { ...previous, entry: { ...previous.entry, name: renamed.name } }
          : previous
      );
      // The update moved the row's `updated_at`; keep the snapshot Undo
      // works from current so the rename does not make it stale.
      setSnapshot((previous) =>
        previous ? { ...previous, updatedAt: renamed.updatedAt } : previous
      );
      setRenaming(false);
    } catch (e) {
      setRenameFailure(
        `Could not rename this ruleset. (ref: ${shownReference(e)})`
      );
    } finally {
      setRenameSaving(false);
    }
  };

  // An Undo landed: keep its snapshot and reload the ruleset into the
  // rules store the way the page loads it, so the change shows at once.
  const handleUndoApplied = (applied: RulesetSnapshot) => {
    setSnapshot(applied);
    setRulesFailedRef(null);
    setRuleset(rulesetId).catch((e) => {
      setRulesFailedRef(shownReference(e));
    });
  };

  // After a refused Undo, re-read the row so a retry runs against the
  // ruleset as it now stands.
  const refreshSnapshot = async () => {
    const row = await getRulesetRow({ rulesetId });
    const fresh = row ? snapshotFromRow(row) : null;
    if (fresh) {
      setSnapshot(fresh);
    }
    return fresh;
  };

  const handleExport = async () => {
    setExportFailure(null);
    setExporting(true);
    try {
      const loaded = await loadRuleset(entry.id);
      const text = writeRulesetFile({
        name: loaded.name,
        package: loaded.package,
        settings: loaded.settings,
      });
      saveAs(
        new Blob([text], { type: "application/json" }),
        rulesetFileName(loaded.name)
      );
    } catch (e) {
      setExportFailure(
        `Could not export this ruleset. (ref: ${shownReference(e)})`
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <RulesetPageIdContext.Provider value={rulesetId}>
      <ReferenceModeContext.Provider value={true}>
        <Head title={entry.name} />
        <PageContent setup sx={{ pt: 2 }}>
          <Box
            sx={{
              display: "flex",
              flexDirection: { xs: "column", md: "row" },
              alignItems: { md: "flex-end" },
              justifyContent: "space-between",
              gap: 2,
              mb: 3,
            }}
          >
            <Stack spacing={0.5} sx={{ minWidth: 0 }}>
              <RulesetsBackLink />
              <Typography
                variant={"overline"}
                color={"text.secondary"}
                component={"p"}
              >
                Ruleset
              </Typography>
              {renaming ? (
                <Box
                  component={"form"}
                  onSubmit={(evt: FormEvent) => void handleRename(evt)}
                  sx={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 1,
                    py: 0.5,
                  }}
                >
                  <TextField
                    autoFocus
                    size={"small"}
                    label={"Ruleset name"}
                    value={renameDraft}
                    onChange={(evt) => setRenameDraft(evt.target.value)}
                    disabled={renameSaving}
                    sx={{ flex: { xs: "1 1 100%", md: "1 1 320px" } }}
                  />
                  <Button
                    type={"submit"}
                    variant={"contained"}
                    disabled={renameSaving || !renameDraft.trim()}
                    sx={{ flex: { xs: "1 1 100%", md: "0 0 auto" } }}
                  >
                    Save
                  </Button>
                  <Button
                    color={"inherit"}
                    disabled={renameSaving}
                    onClick={() => setRenaming(false)}
                    sx={{ flex: { xs: "1 1 100%", md: "0 0 auto" } }}
                  >
                    Cancel
                  </Button>
                </Box>
              ) : (
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                  <Typography
                    variant={"h4"}
                    component={"h1"}
                    fontFamily={(theme) => theme.fontFamilyTitle}
                    sx={{ overflowWrap: "anywhere", minWidth: 0 }}
                  >
                    {entry.name}
                  </Typography>
                  {isCreator && (
                    <IconButton
                      aria-label={"Rename ruleset"}
                      onClick={startRenaming}
                      sx={{ minWidth: 44, minHeight: 44 }}
                    >
                      <EditIcon />
                    </IconButton>
                  )}
                </Box>
              )}
              {renameFailure && <Alert severity={"error"}>{renameFailure}</Alert>}
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, pt: 0.5 }}>
                <Chip label={sourceChip} size={"small"} />
              </Box>
            </Stack>
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                gap: 1,
                "& > *": { flex: { xs: "1 1 100%", md: "0 0 auto" } },
              }}
            >
              {isCreator && (
                <Button
                  component={Link}
                  to={constructRulesetBuilderPath(entry.id)}
                  variant={"outlined"}
                >
                  Open builder
                </Button>
              )}
              <Button
                variant={"outlined"}
                disabled={exporting}
                onClick={() => void handleExport()}
              >
                Export
              </Button>
              <Button
                variant={isCreator ? "outlined" : "contained"}
                disabled={!uid}
                onClick={() => setCopyOpen(true)}
              >
                Copy
              </Button>
            </Box>
          </Box>

          {isCreator && usage && (
            <RulesetUsageNotice
              campaignCount={campaignCount(usage)}
              campaignNames={usage.campaigns.named.map((c) => c.name)}
              otherCampaigns={usage.campaigns.others}
            />
          )}
          {exportFailure && (
            <Alert severity={"error"} sx={{ mb: 2 }}>
              {exportFailure}
            </Alert>
          )}
          {rulesFailedRef && (
            <Alert severity={"error"} sx={{ mb: 2 }}>
              {`This ruleset could not be loaded. (ref: ${rulesFailedRef})`}
            </Alert>
          )}
          {rulesLoaded && (
            <>
              <RulesetContentTabs />
              <RulesetTermsPanel />
              <RulesetSettingsPanel />
              {isCreator && snapshot && (
                <RulesetPanel heading={"History"} headingId={historyHeadingId}>
                  <ChangeHistory
                    rulesetId={rulesetId}
                    snapshot={snapshot}
                    currentUserId={uid}
                    onApplied={handleUndoApplied}
                    refreshSnapshot={refreshSnapshot}
                  />
                </RulesetPanel>
              )}
            </>
          )}
          {!rulesLoaded && !rulesFailedRef && <PageLoadingBar />}

          <CopyRulesetDialog
            open={copyOpen}
            sourceName={entry.name}
            onCopy={handleCopy}
            onClose={() => setCopyOpen(false)}
            failureText={copyFailure}
          />
        </PageContent>
      </ReferenceModeContext.Provider>
    </RulesetPageIdContext.Provider>
  );
}

function BackLinkAndAlert(props: { children: string }) {
  return (
    <Stack spacing={2}>
      <RulesetsBackLink />
      <Alert severity={"error"}>{props.children}</Alert>
    </Stack>
  );
}
