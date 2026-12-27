import { Alert, Box, Button, Typography } from "@mui/material";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { saveAs } from "file-saver";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { list as listRulesets, load as loadRuleset } from "data/rulesetCatalogue";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import {
  RULESET_FILE_MAX_BYTES,
  RULESET_FILE_TOO_LARGE_MESSAGE,
  parseRulesetFile,
  rulesetFileName,
  writeRulesetFile,
} from "data/rulesetFile";
import { deleteRuleset } from "api-calls/rulesets/deleteRuleset";
import type { HomebrewCollectionDocument } from "api-calls/homebrew/_homebrewCollection.type";
import { copyRuleset } from "api-calls/rulesets/copyRuleset";
import { importRuleset } from "api-calls/rulesets/importRuleset";
import { updateRuleset } from "api-calls/rulesets/updateRuleset";
import {
  constructRulesetBuilderPath,
  constructRulesetPath,
} from "pages/Rulesets/routes";
import { constructHomebrewEditorPath } from "pages/Homebrew/routes";
import { CreateExpansionDialog } from "pages/Homebrew/CreateExpansionDialog/CreateExpansionDialog";
import { RulesetPanel } from "pages/Rulesets/RulesetPage/RulesetPanel";
import { PanelRow, type PanelRowAction } from "./PanelRow";
import { CopyRulesetDialog } from "components/features/rulesets/CopyRulesetDialog";
import { NewRulesetDialog } from "components/features/rulesets/NewRulesetDialog";
import { DropTarget } from "components/shared/DropTarget";
import { PageLoadingBar } from "components/shared/PageLoadingBar";
import { useLoadCreatorDocuments, useLoadList } from "hooks/useLoadList";
import { useStore } from "stores/store";
import { logError, shownReference } from "functions/errorReference";

/** The import picker's own accept attribute, shared with the drop target. */
const RULESET_FILE_ACCEPT = "application/json,.json";

const SOURCE_LABELS: Record<RulesetCatalogueEntry["source"], string> = {
  "built-in": "Built-in",
  mounted: "Config file",
  user: "User ruleset",
};

/**
 * The one place for rules (#729): your rulesets, the built-in and
 * config-file rulesets, other GMs' rulesets, and the expansions (the
 * homebrew collections the homebrew list page used to list -- its
 * address now forwards here). Each ruleset's name opens its page; the
 * row actions are unchanged. New expansion opens the existing create
 * expansion dialog, which then opens the new expansion's editor.
 *
 * Every ruleset this server offers (#288): its name and where it came
 * from. A user ruleset names the user who made it, or marks an orphaned
 * one "creator removed" when their account is gone (#305). Only the user
 * who made a ruleset sees its delete action; deleting one a campaign or
 * character still uses is refused and the page says so, while any other
 * failure takes the usual generic message.
 *
 * Any ruleset copies to a new user ruleset the caller created (#314):
 * the copy loads through the catalogue, so built-in and config-file
 * rulesets copy too. Copy on a row asks for the new ruleset's name,
 * filled in as "Copy of <name>", and New ruleset (#735) asks which
 * ruleset to start from and a name; either opens the new ruleset's page.
 * Only the creator sees a ruleset's Open builder
 * action, linking to its builder page.
 *
 * Any ruleset exports to a file (#289) through the catalogue load and
 * the ruleset file module. A signed-in user imports a file as a new
 * ruleset they created, or over a ruleset they created -- the file
 * parses (and, over, its Datasworn id matches the ruleset's current
 * one, #305) before anything is saved, and a refusal names the first
 * problem on this page. Import as new ruleset also takes a dropped file
 * through the shared drop target, with the picker's own type and size
 * checks (#735).
 */
export function RulesetsPage() {
  const uid = useStore((store) => store.auth.uid);
  const userMap = useStore((store) => store.users.userMap);
  const sortedHomebrewIds = useStore(
    (store) => store.homebrew.sortedHomebrewCollectionIds
  );
  const homebrewCollections = useStore((store) => store.homebrew.collections);
  const homebrewLoading = useStore((store) => store.homebrew.loading);
  const homebrewError = useStore((store) => store.homebrew.error);

  const {
    items: entries,
    loadFailed,
    reload: loadEntries,
    setItems: setEntries,
  } = useLoadList(listRulesets, "RulesetsPage");
  useLoadCreatorDocuments(entries);
  const [inUseRulesetId, setInUseRulesetId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const navigate = useNavigate();
  // The ruleset a row's Copy asks a name for; kept while the dialog
  // fades out so its title does not flash empty.
  const [copyTarget, setCopyTarget] = useState<RulesetCatalogueEntry | null>(
    null
  );
  const [copyOpen, setCopyOpen] = useState(false);
  const [newRulesetOpen, setNewRulesetOpen] = useState(false);
  const [dialogFailure, setDialogFailure] = useState<string | undefined>();
  const [fileError, setFileError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [createExpansionOpen, setCreateExpansionOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The entry an import-over targets, set by its button before the file
  // picker opens; null means import as a new ruleset.
  const importTargetRef = useRef<RulesetCatalogueEntry | null>(null);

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

  const handleExport = async (entry: RulesetCatalogueEntry) => {
    setFileError(null);
    setExportingId(entry.id);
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
      logError("RulesetsPage", e);
      setFileError(`Could not export ${entry.name}.`);
    } finally {
      setExportingId(null);
    }
  };

  /**
   * Copies a ruleset under the chosen name and opens the new ruleset's
   * page. A failure sets `dialogFailure` (generic, with its "ref:" code)
   * and rethrows so the dialog stays open to retry.
   */
  const copyAs = async (
    entry: RulesetCatalogueEntry,
    name: string,
    verb: "copy" | "create"
  ) => {
    setDialogFailure(undefined);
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
        // copied_from references a rulesets row, so a source with no
        // row yet (a config-file ruleset the table has not caught up
        // with) copies with it null rather than failing the insert.
        copiedFrom: entry.hasRow ? entry.id : null,
        name,
      });
      setCopyOpen(false);
      setNewRulesetOpen(false);
      navigate(constructRulesetPath(copyId));
    } catch (e) {
      setDialogFailure(
        `Failed to ${verb} ruleset. (ref: ${shownReference(e)})`
      );
      throw e;
    }
  };

  const openCopyDialog = (entry: RulesetCatalogueEntry) => {
    setFileError(null);
    if (!uid) {
      setFileError("Sign in to copy a ruleset.");
      return;
    }
    setDialogFailure(undefined);
    setCopyTarget(entry);
    setCopyOpen(true);
  };

  const openImportPicker = (target: RulesetCatalogueEntry | null) => {
    importTargetRef.current = target;
    fileInputRef.current?.click();
  };

  const handleImportFile = async (file: File) => {
    const target = importTargetRef.current;
    setFileError(null);
    if (file.size > RULESET_FILE_MAX_BYTES) {
      setFileError(RULESET_FILE_TOO_LARGE_MESSAGE);
      return;
    }
    let contents;
    try {
      contents = parseRulesetFile(await file.text());
    } catch (e) {
      setFileError(
        e instanceof Error ? e.message : "Ruleset file could not be read."
      );
      return;
    }
    if (!uid) {
      setFileError("Sign in to import a ruleset.");
      return;
    }
    setImporting(true);
    try {
      if (target === null) {
        await importRuleset({
          creator: uid,
          name: contents.name,
          package: contents.package,
          settings: contents.settings,
        });
      } else {
        let currentDataswornId: string;
        try {
          currentDataswornId = (await loadRuleset(target.id)).package._id;
        } catch (e) {
          logError("RulesetsPage", e);
          setFileError(`Could not read ${target.name} to import over it.`);
          return;
        }
        if (currentDataswornId !== contents.package._id) {
          setFileError(
            `This file is for a different ruleset than ${target.name}: import it as a new ruleset instead.`
          );
          return;
        }
        await updateRuleset({
          rulesetId: target.id,
          name: contents.name,
          package: contents.package,
          settings: contents.settings,
        });
      }
      await loadEntries();
    } catch {
      // The import/update calls already showed the generic failure.
    } finally {
      setImporting(false);
    }
  };

  // A dropped file goes down the same path a picked one does, as a new
  // ruleset, never over one.
  const handleDroppedFile = (file: File) => {
    if (importing) {
      return;
    }
    importTargetRef.current = null;
    void handleImportFile(file);
  };

  if (entries === null) {
    return <PageLoadingBar />;
  }

  const yourEntries = entries.filter(
    (entry) => entry.source === "user" && entry.creator === uid
  );
  const builtInEntries = entries.filter((entry) => entry.source !== "user");
  const otherEntries = entries.filter(
    (entry) => entry.source === "user" && entry.creator !== uid
  );
  // The expansions the signed-in user edits or can view, as the
  // homebrew list page listed them, each opening its editor.
  const expansions = sortedHomebrewIds
    .map((id) => homebrewCollections[id]?.base)
    .filter(
      (base): base is HomebrewCollectionDocument => Boolean(base)
    );
  const collectionIds = Object.values(homebrewCollections)
    .map((collection) => collection.base?.id)
    .filter((id): id is string => Boolean(id));

  const rowActions = (entry: RulesetCatalogueEntry): PanelRowAction[] => {
    const isCreator = entry.creator !== null && entry.creator === uid;
    const actions: PanelRowAction[] = [
      {
        key: "copy",
        label: "Copy",
        ariaLabel: `Copy ${entry.name}`,
        onClick: () => openCopyDialog(entry),
      },
      {
        key: "export",
        label: "Export",
        ariaLabel: `Export ${entry.name}`,
        disabled: exportingId === entry.id,
        onClick: () => void handleExport(entry),
      },
    ];
    if (isCreator) {
      actions.push(
        {
          key: "builder",
          label: "Open builder",
          ariaLabel: `Open builder for ${entry.name}`,
          href: constructRulesetBuilderPath(entry.id),
        },
        {
          key: "import-over",
          label: "Import over",
          ariaLabel: `Import over ${entry.name}`,
          disabled: importing,
          onClick: () => openImportPicker(entry),
        },
        {
          key: "delete",
          label: "Delete",
          ariaLabel: `Delete ${entry.name}`,
          disabled: deletingId === entry.id,
          color: "error",
          onClick: () => handleDelete(entry),
        }
      );
    }
    return actions;
  };

  const rulesetRows = (rows: RulesetCatalogueEntry[]) => (
    <Box component={"ul"} sx={{ listStyle: "none", m: 0, p: 0 }}>
      {rows.map((entry) => (
        <PanelRow
          key={entry.id}
          name={entry.name}
          summary={sourceLabel(entry)}
          to={constructRulesetPath(entry.id)}
          actions={rowActions(entry)}
        />
      ))}
    </Box>
  );

  const emptyNote = (message: string) => (
    <Typography color={"text.secondary"} sx={{ px: 2, py: 1.5 }}>
      {message}
    </Typography>
  );

  return (
    <>
      <Head title={"Rulesets"} />
      <PageHeader label={"Rulesets"} />
      <PageContent isPaper setup>
        {loadFailed && <Alert severity={"error"}>Error loading your rulesets.</Alert>}
        {inUseRulesetId && (
          <Alert severity={"warning"} sx={{ mb: 2 }}>
            This ruleset is in use by a campaign or character
          </Alert>
        )}
        {fileError && (
          <Alert severity={"error"} sx={{ mb: 2 }}>
            {fileError}
          </Alert>
        )}
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-start",
            justifyContent: { sm: "space-between" },
            gap: 2,
            mb: 2,
          }}
        >
          <Typography color={"text.secondary"} sx={{ flex: "1 1 20rem" }}>
            Start a ruleset from any you can see, or bring one in from a file.
          </Typography>
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "flex-start",
              gap: 1,
              width: { xs: "100%", sm: "auto" },
            }}
          >
            <Button
              variant={"contained"}
              onClick={() => {
                setFileError(null);
                setDialogFailure(undefined);
                setNewRulesetOpen(true);
              }}
            >
              New ruleset
            </Button>
            <DropTarget
              accept={RULESET_FILE_ACCEPT}
              maxSizeBytes={RULESET_FILE_MAX_BYTES}
              maxSizeLabel={"25 MB"}
              acceptDescription={"a ruleset file (.json)"}
              subjectNoun={"file"}
              onFile={handleDroppedFile}
              onActivate={() => {
                if (!importing) {
                  openImportPicker(null);
                }
              }}
              label={"Import a ruleset file"}
            >
              <Button
                variant={"outlined"}
                aria-label={"Import as new ruleset"}
                disabled={importing}
              >
                Import as new ruleset
              </Button>
            </DropTarget>
          </Box>
        </Box>
        <input
          ref={fileInputRef}
          type={"file"}
          accept={"application/json,.json"}
          hidden
          aria-label={"Import ruleset file"}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) {
              void handleImportFile(file);
            }
          }}
        />
        <RulesetPanel heading={"Your rulesets"} headingId={"your-rulesets"}>
          {yourEntries.length === 0
            ? emptyNote("No rulesets of your own yet.")
            : rulesetRows(yourEntries)}
        </RulesetPanel>
        <RulesetPanel
          heading={"Built-in rulesets"}
          headingId={"built-in-rulesets"}
        >
          {builtInEntries.length === 0
            ? emptyNote("No built-in or config-file rulesets found.")
            : rulesetRows(builtInEntries)}
        </RulesetPanel>
        <RulesetPanel
          heading={"Other GMs' rulesets"}
          headingId={"other-gms-rulesets"}
        >
          {otherEntries.length === 0
            ? emptyNote("No other GMs' rulesets.")
            : rulesetRows(otherEntries)}
        </RulesetPanel>
        <RulesetPanel
          heading={"Expansions"}
          headingId={"expansions"}
          action={
            <Button
              variant={"outlined"}
              size={"small"}
              onClick={() => setCreateExpansionOpen(true)}
            >
              New expansion
            </Button>
          }
        >
          {homebrewError && (
            <Alert severity={"error"} sx={{ m: 2 }}>
              {homebrewError}
            </Alert>
          )}
          {homebrewLoading ? (
            emptyNote("Loading expansions…")
          ) : expansions.length === 0 ? (
            emptyNote("No expansions yet.")
          ) : (
            <Box component={"ul"} sx={{ listStyle: "none", m: 0, p: 0 }}>
              {expansions.map((collection) => (
                <PanelRow
                  key={collection.id}
                  name={collection.title || "Unnamed Collection"}
                  summary={
                    uid && collection.editors.includes(uid)
                      ? "You edit this expansion"
                      : "You can view this expansion"
                  }
                  to={constructHomebrewEditorPath(collection.id)}
                  actions={[]}
                />
              ))}
            </Box>
          )}
        </RulesetPanel>
        <NewRulesetDialog
          open={newRulesetOpen}
          entries={entries}
          uid={uid ?? null}
          onCreate={(source, name) => copyAs(source, name, "create")}
          onClose={() => setNewRulesetOpen(false)}
          failureText={dialogFailure}
        />
        <CopyRulesetDialog
          open={copyOpen}
          sourceName={copyTarget?.name ?? ""}
          onCopy={(name) =>
            copyTarget ? copyAs(copyTarget, name, "copy") : Promise.resolve()
          }
          onClose={() => setCopyOpen(false)}
          failureText={dialogFailure}
        />
        <CreateExpansionDialog
          open={createExpansionOpen}
          onClose={() => setCreateExpansionOpen(false)}
          ids={collectionIds}
        />
      </PageContent>
    </>
  );
}
