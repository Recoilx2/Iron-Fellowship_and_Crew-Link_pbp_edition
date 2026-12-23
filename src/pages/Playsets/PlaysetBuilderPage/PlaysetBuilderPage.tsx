import { Alert, Box, LinearProgress, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { getPlaysetRow } from "api-calls/playsets/getPlaysetRow";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";
import { BuilderConversationArea } from "pages/Rulesets/RulesetBuilderPage/BuilderConversationArea";

type BuilderPageState =
  | { status: "loading" }
  | { status: "refused" }
  | { status: "failed" }
  | { status: "ready"; playsetName: string; playsetId: string };

/**
 * The builder page for one playset (#376): the one builder (decision
 * #359) aimed at a playset target, reusing the ruleset builder page's
 * conversation area and model picker. Only the playset's creator
 * opens it: anyone else sees a plain refusal and no area (decision
 * #397). A playset target shows the conversation area only for now --
 * its documents (#377) and proposal cards (#378) land in their own
 * tickets, so the ruleset page's documents and ruleset view areas
 * never show here.
 */
export function PlaysetBuilderPage() {
  const { playsetId } = useParams();
  const uid = useStore((store) => store.auth.uid);
  const [pageState, setPageState] = useState<BuilderPageState>({
    status: "loading",
  });

  useEffect(() => {
    let cancelled = false;
    if (!playsetId) {
      setPageState({ status: "refused" });
      return;
    }
    getPlaysetRow({ playsetId })
      .then((row) => {
        if (cancelled) {
          return;
        }
        if (!row || row.creator === null || row.creator !== uid) {
          setPageState({ status: "refused" });
          return;
        }
        setPageState({
          status: "ready",
          playsetName: row.name,
          playsetId,
        });
      })
      .catch((e) => {
        logError("PlaysetBuilderPage", e);
        if (!cancelled) {
          setPageState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [playsetId, uid]);

  if (pageState.status === "loading") {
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
      <Head title={"Builder for a playset"} />
      <PageHeader
        label={"Builder for a playset"}
        subLabel={
          pageState.status === "ready" ? pageState.playsetName : undefined
        }
      />
      <PageContent isPaper>
        {pageState.status === "refused" && (
          <Typography>
            Only this playset&apos;s creator can open its builder.
          </Typography>
        )}
        {pageState.status === "failed" && (
          <Alert severity={"error"}>Error loading this playset.</Alert>
        )}
        {pageState.status === "ready" && (
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              gap: 3,
              py: 1.5,
              px: { xs: 2, sm: 0 },
            }}
          >
            <BuilderConversationArea
              uid={uid}
              target={{ playsetId: pageState.playsetId }}
            />
          </Box>
        )}
      </PageContent>
    </>
  );
}
