import { Alert, Box, LinearProgress, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";

/** Where a builder page stands, from its target row read to ready. */
export type BuilderPageFrameStatus = "loading" | "refused" | "failed" | "ready";

/**
 * The frame both builder pages share (#376, decision #359: one
 * builder with a target): the loading bar, the head and header
 * naming the target, the creator-only refusal or the load failure
 * with no areas, and the flex row the ready page's areas sit in.
 * Each page owns its target read and creator check and hands this
 * frame its status and wording; the target decides which areas
 * show, as the ready children each page passes.
 */
export function BuilderPageFrame(props: {
  headTitle: string;
  headerLabel: string;
  /** The target's name under the header, ready pages only. */
  targetName?: string;
  status: BuilderPageFrameStatus;
  /** The plain creator-only message a refused page shows (#397). */
  refusedText: string;
  /** The load-failure message a failed page shows. */
  failedText: string;
  /** The ready page's areas. */
  children?: ReactNode;
}) {
  const { headTitle, headerLabel, targetName, status, refusedText, failedText, children } =
    props;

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
        label={headerLabel}
        subLabel={status === "ready" ? targetName : undefined}
      />
      <PageContent isPaper>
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
