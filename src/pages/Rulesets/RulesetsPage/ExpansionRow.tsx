import { Box, Stack, Typography } from "@mui/material";
import { Link } from "react-router-dom";
import type { HomebrewCollectionDocument } from "api-calls/homebrew/_homebrewCollection.type";
import { constructHomebrewEditorPath } from "pages/Homebrew/routes";

/**
 * An expansion row in the Rulesets page's Expansions panel (#729): the
 * homebrew list page's rows, moved here. The name opens the expansion
 * editor, as the homebrew list's cards did; the summary says whether
 * the signed-in user edits the expansion or only views it. Homebrew
 * storage, records and the editor itself are unchanged.
 */
export function ExpansionRow(props: {
  collection: HomebrewCollectionDocument;
  uid?: string;
}) {
  const { collection, uid } = props;
  const canEdit = uid ? collection.editors.includes(uid) : false;

  return (
    <Box
      component={"li"}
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
      <Stack sx={{ minWidth: 0 }}>
        <Typography variant={"subtitle1"} component={"h2"}>
          <Typography
            component={Link}
            to={constructHomebrewEditorPath(collection.id)}
            color={"inherit"}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              textDecoration: "none",
              "&:hover": { textDecoration: "underline" },
              // A standalone link is a touch target on a phone, so the
              // shared layout check measures it: size it here, the way
              // the theme sizes the MUI controls (e2e/layoutCheck.ts).
              minHeight: { xs: 44, sm: "auto" },
              minWidth: { xs: 44, sm: "auto" },
            }}
          >
            {collection.title || "Unnamed Collection"}
          </Typography>
        </Typography>
        <Typography variant={"body2"} color={"text.secondary"}>
          {canEdit ? "You edit this expansion" : "You can view this expansion"}
        </Typography>
      </Stack>
    </Box>
  );
}
