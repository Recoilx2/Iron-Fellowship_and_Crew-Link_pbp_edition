import { Box } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { logError } from "functions/errorReference";
import type { PlaysetPictureTableRow } from "api-calls/playsets/adventureKinds/pictureKind";
import {
  adventurePictureAdapter,
  countPlaysetPictures,
  listPlaysetPictures,
  type PictureKindFilter,
} from "api-calls/playsets/playsetPictures";
import {
  PictureLibraryGrid,
  type PictureGridStatus,
} from "components/features/pictures/PictureLibraryGrid";
import { PictureForm } from "components/features/pictures/PictureForm";
import { PlaysetSectionTitleRow } from "./PlaysetItemSection";

/**
 * The adventure page's Pictures section (#843, spec #708): its
 * creator's picture library — the grid of previews with its search
 * and kind chips, and the picture form a picture opens. The section's
 * count in the section list is the whole library's size, whatever the
 * search shows.
 *
 * The library is the creator's alone: another signed-in user never
 * sees this section (the content area renders the sections for the
 * creator only), and the database's row rules answer anyone who asks
 * directly.
 */
export function PlaysetPictures(props: {
  playsetId: string;
  onCountChange?: (count: number) => void;
}) {
  const { playsetId, onCountChange } = props;
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<PictureKindFilter>("all");
  const [records, setRecords] = useState<PlaysetPictureTableRow[]>([]);
  const [status, setStatus] = useState<PictureGridStatus>("loading");
  const [total, setTotal] = useState(0);
  // Bumped by a landed save or delete, so the grid reloads.
  const [refreshKey, setRefreshKey] = useState(0);
  const [chosen, setChosen] = useState<PlaysetPictureTableRow | undefined>(
    undefined
  );

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    listPlaysetPictures({ playsetId, search, kind })
      .then((rows) => {
        if (!cancelled) {
          setRecords(rows);
          setStatus("ready");
        }
      })
      .catch((e) => {
        logError("PlaysetPictures", e);
        if (!cancelled) {
          setStatus("failed");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId, search, kind, refreshKey]);

  useEffect(() => {
    let cancelled = false;
    countPlaysetPictures({ playsetId })
      .then((count) => {
        if (!cancelled) {
          setTotal(count);
        }
      })
      .catch((e) => {
        logError("PlaysetPictures", e);
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId, refreshKey]);

  useEffect(() => {
    onCountChange?.(total);
  }, [total, onCountChange]);

  const closeForm = useCallback(() => {
    setChosen(undefined);
    setRefreshKey((key) => key + 1);
  }, []);

  return (
    <Box>
      <PlaysetSectionTitleRow title={"Pictures"} />
      <Box sx={{ px: 2, py: 2 }}>
        <PictureLibraryGrid
          records={records}
          search={search}
          onSearchChange={setSearch}
          kind={kind}
          onKindChange={setKind}
          onChoose={setChosen}
          total={total}
          status={status}
          emptyText={"No pictures yet."}
        />
      </Box>
      {chosen && (
        <PictureForm
          picture={chosen}
          adapter={adventurePictureAdapter(chosen)}
          onClose={closeForm}
        />
      )}
    </Box>
  );
}
