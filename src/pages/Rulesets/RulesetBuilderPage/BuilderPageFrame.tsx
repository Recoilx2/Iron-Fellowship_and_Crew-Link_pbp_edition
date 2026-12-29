import {
  Alert,
  Box,
  Button,
  LinearProgress,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";

/** Where a builder page stands, from its target row read to ready. */
export type BuilderPageFrameStatus = "loading" | "refused" | "failed" | "ready";

/**
 * The frame both builder pages share (#376, decision #359: one
 * builder with a target; header style #751): the loading bar, the
 * head, and a header naming what is built -- a back link to the
 * target's page first, then the title "Builder", then the target's
 * kind and name -- over the creator-only refusal or the load failure
 * with no areas, and the flex row the ready page's areas sit in.
 * Each page owns its target read and creator check and hands this
 * frame its status and wording; the target decides which areas
 * show, as the ready children each page passes. The frame passes
 * the setup flag to its content, so the theme's 44 px phone touch
 * rule applies to the builder pages and what they open (#751).
 */
export function BuilderPageFrame(props: {
  headTitle: string;
  headerLabel: string;
  /** The target's kind and name under the title, ready pages only. */
  targetLine?: string;
  /** The target page's address, from its page address helper. */
  backPath?: string;
  /** The back link's words. */
  backLabel?: string;
  status: BuilderPageFrameStatus;
  /** The plain creator-only message a refused page shows (#397). */
  refusedText: string;
  /** The load-failure message a failed page shows. */
  failedText: string;
  /** The ready page's areas. */
  children?: ReactNode;
}) {
  const {
    headTitle,
    headerLabel,
    targetLine,
    backPath,
    backLabel,
    status,
    refusedText,
    failedText,
    children,
  } = props;

  if (status === "loading") {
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
      <Head title={headTitle} />
      <PageHeader
        label={
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
            }}
          >
            {backPath && (
              <Button
                component={Link}
                to={backPath}
                startIcon={<ArrowBackIcon />}
                color={"inherit"}
                sx={{ minHeight: 44, px: 0, alignSelf: "flex-start" }}
              >
                {backLabel ?? "Back"}
              </Button>
            )}
            <Typography
              variant={"h4"}
              component={"h1"}
              fontFamily={(theme) => theme.fontFamilyTitle}
            >
              {headerLabel}
            </Typography>
          </Box>
        }
        subLabel={
          status === "ready" && targetLine ? (
            <Typography
              variant={"h6"}
              component={"h2"}
              fontFamily={(theme) => theme.fontFamilyTitle}
              sx={{ overflowWrap: "anywhere" }}
            >
              {targetLine}
            </Typography>
          ) : undefined
        }
      />
      <PageContent isPaper setup>
        {status === "refused" && <Typography>{refusedText}</Typography>}
        {status === "failed" && (
          <Alert severity={"error"}>{failedText}</Alert>
        )}
        {status === "ready" && (
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              gap: 3,
              py: 1.5,
              px: { xs: 2, sm: 0 },
            }}
          >
            {children}
          </Box>
        )}
      </PageContent>
    </>
  );
}
