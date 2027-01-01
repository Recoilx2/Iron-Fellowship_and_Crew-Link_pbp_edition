import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  Link,
  Paper,
  Stack,
  Switch,
  Typography,
} from "@mui/material";
import ExploreIcon from "@mui/icons-material/Explore";
import { useEffect, useRef, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { PageLoadingBar } from "components/shared/PageLoadingBar";
import { standaloneLinkSx } from "components/shared/Layout/standaloneLinkSx";
import { DropTarget } from "components/shared/DropTarget";
import { createPlayset } from "api-calls/playsets/createPlayset";
import {
  MAX_PACKAGE_ZIP_SIZE,
  MAX_PACKAGE_ZIP_SIZE_LABEL,
  PACKAGE_ZIP_ACCEPT,
} from "api-calls/playsets/packageZip";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";
import { constructPlaysetPath } from "pages/Playsets/routes";
import { useLoadCreatorDocuments, useLoadList } from "hooks/useLoadList";
import { useStore } from "stores/store";
import { shownReference } from "functions/errorReference";
import { NewAdventureDialog } from "./NewAdventureDialog";
import { PackageImportDialog } from "./PackageImportDialog";

/**
 * Every adventure on the server (#389, #733): its name, its
 * description and who created it -- "creator removed" when their
 * account is gone, "creator unknown" once their profile has been
 * read and holds no name, and no chip while that read is still in
 * flight. Any signed-in user creates an adventure from a name in
 * the New adventure dialog; the new adventure is its creator's and
 * its page opens. Each name opens that adventure's own page (#362).
 * Any signed-in user also imports an adventure package zip (#871),
 * picked or dropped on Import adventure through the shared drop
 * target: the import dialog reads the package (an old playset export
 * upgrades on the way in), shows every problem at once or a summary
 * of what it holds, and on Import lands it as a new adventure of the
 * importer's own and opens it.
 */
export function PlaysetsPage() {
  const uid = useStore((store) => store.auth.uid);
  const userMap = useStore((store) => store.users.userMap);
  const navigate = useNavigate();

  // Archived adventures stay out of the list until Show archived is
  // on (#833): the switch rides in the list call's query parameters,
  // and flipping it reloads with the new choice.
  const [showArchived, setShowArchived] = useState(false);
  const {
    items: playsets,
    loadFailed,
    reload: loadPlaysets,
  } = useLoadList(
    () => listPlaysets({ includeArchived: showArchived }),
    "PlaysetsPage"
  );
  useLoadCreatorDocuments(playsets);

  const firstLoadRef = useRef(true);
  useEffect(() => {
    if (firstLoadRef.current) {
      firstLoadRef.current = false;
      return;
    }
    void loadPlaysets();
  }, [showArchived, loadPlaysets]);

  const [newOpen, setNewOpen] = useState(false);
  const [dialogFailure, setDialogFailure] = useState<string | undefined>();
  // The zip being imported, and whether its dialog is open: the
  // dialog reads it, shows its problems or its summary, and imports.
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const creatorLabel = (playset: PlaysetTableRow): string | null => {
    if (playset.creator === null) {
      return "creator removed";
    }
    const creator = userMap[playset.creator];
    if (!creator || creator.loading) {
      return null;
    }
    const creatorName = creator.doc?.displayName;
    return creatorName ? `by ${creatorName}` : "creator unknown";
  };

  const openNewAdventure = () => {
    setDialogFailure(undefined);
    setNewOpen(true);
  };

  /**
   * Creates the adventure under the chosen name and opens its page.
   * A failure sets `dialogFailure` (generic, with its "ref:" code)
   * and rethrows so the dialog stays open to retry.
   */
  const handleCreate = async (name: string) => {
    setDialogFailure(undefined);
    try {
      if (!uid) {
        throw new Error("Creating an adventure needs a signed-in user.");
      }
      const created = await createPlayset({ name });
      setNewOpen(false);
      navigate(constructPlaysetPath(created.id));
    } catch (e) {
      setDialogFailure(
        `Failed to create adventure. (ref: ${shownReference(e)})`
      );
      throw e;
    }
  };

  /**
   * Opens the import dialog on the picked or dropped zip (#871). The
   * dialog does the reading, the checks and the import itself, so
   * this page only holds which zip it has and where a finished
   * import lands.
   */
  const handleImportFile = (file: File) => {
    if (importOpen) {
      return;
    }
    setImportFile(file);
    setImportOpen(true);
  };

  /** A dropped file goes down the same path a picked one does. */
  const handleDroppedFile = handleImportFile;

  const closeImport = () => {
    setImportOpen(false);
    setImportFile(null);
  };

  /**
   * The import finished: close the dialog, reload the list so the new
   * adventure shows, and open it.
   */
  const handleImported = async (playsetId: string) => {
    closeImport();
    await loadPlaysets();
    navigate(constructPlaysetPath(playsetId));
  };

  if (playsets === null) {
    return <PageLoadingBar />;
  }

  return (
    <>
      <Head title={"Adventures"} />
      <PageHeader>
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 2,
            width: "100%",
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography
              variant={"h4"}
              component={"h1"}
              fontFamily={(theme) => theme.fontFamilyTitle}
            >
              Adventures
            </Typography>
            <Typography
              variant={"h6"}
              component={"p"}
              fontFamily={(theme) => theme.fontFamilyTitle}
            >
              An adventure holds the people, places, lore and tables a
              campaign starts from.
            </Typography>
          </Box>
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
              disabled={!uid}
              onClick={openNewAdventure}
            >
              New adventure
            </Button>
            <DropTarget
              accept={PACKAGE_ZIP_ACCEPT}
              maxSizeBytes={MAX_PACKAGE_ZIP_SIZE}
              maxSizeLabel={MAX_PACKAGE_ZIP_SIZE_LABEL}
              acceptDescription={"an adventure zip"}
              subjectNoun={"adventure zip"}
              onFile={handleDroppedFile}
              onActivate={() => {
                if (!importOpen) {
                  fileInputRef.current?.click();
                }
              }}
              label={"Import an adventure zip"}
            >
              <Button
                variant={"outlined"}
                aria-label={"Import adventure"}
                disabled={!uid || importOpen}
              >
                Import adventure
              </Button>
            </DropTarget>
          </Box>
        </Box>
      </PageHeader>
      <PageContent isPaper setup>
        {loadFailed && (
          <Alert severity={"error"} sx={{ mb: 2 }}>
            Error loading adventures.
          </Alert>
        )}
        <input
          ref={fileInputRef}
          type={"file"}
          accept={PACKAGE_ZIP_ACCEPT}
          hidden
          aria-label={"Import adventure file"}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) {
              handleImportFile(file);
            }
          }}
        />
        <Box
          sx={{
            display: "flex",
            justifyContent: { xs: "flex-start", sm: "flex-end" },
            mb: 2,
          }}
        >
          <FormControlLabel
            control={
              <Switch
                checked={showArchived}
                onChange={(event) =>
                  setShowArchived(event.target.checked)
                }
              />
            }
            label={"Show archived"}
            sx={{ minHeight: 44, m: 0 }}
          />
        </Box>
        {playsets.length === 0 && !loadFailed ? (
          <Box
            sx={{
              border: "1px dashed",
              borderColor: "divider",
              borderRadius: 1,
              px: 2,
              py: 4,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 1.5,
              textAlign: "center",
            }}
          >
            <ExploreIcon
              aria-hidden
              color={"secondary"}
              sx={{ fontSize: 40 }}
            />
            <Typography color={"text.secondary"}>
              Your first adventure will hold the people, places, lore and
              tables a campaign starts from.
            </Typography>
            <Button
              variant={"contained"}
              disabled={!uid}
              onClick={openNewAdventure}
            >
              New adventure
            </Button>
          </Box>
        ) : playsets.length === 0 ? null : (
          <Paper
            variant={"outlined"}
            component={"section"}
            sx={{ bgcolor: "background.paper", overflow: "hidden" }}
          >
            <Box component={"ul"} sx={{ listStyle: "none", m: 0, p: 0 }}>
              {playsets.map((playset) => {
                const label = creatorLabel(playset);
                return (
                  <Box
                    component={"li"}
                    key={playset.id}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 2,
                      py: 1.5,
                      px: 2,
                    }}
                  >
                    <Stack sx={{ minWidth: 0, flexGrow: 1 }}>
                      <Typography variant={"subtitle1"} component={"h2"}>
                        <Link
                          component={RouterLink}
                          to={constructPlaysetPath(playset.id)}
                          color={"inherit"}
                          sx={standaloneLinkSx}
                        >
                          {playset.name}
                        </Link>
                      </Typography>
                      {playset.description && (
                        <Typography
                          variant={"body2"}
                          color={"text.secondary"}
                        >
                          {playset.description}
                        </Typography>
                      )}
                    </Stack>
                    <Box
                      sx={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 1,
                        flexShrink: 0,
                      }}
                    >
                      {Boolean(playset.archived_at) && (
                        <Chip
                          size={"small"}
                          variant={"outlined"}
                          label={"Archived"}
                        />
                      )}
                      {label !== null && (
                        <Chip
                          size={"small"}
                          variant={"outlined"}
                          label={label}
                        />
                      )}
                    </Box>
                  </Box>
                );
              })}
            </Box>
          </Paper>
        )}
        <NewAdventureDialog
          open={newOpen}
          onCreate={handleCreate}
          onClose={() => setNewOpen(false)}
          failureText={dialogFailure}
        />
        <PackageImportDialog
          open={importOpen}
          file={importFile}
          onClose={closeImport}
          onImported={(playsetId) => void handleImported(playsetId)}
        />
      </PageContent>
    </>
  );
}
