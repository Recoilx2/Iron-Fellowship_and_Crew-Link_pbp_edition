import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import EditIcon from "@mui/icons-material/Edit";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Datasworn } from "@datasworn-community/core";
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
import { DropTarget } from "components/shared/DropTarget";
import { ReferenceModeContext } from "hooks/useReferenceMode";
import {
  list as listRulesets,
  load as loadRuleset,
} from "data/rulesetCatalogue";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import {
  RULESET_FILE_MAX_BYTES,
  RULESET_FILE_TOO_LARGE_MESSAGE,
  parseRulesetFile,
  rulesetFileName,
  writeRulesetFile,
} from "data/rulesetFile";
import { copyRuleset } from "api-calls/rulesets/copyRuleset";
import { deleteRuleset } from "api-calls/rulesets/deleteRuleset";
import { updateRuleset } from "api-calls/rulesets/updateRuleset";
import { getRulesetRow } from "api-calls/rulesets/getRulesetRow";
import { renameRuleset } from "api-calls/rulesets/renameRuleset";
import {
  apply as applyRulesetChange,
  restore as restoreRulesetChange,
  snapshotFromRow,
  type RulesetSnapshot,
} from "api-calls/rulesets/rulesetChangeModule";
import {
  campaignCount,
  getRulesetUsage,
  type RulesetUsage,
  type UsageLists,
} from "api-calls/rulesets/getRulesetUsage";
import { useStore } from "stores/store";
import { logError, shownReference } from "functions/errorReference";
import { rulesetSourceFromRules, settingFor } from "config/rulesetSettings";
import {
  assetHolderSentences,
  isUsed,
  namesInWords,
  usageSentences,
} from "functions/usageInWords";
import {
  constructRulesetBuilderPath,
  constructRulesetPath,
} from "pages/Rulesets/routes";
import { BASE_ROUTES, basePaths } from "routes";
import { AssetDialog } from "pages/Homebrew/HomebrewEditorPage/AssetsSection/Assets/AssetDialog";
import { MoveDialog } from "pages/Homebrew/HomebrewEditorPage/MovesSection/MoveDialog/MoveDialog";
import { OracleTableDialog } from "pages/Homebrew/HomebrewEditorPage/OracleSection/Sections/OracleTablesSection/OracleTableDialog";
import { RemoveConfirmation } from "components/shared/RemoveConfirmation";
import {
  buildRulesetMoveChoices,
  findRulesetMove,
  makeRulesetMoveSaveCallback,
  rulesetMoveRemoveChange,
  rulesetMoveToDraft,
} from "./rulesetMoveAdapter";
import {
  buildRulesetOracleTableChoices,
  findRulesetOracleTable,
  makeRulesetOracleTableSaveCallback,
  rulesetOracleTableRemoveChange,
  rulesetOracleTableToDraft,
} from "./rulesetOracleTableAdapter";
import {
  buildRulesetAssetChoices,
  findRulesetAsset,
  makeRulesetAssetSaveCallback,
  rulesetAssetRemoveChange,
  rulesetAssetToDraft,
} from "./rulesetAssetAdapter";
import { RulesetPageIdContext } from "./RulesetPageContext";
import { RulesetContentTabs } from "./RulesetContentTabs";
import { RulesetTermsPanel } from "./RulesetTermsPanel";
import { RulesetPanel } from "./RulesetPanel";
import { RulesetSettingsPanel } from "./RulesetSettingsPanel";

/** The import picker's own accept attribute, shared with the drop target. */
const RULESET_FILE_ACCEPT = "application/json,.json";

/** Said when the database refuses a delete the usage read did not foresee. */
const STILL_IN_USE_SENTENCE =
  "A campaign or character still uses this ruleset.";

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
 * The creator's "More actions" menu holds Import over and, after a
 * divider, Delete (#761). Import over replaces the ruleset's content from
 * an exported file, picked or dropped on the menu's button through the
 * shared drop target with the picker's own checks, and refuses a file
 * for a different ruleset; it then loads the ruleset into the rules store
 * again so the change shows at once. Delete first reads where the
 * ruleset is used: while a campaign or character uses it, a dialog names
 * them and nothing is deleted; otherwise it confirms, deletes and returns
 * to Rulesets. The database's own refusal stays the last word.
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
  const loadedRulesetSettings = useStore(
    (store) => store.rules.rulesetSettings,
  );
  const loadedRulesetId = useStore((store) => store.rules.loadedRulesetId);
  const baseRuleset = useStore((store) => store.rules.baseRuleset);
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
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importFailure, setImportFailure] = useState<string | null>(null);
  // Delete's dialog: the sentences naming who uses the ruleset (nothing
  // is deleted), or the confirmation.
  const [deleteDialog, setDeleteDialog] = useState<
    { kind: "refused"; sentences: string[] } | { kind: "confirm" } | null
  >(null);
  const [deleteChecking, setDeleteChecking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailure, setDeleteFailure] = useState<string | null>(null);
  // Moves by hand (#737): the form (adding, or editing one move) and the
  // shared remove confirmation, with who uses the ruleset read fresh for
  // the confirmation.
  const [moveForm, setMoveForm] = useState<
    { kind: "add" } | { kind: "edit"; moveId: string } | null
  >(null);
  const [moveRemove, setMoveRemove] = useState<{
    move: Datasworn.Move;
    usage: UsageLists | null;
    /** Whether the fresh usage read has settled (answered or failed). */
    usageReady: boolean;
  } | null>(null);
  const [moveRemoveBusy, setMoveRemoveBusy] = useState(false);
  const [moveRemoveError, setMoveRemoveError] = useState<string | undefined>();
  const moveChoices = useMemo(
    () => (snapshot ? buildRulesetMoveChoices(snapshot.content) : null),
    [snapshot],
  );
  // Oracle tables by hand (#738): the form (adding, or editing one
  // table) and the shared remove confirmation, with who uses the
  // ruleset read fresh for the confirmation.
  const [oracleForm, setOracleForm] = useState<
    { kind: "add" } | { kind: "edit"; tableId: string } | null
  >(null);
  const [oracleRemove, setOracleRemove] = useState<{
    table: Datasworn.OracleRollableTable;
    usage: UsageLists | null;
    /** Whether the fresh usage read has settled (answered or failed). */
    usageReady: boolean;
  } | null>(null);
  const [oracleRemoveBusy, setOracleRemoveBusy] = useState(false);
  const [oracleRemoveError, setOracleRemoveError] = useState<string | undefined>();
  const oracleChoices = useMemo(
    () => (snapshot ? buildRulesetOracleTableChoices(snapshot.content) : null),
    [snapshot],
  );
  // Assets by hand (#739): the form (adding, or editing one asset) and
  // the shared remove confirmation, with who uses the ruleset and who
  // holds the asset read fresh for the confirmation.
  const [assetForm, setAssetForm] = useState<
    { kind: "add" } | { kind: "edit"; assetId: string } | null
  >(null);
  const [assetRemove, setAssetRemove] = useState<{
    asset: Datasworn.Asset;
    usage: UsageLists | null;
    /** Who holds the asset, from the same fresh read; null until it settles. */
    assetUsage: UsageLists | null;
    /** Whether the fresh usage read has settled (answered or failed). */
    usageReady: boolean;
    /** The fresh read failed: nobody removes an asset unread. */
    usageFailed: boolean;
    /** The asset was retired when Remove was pressed (#762). */
    retired: boolean;
  } | null>(null);
  const [assetRemoveBusy, setAssetRemoveBusy] = useState(false);
  const [assetRemoveError, setAssetRemoveError] = useState<string | undefined>();
  // Restoring a retired asset (#772): the asset being restored and any
  // refusal, shown under the Retired heading.
  const [restoringAssetId, setRestoringAssetId] = useState<string | null>(null);
  const [restoreAssetError, setRestoreAssetError] = useState<string | undefined>();
  const assetChoices = useMemo(
    () => (snapshot ? buildRulesetAssetChoices(snapshot.content) : null),
    [snapshot],
  );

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

  // Moves by hand (#737) land through the ruleset change module and
  // then take the same path an Undo takes (`handleUndoApplied` above):
  // the snapshot is kept current and the rules store's setRuleset runs
  // again with the id, so the change shows at once here and, through
  // the ruleset refresh signal, in an open campaign.
  const startRemoveMove = (move: Datasworn.Move) => {
    setMoveRemoveError(undefined);
    setMoveRemove({ move, usage: null, usageReady: false });
    // Read where the ruleset is used now, not when the page loaded, so
    // the confirmation names the campaigns and characters it affects.
    // Until the read settles (answered or failed) the confirmation
    // cannot be confirmed: nobody removes a move before they have read
    // who it leaves.
    getRulesetUsage({ rulesetId })
      .then((fresh) => {
        setMoveRemove((previous) =>
          previous && previous.move._id === move._id
            ? { ...previous, usage: fresh, usageReady: true }
            : previous,
        );
      })
      .catch((e) => {
        logError("RulesetPage", e);
        setMoveRemove((previous) =>
          previous && previous.move._id === move._id
            ? { ...previous, usageReady: true }
            : previous,
        );
      });
  };

  const confirmRemoveMove = async () => {
    if (!snapshot || !moveRemove || moveRemoveBusy) {
      return;
    }
    setMoveRemoveError(undefined);
    const built = rulesetMoveRemoveChange(
      snapshot.content,
      moveRemove.move._id,
    );
    if ("refused" in built) {
      setMoveRemoveError(built.refused);
      return;
    }
    setMoveRemoveBusy(true);
    try {
      const outcome = await applyRulesetChange(snapshot, built.change, {
        rulesetId,
        refresh: refreshSnapshot,
      });
      if ("refused" in outcome) {
        setMoveRemoveError(outcome.refused);
        return;
      }
      setMoveRemove(null);
      handleUndoApplied(outcome.snapshot);
    } catch (e) {
      setMoveRemoveError(
        `Could not remove this move. (ref: ${shownReference(e)})`,
      );
    } finally {
      setMoveRemoveBusy(false);
    }
  };

  // Oracle tables by hand (#738) land through the ruleset change module
  // and then take the same path a move or an Undo takes
  // (`handleUndoApplied` above).
  const startRemoveOracleTable = (table: Datasworn.OracleRollableTable) => {
    setOracleRemoveError(undefined);
    setOracleRemove({ table, usage: null, usageReady: false });
    // Read where the ruleset is used now, not when the page loaded, so
    // the confirmation names the campaigns and characters it affects.
    // Until the read settles (answered or failed) the confirmation
    // cannot be confirmed: nobody removes a table before they have read
    // who it leaves.
    getRulesetUsage({ rulesetId })
      .then((fresh) => {
        setOracleRemove((previous) =>
          previous && previous.table._id === table._id
            ? { ...previous, usage: fresh, usageReady: true }
            : previous,
        );
      })
      .catch((e) => {
        logError("RulesetPage", e);
        setOracleRemove((previous) =>
          previous && previous.table._id === table._id
            ? { ...previous, usageReady: true }
            : previous,
        );
      });
  };

  const confirmRemoveOracleTable = async () => {
    if (!snapshot || !oracleRemove || oracleRemoveBusy) {
      return;
    }
    setOracleRemoveError(undefined);
    const built = rulesetOracleTableRemoveChange(
      snapshot.content,
      oracleRemove.table._id,
    );
    if ("refused" in built) {
      setOracleRemoveError(built.refused);
      return;
    }
    setOracleRemoveBusy(true);
    try {
      const outcome = await applyRulesetChange(snapshot, built.change, {
        rulesetId,
        refresh: refreshSnapshot,
      });
      if ("refused" in outcome) {
        setOracleRemoveError(outcome.refused);
        return;
      }
      setOracleRemove(null);
      handleUndoApplied(outcome.snapshot);
    } catch (e) {
      setOracleRemoveError(
        `Could not remove this oracle table. (ref: ${shownReference(e)})`,
      );
    } finally {
      setOracleRemoveBusy(false);
    }
  };

  // Assets by hand (#739) land through the ruleset change module and
  // then take the same path a move, a table or an Undo takes
  // (`handleUndoApplied` above). Removing an asset first asks the
  // usage function who holds it: the confirmation names the holders
  // either way, and confirming a remove of a held asset retires it
  // through the module (#772), while an unheld asset is removed. A
  // remove of an already-retired asset (#762) is refused outright
  // while held and deletes through the same module rule once unheld.
  const startRemoveAsset = (asset: Datasworn.Asset) => {
    setAssetRemoveError(undefined);
    // A retired asset's Remove (#762) is refused while someone holds
    // it and deletes it for good once nobody does; the snapshot's
    // retired list says which kind of card was pressed.
    const storedRetired = snapshot?.settings.retiredAssets;
    const retired =
      Array.isArray(storedRetired) && storedRetired.includes(asset._id);
    setAssetRemove({
      asset,
      usage: null,
      assetUsage: null,
      usageReady: false,
      usageFailed: false,
      retired,
    });
    // Read where the ruleset is used and who holds this asset now, not
    // when the page loaded. Until the read settles (answered or failed)
    // the confirmation cannot be confirmed: nobody removes an asset
    // before they have read who holds it, and a failed read removes
    // nothing either.
    getRulesetUsage({ rulesetId, assetId: asset._id })
      .then((fresh) => {
        setAssetRemove((previous) =>
          previous && previous.asset._id === asset._id
            ? {
                ...previous,
                usage: fresh,
                assetUsage: fresh.asset,
                usageReady: true,
              }
            : previous,
        );
      })
      .catch((e) => {
        logError("RulesetPage", e);
        setAssetRemove((previous) =>
          previous && previous.asset._id === asset._id
            ? { ...previous, usageReady: true, usageFailed: true }
            : previous,
        );
      });
  };

  const confirmRemoveAsset = async () => {
    if (!snapshot || !assetRemove || assetRemoveBusy) {
      return;
    }
    // An unread holder list removes nothing; a held asset goes through
    // the module, which retires it instead of deleting it (#772). A
    // held retired asset deletes nothing either (#762): its dialog
    // refuses before this point, and the module's remove rule keeps
    // the last word.
    if (assetRemove.usageFailed || !assetRemove.assetUsage) {
      return;
    }
    if (assetRemove.retired && isUsed(assetRemove.assetUsage)) {
      return;
    }
    setAssetRemoveError(undefined);
    const built = rulesetAssetRemoveChange(
      snapshot.content,
      assetRemove.asset._id,
    );
    if ("refused" in built) {
      setAssetRemoveError(built.refused);
      return;
    }
    setAssetRemoveBusy(true);
    try {
      const outcome = await applyRulesetChange(snapshot, built.change, {
        rulesetId,
        refresh: refreshSnapshot,
      });
      if ("refused" in outcome) {
        setAssetRemoveError(outcome.refused);
        return;
      }
      setAssetRemove(null);
      handleUndoApplied(outcome.snapshot);
    } catch (e) {
      setAssetRemoveError(
        `Could not remove this asset. (ref: ${shownReference(e)})`,
      );
    } finally {
      setAssetRemoveBusy(false);
    }
  };

  // Restoring a retired asset (#772) goes through the module's restore
  // and then takes the same path a retire takes (`handleUndoApplied`
  // above), so the pickers offer it again at once.
  const restoreRetiredAsset = async (asset: Datasworn.Asset) => {
    if (!snapshot || restoringAssetId) {
      return;
    }
    setRestoreAssetError(undefined);
    setRestoringAssetId(asset._id);
    try {
      const outcome = await restoreRulesetChange(snapshot, asset._id, {
        rulesetId,
        refresh: refreshSnapshot,
      });
      if ("refused" in outcome) {
        setRestoreAssetError(outcome.refused);
        return;
      }
      handleUndoApplied(outcome.snapshot);
    } catch (e) {
      setRestoreAssetError(
        `Could not restore this asset. (ref: ${shownReference(e)})`,
      );
    } finally {
      setRestoringAssetId(null);
    }
  };

  // Import over (#761): the file goes down the picker's own path whether
  // picked or dropped, and replaces this ruleset's content.
  const handleImportFile = async (file: File) => {
    setImportFailure(null);
    if (file.size > RULESET_FILE_MAX_BYTES) {
      setImportFailure(RULESET_FILE_TOO_LARGE_MESSAGE);
      return;
    }
    let contents;
    try {
      contents = parseRulesetFile(await file.text());
    } catch (e) {
      setImportFailure(
        e instanceof Error ? e.message : "Ruleset file could not be read."
      );
      return;
    }
    if (!uid) {
      setImportFailure("Sign in to import a ruleset.");
      return;
    }
    setImporting(true);
    try {
      let currentDataswornId: string;
      try {
        currentDataswornId = (await loadRuleset(entry.id)).package._id;
      } catch (e) {
        setImportFailure(
          `Could not read this ruleset to import over it. (ref: ${shownReference(e)})`
        );
        return;
      }
      if (currentDataswornId !== contents.package._id) {
        setImportFailure(
          `This file is for a different ruleset than ${entry.name}: import it as a new ruleset instead.`
        );
        return;
      }
      await updateRuleset({
        rulesetId: entry.id,
        name: contents.name,
        package: contents.package,
        settings: contents.settings,
      });
    } catch {
      // updateRuleset already showed the generic failure.
      return;
    } finally {
      setImporting(false);
    }
    // The change landed: show the new name, keep Undo's snapshot current
    // and reload the ruleset into the rules store the way the page loads
    // it, so the change shows at once.
    setPageState((previous) =>
      previous.status === "ready"
        ? { ...previous, entry: { ...previous.entry, name: contents.name } }
        : previous
    );
    refreshSnapshot().catch((e) => logError("RulesetPage", e));
    setRulesFailedRef(null);
    setRuleset(rulesetId).catch((e) => {
      setRulesFailedRef(shownReference(e));
    });
  };

  const startDelete = async () => {
    setDeleteFailure(null);
    setDeleteChecking(true);
    try {
      // Read where the ruleset is used now, not when the page loaded. A
      // failed read only means nothing explains a refusal: the confirm
      // goes ahead and the database's own refusal stays the last word.
      const usage = await getRulesetUsage({ rulesetId });
      setDeleteDialog(
        isUsed(usage)
          ? { kind: "refused", sentences: usageSentences(usage) }
          : { kind: "confirm" }
      );
    } catch (e) {
      logError("RulesetPage", e);
      setDeleteDialog({ kind: "confirm" });
    } finally {
      setDeleteChecking(false);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      const result = await deleteRuleset({ rulesetId });
      if (result === "in-use") {
        setDeleteDialog({
          kind: "refused",
          sentences: [STILL_IN_USE_SENTENCE],
        });
        return;
      }
      navigate(basePaths[BASE_ROUTES.RULESETS]);
    } catch (e) {
      setDeleteDialog(null);
      setDeleteFailure(
        `Could not delete this ruleset. (ref: ${shownReference(e)})`
      );
    } finally {
      setDeleting(false);
    }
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

  const editingMove =
    moveForm?.kind === "edit" && snapshot
      ? findRulesetMove(snapshot.content, moveForm.moveId)
      : null;
  const editingOracleTable =
    oracleForm?.kind === "edit" && snapshot
      ? findRulesetOracleTable(snapshot.content, oracleForm.tableId)
      : null;
  const editingAsset =
    assetForm?.kind === "edit" && snapshot
      ? findRulesetAsset(snapshot.content, assetForm.assetId)
      : null;
  const usageNotice = usage ? (
    <RulesetUsageNotice
      campaignCount={campaignCount(usage)}
      campaignNames={usage.campaigns.named.map((c) => c.name)}
      otherCampaigns={usage.campaigns.others}
    />
  ) : undefined;
  const removeConsequence = moveRemove
    ? moveRemove.usage &&
      isUsed(moveRemove.usage)
      ? `${moveRemove.move.name} leaves their games. Past rolls keep their text.`
      : "Past rolls keep their text."
    : "";
  const oracleRemoveConsequence = oracleRemove
    ? oracleRemove.usage &&
      isUsed(oracleRemove.usage)
      ? `${oracleRemove.table.name} leaves their games. Past rolls keep their text.`
      : "Past rolls keep their text."
    : "";
  // A failed holder read refuses too, dismissably: the creator can
  // always close, and confirmation stays blocked until a read answers.
  // A held asset's confirmation names its holders through the shared
  // usage list instead: "Mara keeps Hawk; no one else can pick it"
  // (#772) -- the module retires it, so holders keep the asset. A
  // held retired asset's Remove refuses outright instead (#762),
  // naming the holders through the same shared list ("Mara holds
  // Hawk") and deleting nothing, since there is nothing left to
  // retire it to.
  const heldAssetUsage =
    assetRemove?.assetUsage && isUsed(assetRemove.assetUsage)
      ? assetRemove.assetUsage
      : null;
  const assetRemoveRefusalSentences = assetRemove?.usageFailed
    ? ["Could not read who holds this asset. Nothing was removed."]
    : assetRemove?.retired && heldAssetUsage
      ? assetHolderSentences(heldAssetUsage, assetRemove.asset.name)
      : undefined;
  const holderNames = heldAssetUsage
    ? [
        ...heldAssetUsage.campaigns.named.map((row) => row.name),
        ...heldAssetUsage.characters.named.map((row) => row.name),
      ]
    : [];
  const holderOthers = heldAssetUsage
    ? heldAssetUsage.campaigns.others + heldAssetUsage.characters.others
    : 0;
  const heldAssetWords = heldAssetUsage
    ? namesInWords(holderNames, holderOthers, "holder")
    : null;
  const heldAssetCount = holderNames.length + holderOthers;
  const assetRemoveConsequence = assetRemove
    ? assetRemoveRefusalSentences
      ? ""
      : heldAssetUsage && heldAssetWords
        ? `${assetHolderSentences(heldAssetUsage, assetRemove.asset.name).join(" ")} ` +
          `${heldAssetWords} ${heldAssetCount === 1 ? "keeps" : "keep"} ` +
          `${assetRemove.asset.name}; no one else can pick it.`
        : assetRemove.usage && isUsed(assetRemove.usage)
          ? `${assetRemove.asset.name} leaves their games. Past rolls keep their text.`
          : "Past rolls keep their text."
    : "";
  // The snapshot's settings carry the retired list for the creator;
  // without one (reading someone else's ruleset) the loaded ruleset's
  // settings do (#772).
  const retiredAssetIds = settingFor(
    rulesetSourceFromRules({
      loadedRulesetId,
      baseRuleset,
      rulesetSettings: snapshot
        ? snapshot.settings
        : loadedRulesetSettings,
    }),
    "retiredAssets",
  );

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
              {renameFailure && (
                <Alert severity={"error"}>{renameFailure}</Alert>
              )}
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, pt: 0.5 }}>
                <Chip label={sourceChip} size={"small"} />
              </Box>
            </Stack>
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                gap: 1,
                "& > a, & > button": {
                  flex: { xs: "1 1 100%", md: "0 0 auto" },
                },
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
              {isCreator && (
                <DropTarget
                  accept={RULESET_FILE_ACCEPT}
                  maxSizeBytes={RULESET_FILE_MAX_BYTES}
                  maxSizeLabel={"25 MB"}
                  acceptDescription={"a ruleset file (.json)"}
                  subjectNoun={"file"}
                  onFile={(file) => {
                    if (!importing) {
                      void handleImportFile(file);
                    }
                  }}
                  onActivate={() => setMoreAnchor(moreButtonRef.current)}
                  label={"Drop a ruleset file to import over this ruleset"}
                >
                  <IconButton
                    ref={moreButtonRef}
                    aria-label={"More actions"}
                    aria-haspopup={"menu"}
                    aria-expanded={moreAnchor !== null}
                    disabled={importing || deleteChecking}
                    sx={{ minWidth: 44, minHeight: 44 }}
                  >
                    <MoreVertIcon />
                  </IconButton>
                </DropTarget>
              )}
            </Box>
          </Box>

          {isCreator && usage && (
            <RulesetUsageNotice
              campaignCount={campaignCount(usage)}
              campaignNames={usage.campaigns.named.map((c) => c.name)}
              otherCampaigns={usage.campaigns.others}
            />
          )}
          {importFailure && (
            <Alert severity={"error"} sx={{ mb: 2 }}>
              {importFailure}
            </Alert>
          )}
          {deleteFailure && (
            <Alert severity={"error"} sx={{ mb: 2 }}>
              {deleteFailure}
            </Alert>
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
              <RulesetContentTabs
                onAddMove={
                  isCreator && snapshot
                    ? () => setMoveForm({ kind: "add" })
                    : undefined
                }
                onEditMove={
                  isCreator && snapshot
                    ? (move) => setMoveForm({ kind: "edit", moveId: move._id })
                    : undefined
                }
                onRemoveMove={
                  isCreator && snapshot ? startRemoveMove : undefined
                }
                onAddOracleTable={
                  isCreator && snapshot
                    ? () => setOracleForm({ kind: "add" })
                    : undefined
                }
                onEditOracleTable={
                  isCreator && snapshot
                    ? (table) =>
                        setOracleForm({ kind: "edit", tableId: table._id })
                    : undefined
                }
                onRemoveOracleTable={
                  isCreator && snapshot ? startRemoveOracleTable : undefined
                }
                onAddAsset={
                  isCreator && snapshot
                    ? () => setAssetForm({ kind: "add" })
                    : undefined
                }
                onEditAsset={
                  isCreator && snapshot
                    ? (asset) =>
                        setAssetForm({ kind: "edit", assetId: asset._id })
                    : undefined
                }
                onRemoveAsset={
                  isCreator && snapshot ? startRemoveAsset : undefined
                }
                retiredAssetIds={retiredAssetIds}
                onRestoreAsset={
                  isCreator && snapshot
                    ? (asset) => void restoreRetiredAsset(asset)
                    : undefined
                }
                restoringAssetId={restoringAssetId}
                restoreError={restoreAssetError}
              />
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

          {isCreator && (
            <>
              <Menu
                open={moreAnchor !== null}
                anchorEl={moreAnchor}
                onClose={() => setMoreAnchor(null)}
              >
                <MenuItem
                  sx={{ minHeight: 44 }}
                  onClick={() => {
                    setMoreAnchor(null);
                    fileInputRef.current?.click();
                  }}
                >
                  Import over
                </MenuItem>
                <Divider />
                <MenuItem
                  sx={{ minHeight: 44, color: "error.main" }}
                  onClick={() => {
                    setMoreAnchor(null);
                    void startDelete();
                  }}
                >
                  Delete
                </MenuItem>
              </Menu>
              <input
                ref={fileInputRef}
                type={"file"}
                accept={RULESET_FILE_ACCEPT}
                hidden
                aria-label={"Import over ruleset file"}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) {
                    void handleImportFile(file);
                  }
                }}
              />
              <Dialog
                open={deleteDialog?.kind === "refused"}
                onClose={() => setDeleteDialog(null)}
                fullWidth
                maxWidth={"xs"}
              >
                <DialogTitle>{`Can't delete ${entry.name}`}</DialogTitle>
                <DialogContent>
                  {deleteDialog?.kind === "refused" &&
                    deleteDialog.sentences.map((sentence) => (
                      <DialogContentText
                        key={sentence}
                        sx={{ overflowWrap: "anywhere" }}
                      >
                        {sentence}
                      </DialogContentText>
                    ))}
                </DialogContent>
                <DialogActions>
                  <Button
                    variant={"contained"}
                    sx={{ minHeight: 44, minWidth: 44 }}
                    onClick={() => setDeleteDialog(null)}
                  >
                    OK
                  </Button>
                </DialogActions>
              </Dialog>
              <Dialog
                open={deleteDialog?.kind === "confirm"}
                onClose={deleting ? undefined : () => setDeleteDialog(null)}
                fullWidth
                maxWidth={"xs"}
              >
                <DialogTitle>{`Delete ${entry.name}?`}</DialogTitle>
                <DialogContent>
                  <DialogContentText>
                    This deletes the ruleset for good.
                  </DialogContentText>
                </DialogContent>
                <DialogActions>
                  <Button
                    color={"inherit"}
                    disabled={deleting}
                    sx={{ minHeight: 44, minWidth: 44 }}
                    onClick={() => setDeleteDialog(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant={"contained"}
                    color={"error"}
                    disabled={deleting}
                    sx={{ minHeight: 44, minWidth: 44 }}
                    onClick={() => void confirmDelete()}
                  >
                    Delete
                  </Button>
                </DialogActions>
              </Dialog>
            </>
          )}
          <CopyRulesetDialog
            open={copyOpen}
            sourceName={entry.name}
            onCopy={handleCopy}
            onClose={() => setCopyOpen(false)}
            failureText={copyFailure}
          />
          {isCreator && snapshot && moveChoices && moveForm && (
            <MoveDialog
              open
              title={moveForm.kind === "add" ? "Add move" : undefined}
              notice={usageNotice}
              draft={
                moveForm.kind === "edit" && editingMove
                  ? rulesetMoveToDraft(editingMove.move)
                  : undefined
              }
              choices={moveChoices}
              onSave={makeRulesetMoveSaveCallback({
                snapshot,
                rulesetId,
                refresh: refreshSnapshot,
                existingMoveId:
                  moveForm.kind === "edit" ? moveForm.moveId : undefined,
                onApplied: handleUndoApplied,
              })}
              onClose={() => setMoveForm(null)}
            />
          )}
          {moveRemove && (
            <RemoveConfirmation
              open
              itemName={moveRemove.move.name}
              usage={moveRemove.usage}
              consequence={removeConsequence}
              busy={moveRemoveBusy || !moveRemove.usageReady}
              error={moveRemoveError}
              onConfirm={() => void confirmRemoveMove()}
              onCancel={() => setMoveRemove(null)}
            />
          )}
          {isCreator && snapshot && oracleChoices && oracleForm && (
            <OracleTableDialog
              open
              title={oracleForm.kind === "add" ? "Add oracle table" : undefined}
              notice={usageNotice}
              draft={
                oracleForm.kind === "edit" && editingOracleTable
                  ? rulesetOracleTableToDraft(editingOracleTable.table)
                  : undefined
              }
              choices={oracleChoices}
              onSave={makeRulesetOracleTableSaveCallback({
                snapshot,
                rulesetId,
                refresh: refreshSnapshot,
                existingTableId:
                  oracleForm.kind === "edit" ? oracleForm.tableId : undefined,
                onApplied: handleUndoApplied,
              })}
              onClose={() => setOracleForm(null)}
            />
          )}
          {oracleRemove && (
            <RemoveConfirmation
              open
              itemName={oracleRemove.table.name}
              usage={oracleRemove.usage}
              consequence={oracleRemoveConsequence}
              busy={oracleRemoveBusy || !oracleRemove.usageReady}
              error={oracleRemoveError}
              onConfirm={() => void confirmRemoveOracleTable()}
              onCancel={() => setOracleRemove(null)}
            />
          )}
          {isCreator && snapshot && assetChoices && assetForm && (
            <AssetDialog
              open
              title={assetForm.kind === "add" ? "Add asset" : undefined}
              notice={usageNotice}
              draft={
                assetForm.kind === "edit" && editingAsset
                  ? rulesetAssetToDraft(editingAsset.asset)
                  : undefined
              }
              choices={assetChoices}
              onSave={makeRulesetAssetSaveCallback({
                snapshot,
                rulesetId,
                refresh: refreshSnapshot,
                existingAssetId:
                  assetForm.kind === "edit" ? assetForm.assetId : undefined,
                onApplied: handleUndoApplied,
              })}
              onClose={() => setAssetForm(null)}
            />
          )}
          {assetRemove && (
            <RemoveConfirmation
              open
              itemName={assetRemove.asset.name}
              usage={heldAssetUsage ? null : assetRemove.usage}
              consequence={assetRemoveConsequence}
              confirmLabel={
                heldAssetUsage && !assetRemove.retired ? "Retire" : "Remove"
              }
              refusalSentences={assetRemoveRefusalSentences}
              busy={assetRemoveBusy || !assetRemove.usageReady}
              error={assetRemoveError}
              onConfirm={() => void confirmRemoveAsset()}
              onCancel={() => setAssetRemove(null)}
            />
          )}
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
