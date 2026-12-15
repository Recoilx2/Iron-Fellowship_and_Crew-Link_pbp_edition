import { Alert, Box, LinearProgress, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Head } from "providers/HeadProvider/Head";
import { PageContent } from "components/shared/Layout/PageContent";
import { PageHeader } from "components/shared/Layout/PageHeader";
import { getRulesetRow } from "api-calls/rulesets/getRulesetRow";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";
import type {
  RulesetContent,
  RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import {
  BuilderConversationArea,
  type AppliedRulesetSnapshot,
} from "./BuilderConversationArea";
import { BuilderDocumentsArea } from "./BuilderDocumentsArea";
import { BuilderRulesetViewArea } from "./BuilderRulesetViewArea";

type BuilderPageState =
  | { status: "loading" }
  | { status: "refused" }
  | { status: "failed" }
  | {
      status: "ready";
      rulesetName: string;
      rulesetId: string;
      /**
       * The ruleset snapshot the page read on open: the content and
       * settings the conversation area hosts proposal cards against,
       * and the `updated_at` they were read at. An applied proposal
       * replaces it (ticket #321), so the next card computes against
       * the ruleset as it then stands.
       */
      rulesetContent: RulesetContent;
      rulesetSettings: RulesetSettings;
      rulesetUpdatedAt: string;
    };

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * The builder page for one ruleset (#314), laid out in three areas --
 * conversation, documents and the ruleset view -- as separate
 * components later builder tickets each fill. Only the ruleset's
 * creator opens it: anyone else sees a plain refusal, and no area.
 */
export function RulesetBuilderPage() {
  const { rulesetId } = useParams();
  const uid = useStore((store) => store.auth.uid);
  const [pageState, setPageState] = useState<BuilderPageState>({
    status: "loading",
  });

  useEffect(() => {
    let cancelled = false;
    if (!rulesetId) {
      setPageState({ status: "refused" });
      return;
    }
    getRulesetRow({ rulesetId })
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
          rulesetName: row.name,
          rulesetId,
          rulesetContent: asRecord(row.content),
          rulesetSettings: asRecord(row.settings),
          rulesetUpdatedAt: row.updated_at ?? "",
        });
      })
      .catch((e) => {
        logError("RulesetBuilderPage", e);
        if (!cancelled) {
          setPageState({ status: "failed" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rulesetId, uid]);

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
      <Head title={"Ruleset builder"} />
      <PageHeader
        label={"Ruleset builder"}
        subLabel={
          pageState.status === "ready" ? pageState.rulesetName : undefined
        }
      />
      <PageContent isPaper>
        {pageState.status === "refused" && (
          <Typography>
            Only this ruleset&apos;s creator can open its builder.
          </Typography>
        )}
        {pageState.status === "failed" && (
          <Alert severity={"error"}>Error loading this ruleset.</Alert>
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
              rulesetId={pageState.rulesetId}
              rulesetContent={pageState.rulesetContent}
              rulesetSettings={pageState.rulesetSettings}
              rulesetUpdatedAt={pageState.rulesetUpdatedAt}
              onRulesetApplied={(applied: AppliedRulesetSnapshot) =>
                setPageState((previous) =>
                  previous.status === "ready"
                    ? {
                        ...previous,
                        rulesetContent: applied.content,
                        rulesetSettings: applied.settings,
                        rulesetUpdatedAt: applied.updatedAt,
                      }
                    : previous
                )
              }
            />
            <BuilderDocumentsArea
              uid={uid}
              rulesetId={pageState.rulesetId}
            />
            <BuilderRulesetViewArea rulesetName={pageState.rulesetName} />
          </Box>
        )}
      </PageContent>
    </>
  );
}
