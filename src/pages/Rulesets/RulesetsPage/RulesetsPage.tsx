import { Alert, Box, Button, LinearProgress, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { copyRuleset } from "api-calls/rulesets/copyRuleset";
import { importRuleset } from "api-calls/rulesets/importRuleset";
import { updateRuleset } from "api-calls/rulesets/updateRuleset";
import { constructRulesetBuilderPath } from "pages/Rulesets/routes";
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
 *
 * Any ruleset copies to a new user ruleset the caller created (#314):
 * the copy loads through the catalogue, so built-in and config-file
 * rulesets copy too. Only the creator sees a ruleset's Open builder
 * action, linking to its builder page.
 *
 * Any ruleset exports to a file (#289) through the catalogue load and
 * the ruleset file module. A signed-in user imports a file as a new
 * ruleset they created, or over a ruleset they created -- the file
 * parses (and, over, its Datasworn id matches the ruleset's current
 * one, #305) before anything is saved, and a refusal names the first
 * problem on this page.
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
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The entry an import-over targets, set by its button before the file
  // picker opens; null means import as a new ruleset.
  const importTargetRef = useRef<RulesetCatalogueEntry | null>(null);

  const loadEntries = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      try {
        const loaded = await listRulesets();
        if (!isCancelled()) {
          setLoadFailed(false);
          setEntries(loaded);
        }
      } catch (e) {
        logError("RulesetsPage", e);
        if (!isCancelled()) {
          setLoadFailed(true);
          setEntries([]);
        }
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    loadEntries(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadEntries]);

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

  const handleCopy = async (entry: RulesetCatalogueEntry) => {
    setFileError(null);
    if (!uid) {
      setFileError("Sign in to copy a ruleset.");
      return;
    }
    setCopyingId(entry.id);
    try {
      let loaded;
      try {
        loaded = await loadRuleset(entry.id);
      } catch (e) {
        logError("RulesetsPage", e);
        setFileError(`Could not copy ${entry.name}.`);
        return;
      }
      try {
        await copyRuleset({
          creator: uid,
          sourceName: loaded.name,
          package: loaded.package,
          settings: loaded.settings,
          // copied_from references a rulesets row, so a source with no
          // row yet (a config-file ruleset the table has not caught up
          // with) copies with it null rather than failing the insert.
          copiedFrom: entry.hasRow ? entry.id : null,
        });
      } catch {
        // The copy call already showed the generic failure message.
        return;
      }
      await loadEntries();
    } finally {
      setCopyingId(null);
    }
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
        {fileError && (
          <Alert severity={"error"} sx={{ mb: 2 }}>
            {fileError}
          </Alert>
        )}
        <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 2 }}>
          <Button
            variant={"outlined"}
            aria-label={"Import as new ruleset"}
            disabled={importing}
            onClick={() => openImportPicker(null)}
          >
            Import as new ruleset
          </Button>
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
                  flexWrap: "wrap",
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
                <Stack
                  direction={"row"}
                  spacing={1}
                  sx={{ flexWrap: "wrap", justifyContent: "flex-end" }}
                >
                  <Button
                    variant={"outlined"}
                    size={"small"}
                    aria-label={`Copy ${entry.name}`}
                    disabled={copyingId === entry.id}
                    onClick={() => void handleCopy(entry)}
                  >
                    Copy
                  </Button>
                  <Button
                    variant={"outlined"}
                    size={"small"}
                    aria-label={`Export ${entry.name}`}
                    disabled={exportingId === entry.id}
                    onClick={() => void handleExport(entry)}
                  >
                    Export
                  </Button>
                  {entry.creator !== null && entry.creator === uid && (
                    <>
                      <Button
                        variant={"outlined"}
                        size={"small"}
                        aria-label={`Open builder for ${entry.name}`}
                        href={constructRulesetBuilderPath(entry.id)}
                      >
                        Open builder
                      </Button>
                      <Button
                        variant={"outlined"}
                        size={"small"}
                        aria-label={`Import over ${entry.name}`}
                        disabled={importing}
                        onClick={() => openImportPicker(entry)}
                      >
                        Import over
                      </Button>
                      <Button
                        variant={"outlined"}
                        color={"error"}
                        size={"small"}
                        aria-label={`Delete ${entry.name}`}
                        disabled={deletingId === entry.id}
                        onClick={() => handleDelete(entry)}
                      >
                        Delete
                      </Button>
                    </>
                  )}
                </Stack>
              </Box>
            ))}
          </Box>
        )}
      </PageContent>
    </>
  );
}
