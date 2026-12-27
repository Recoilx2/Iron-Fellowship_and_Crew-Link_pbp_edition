import {
  Alert,
  Box,
  Button,
  Link,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { PageLoadingBar } from "components/shared/PageLoadingBar";
import { createPlayset } from "api-calls/playsets/createPlayset";
import { importPlaysetZip } from "api-calls/playsets/importPlayset";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";
import { constructPlaysetPath } from "pages/Playsets/routes";
import { useLoadCreatorDocuments, useLoadList } from "hooks/useLoadList";
import { useStore } from "stores/store";

/**
 * Every playset on the server (#389): its name, its description and who
 * created it -- "creator removed" when their account is gone, "creator
 * unknown" once their profile has been read and holds no name, and no
 * label while that read is still in flight. Any signed-in user creates
 * a playset from a name; the new playset is its creator's. Each name
 * opens that playset's own page (#362). Any signed-in user also
 * imports a playset export zip (#386) as a new playset of their own;
 * a refused file names its problem here and creates nothing.
 */
export function PlaysetsPage() {
  const uid = useStore((store) => store.auth.uid);
  const userMap = useStore((store) => store.users.userMap);

  const {
    items: playsets,
    loadFailed,
    reload: loadPlaysets,
  } = useLoadList(listPlaysets, "PlaysetsPage");
  useLoadCreatorDocuments(playsets);

  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) {
      return;
    }
    setCreating(true);
    try {
      await createPlayset({ name: trimmed });
      setName("");
      await loadPlaysets();
    } catch {
      // createPlayset already showed the generic failure message.
    } finally {
      setCreating(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setFileError(null);
    if (!uid) {
      setFileError("Sign in to import a playset.");
      return;
    }
    setImporting(true);
    try {
      await importPlaysetZip({ zip: file });
      await loadPlaysets();
    } catch (e) {
      setFileError(
        e instanceof Error ? e.message : "This playset could not be imported."
      );
    } finally {
      setImporting(false);
    }
  };

  if (playsets === null) {
    return <PageLoadingBar />;
  }

  return (
    <>
      <Head title={"Playsets"} />
      <PageHeader label={"Playsets"} />
      <PageContent isPaper>
        {loadFailed && (
          <Alert severity={"error"} sx={{ mb: 2 }}>
            Error loading playsets.
          </Alert>
        )}
        <Box
          component={"form"}
          onSubmit={handleCreate}
          sx={{ display: "flex", gap: 2, mb: 2, flexWrap: "wrap" }}
        >
          <TextField
            label={"Playset name"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            size={"small"}
            sx={{ flexGrow: 1, minWidth: 200 }}
          />
          <Button
            type={"submit"}
            variant={"contained"}
            disabled={!uid || creating || name.trim() === ""}
          >
            Create playset
          </Button>
        </Box>
        {fileError && (
          <Alert severity={"error"} sx={{ mb: 2 }}>
            {fileError}
          </Alert>
        )}
        <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 2 }}>
          <Button
            variant={"outlined"}
            aria-label={"Import playset"}
            disabled={!uid || importing}
            onClick={() => fileInputRef.current?.click()}
          >
            Import playset
          </Button>
        </Box>
        <input
          ref={fileInputRef}
          type={"file"}
          accept={".zip,application/zip"}
          hidden
          aria-label={"Import playset file"}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) {
              void handleImportFile(file);
            }
          }}
        />
        {playsets.length === 0 && !loadFailed ? (
          <Typography color={"text.secondary"} sx={{ pt: 2, px: { xs: 2, sm: 0 } }}>
            No playsets found.
          </Typography>
        ) : playsets.length === 0 ? null : (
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
                    px: { xs: 2, sm: 0 },
                  }}
                >
                  <Stack>
                    <Typography variant={"subtitle1"} component={"h2"}>
                      <Link
                        component={RouterLink}
                        to={constructPlaysetPath(playset.id)}
                      >
                        {playset.name}
                      </Link>
                    </Typography>
                    {playset.description && (
                      <Typography variant={"body2"} color={"text.secondary"}>
                        {playset.description}
                      </Typography>
                    )}
                    {label !== null && (
                      <Typography variant={"body2"} color={"text.secondary"}>
                        {label}
                      </Typography>
                    )}
                  </Stack>
                </Box>
              );
            })}
          </Box>
        )}
      </PageContent>
    </>
  );
}
