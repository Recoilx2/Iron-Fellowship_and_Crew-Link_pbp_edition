import { Box, Button, Typography } from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useId, useState } from "react";

/** One kind of thing the builder's target holds (#752), with its names. */
export interface BuilderContentsSection {
  heading: string;
  items: string[];
}

/**
 * The builder side panels' contents rows (#752): one expandable row
 * per kind, each at least 44 px tall, reading "Moves (38)" collapsed
 * and its names once opened. Shared by the ruleset summary and the
 * adventure contents panel, so both read the same way beside the
 * conversation. An empty kind says so in words once opened.
 */
export function BuilderContentsRows(props: {
  sections: BuilderContentsSection[];
}) {
  const { sections } = props;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const prefix = useId().replace(/[^a-zA-Z0-9]/g, "");

  return (
    <Box>
      {sections.map((section) => {
        const open = expanded[section.heading] ?? false;
        const label = `${section.heading} (${section.items.length})`;
        const panelId = `${prefix}-${section.heading.replace(/\s+/g, "-").toLowerCase()}`;
        return (
          <Box
            key={section.heading}
            sx={{ borderBottom: 1, borderColor: "divider" }}
          >
            <Button
              fullWidth
              color={"inherit"}
              aria-label={label}
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() =>
                setExpanded((previous) => ({
                  ...previous,
                  [section.heading]: !open,
                }))
              }
              sx={{
                justifyContent: "space-between",
                minHeight: 44,
                px: 2,
                py: 1,
                textTransform: "none",
                textAlign: "left",
              }}
            >
              <Typography component={"span"}>{label}</Typography>
              <ExpandMoreIcon
                aria-hidden={true}
                sx={{
                  flexShrink: 0,
                  transform: open ? "rotate(180deg)" : "none",
                }}
              />
            </Button>
            {open && (
              <Box id={panelId} sx={{ px: 2, py: 1 }}>
                {section.items.length > 0 ? (
                  section.items.map((item, index) => (
                    <Typography
                      key={`${item}-${index}`}
                      variant={"body2"}
                      sx={{ overflowWrap: "anywhere", py: 0.25 }}
                    >
                      {item}
                    </Typography>
                  ))
                ) : (
                  <Typography variant={"body2"} color={"text.secondary"}>
                    Nothing here yet.
                  </Typography>
                )}
              </Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
