import {
  Box,
  Button,
  Chip,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { PlaysetPictureTableRow } from "api-calls/playsets/adventureKinds/pictureKind";
import {
  PICTURE_KIND_CHIPS,
  type PictureKindFilter,
} from "api-calls/playsets/playsetPictures";
import { usePictureImageUrl } from "./usePictureImageUrl";

/**
 * The picture library's grid (#843, spec #708): every picture's small
 * preview, newest first, with its caption under it and a chip when it
 * is revealed at start, above a search box and the kind chips. About
 * five previews a row on desktop and two on a phone; the chips wrap
 * rather than scroll off a narrow screen. Choosing a picture opens it.
 *
 * It knows nothing about the side it shows: the caller passes the
 * records, the search and kind it is filtering by, and what choosing
 * one does, so the campaign's Pictures tab and the library picker
 * reuse it with their own calls.
 */

export type PictureGridStatus = "loading" | "failed" | "ready";

export interface PictureLibraryGridProps {
  /** The pictures to show, newest first, as the caller loaded them. */
  records: PlaysetPictureTableRow[];
  search: string;
  onSearchChange: (search: string) => void;
  kind: PictureKindFilter;
  onKindChange: (kind: PictureKindFilter) => void;
  onChoose: (picture: PlaysetPictureTableRow) => void;
  /** How many pictures the library holds, whatever the search shows. */
  total: number;
  status: PictureGridStatus;
  /** What an empty library says; a search that finds nothing says so itself. */
  emptyText: string;
}

/** One picture's card: its preview, its caption and, when revealed at start, its chip. */
function PictureCard(props: {
  picture: PlaysetPictureTableRow;
  onChoose: (picture: PlaysetPictureTableRow) => void;
}) {
  const { picture } = props;
  const previewUrl = usePictureImageUrl(picture, "preview");
  const name = picture.caption || picture.original_file_name;

  return (
    <Button
      variant={"outlined"}
      onClick={() => props.onChoose(picture)}
      aria-label={name}
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        justifyContent: "flex-start",
        textTransform: "none",
        textAlign: "left",
        color: "text.primary",
        borderColor: "divider",
        bgcolor: "background.paper",
        p: 0,
        minHeight: 44,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      <Box
        sx={{
          aspectRatio: "4 / 3",
          width: "100%",
          bgcolor: "action.hover",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        {previewUrl ? (
          <Box
            component={"img"}
            src={previewUrl}
            alt={""}
            sx={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : null}
      </Box>
      <Stack spacing={0.5} sx={{ p: 1, minWidth: 0, width: "100%" }}>
        <Typography
          variant={"subtitle2"}
          component={"span"}
          sx={{ overflowWrap: "anywhere" }}
        >
          {name}
        </Typography>
        {picture.shared_with_players && (
          <Box>
            <Chip size={"small"} color={"primary"} label={"Revealed at start"} />
          </Box>
        )}
      </Stack>
    </Button>
  );
}

export function PictureLibraryGrid(props: PictureLibraryGridProps) {
  const noMatches = props.status === "ready" && props.records.length === 0;

  return (
    <Box>
      <Typography variant={"h6"} component={"h3"} sx={{ mb: 2 }}>
        {`Library (${props.total})`}
      </Typography>
      <TextField
        label={"Search by name, caption or tag"}
        placeholder={"Search by name, caption or tag"}
        value={props.search}
        onChange={(event) => props.onSearchChange(event.target.value)}
        fullWidth
        size={"small"}
        sx={{ mb: 2 }}
      />
      <Stack
        direction={"row"}
        spacing={1}
        useFlexGap
        flexWrap={"wrap"}
        sx={{ mb: 2 }}
      >
        {PICTURE_KIND_CHIPS.map((chip) => {
          const selected = props.kind === chip.value;
          return (
            <Chip
              key={chip.value}
              label={chip.label}
              onClick={() => props.onKindChange(chip.value)}
              color={selected ? "primary" : "default"}
              variant={selected ? "filled" : "outlined"}
              aria-pressed={selected}
              // A touch target both ways: the shortest chip ("All") is
              // narrower than 44 px at the theme's label size.
              sx={{ minHeight: 44, minWidth: 44 }}
            />
          );
        })}
      </Stack>
      {props.status === "loading" && (
        <Typography variant={"body2"} color={"text.secondary"}>
          {"Loading pictures…"}
        </Typography>
      )}
      {props.status === "failed" && (
        <Typography variant={"body2"} color={"error"}>
          {"Pictures could not be loaded."}
        </Typography>
      )}
      {noMatches && (
        <Typography variant={"body2"} color={"text.secondary"}>
          {props.search.trim().length > 0 || props.kind !== "all"
            ? "No pictures match."
            : props.emptyText}
        </Typography>
      )}
      {props.records.length > 0 && (
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "repeat(2, minmax(0, 1fr))",
              sm: "repeat(3, minmax(0, 1fr))",
              md: "repeat(5, minmax(0, 1fr))",
            },
            gap: 1.5,
          }}
        >
          {props.records.map((picture) => (
            <PictureCard
              key={picture.id}
              picture={picture}
              onChoose={props.onChoose}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}
