import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { createPlayset } from "api-calls/playsets/createPlayset";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";

/**
 * Every playset on the server (#389): its name, its description and who
 * created it (or "creator removed" when their account is gone). Any
 * signed-in user creates a playset from a name; the new playset is its
 * creator's. The playset's own page arrives in a later ticket.
 */
export function PlaysetsPage() {
  const uid = useStore((store) => store.auth.uid);
  const userMap = useStore((store) => store.users.userMap);
  const loadUserDocuments = useStore(
    (store) => store.users.loadUserDocuments
  );

  const [playsets, setPlaysets] = useState<PlaysetTableRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);

  const loadPlaysets = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      try {
        const loaded = await listPlaysets();
        if (!isCancelled()) {
          setLoadFailed(false);
          setPlaysets(loaded);
        }
      } catch (e) {
        logError("PlaysetsPage", e);
        if (!isCancelled()) {
          setLoadFailed(true);
          setPlaysets([]);
        }
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    loadPlaysets(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadPlaysets]);

  useEffect(() => {
    if (!playsets) {
      return;
    }
    const creatorIds = playsets
      .map((playset) => playset.creator)
      .filter((creator): creator is string => creator !== null);
    if (creatorIds.length > 0) {
      loadUserDocuments(creatorIds);
    }
  }, [playsets, loadUserDocuments]);

  const creatorLabel = (playset: PlaysetTableRow): string => {
    if (playset.creator === null) {
      return "creator removed";
    }
    const creatorName = userMap[playset.creator]?.doc?.displayName;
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

  if (playsets === null) {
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
                      {playset.name}
                    </Typography>
                    {playset.description && (
                      <Typography variant={"body2"} color={"text.secondary"}>
                        {playset.description}
                      </Typography>
                    )}
                    {label && (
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
