import { Alert, Box, LinearProgress, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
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
import { asRecord } from "./asRecord";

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

/**
 * The snapshot one ruleset row carries for the proposal cards, or
 * null when the row lacks the `updated_at` the apply function checks
 * (#320): a listing row, say, which never selects it. Such a read is
 * incomplete for this page -- never an empty timestamp to send.
 */
function snapshotFromRow(row: {
  content: unknown;
  settings: unknown;
  updated_at?: string;
}): AppliedRulesetSnapshot | null {
  if (!row.updated_at) {
    return null;
  }
  return {
    content: asRecord(row.content) ?? {},
    settings: asRecord(row.settings) ?? {},
    updatedAt: row.updated_at,
  };
}

/**
 * The builder page for one ruleset (#314), laid out in three areas --
 * conversation, documents and the ruleset view -- as separate
 * components. Only the ruleset's creator opens it: anyone else sees
 * a plain refusal, and no area. The page owns the ruleset snapshot
 * (content, settings and `updated_at`) both applying areas move: an
 * applied proposal (#321) or an undo (#322) hands its new snapshot
 * back through the one handler, and every area then reads the
 * ruleset as it stands.
 */
export function RulesetBuilderPage() {
  const { rulesetId } = useParams();
  const uid = useStore((store) => store.auth.uid);
  const [pageState, setPageState] = useState<BuilderPageState>({
    status: "loading",
  });
  // The documents ticked for the conversation (#326): page state,
  // sent with every chat request and never saved (decision #328).
  // A new ruleset starts unticked.
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>(
    []
  );

  useEffect(() => {
    setSelectedDocumentIds([]);
  }, [rulesetId]);

  const handleSelectedDocumentIdsChange = useCallback((ids: string[]) => {
    setSelectedDocumentIds(ids);
  }, []);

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
        const snapshot = snapshotFromRow(row);
        if (!snapshot) {
          setPageState({ status: "failed" });
          return;
        }
        setPageState({
          status: "ready",
          rulesetName: row.name,
          rulesetId,
          rulesetContent: snapshot.content,
          rulesetSettings: snapshot.settings,
          rulesetUpdatedAt: snapshot.updatedAt,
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

  // A refused apply may mean the ruleset changed under this page:
  // re-read its row and move the ready snapshot to what stands now,
  // so the card's retry computes and applies against current
  // content. A failed, foreign or timestamp-less read hands back
  // null and leaves the snapshot (and the card's refusal) alone.
  const refreshRulesetSnapshot =
    useCallback(async (): Promise<AppliedRulesetSnapshot | null> => {
      if (!rulesetId) {
        return null;
      }
      try {
        const row = await getRulesetRow({ rulesetId });
        if (!row || row.creator === null || row.creator !== uid) {
          return null;
        }
        const snapshot = snapshotFromRow(row);
        if (!snapshot) {
          return null;
        }
        setPageState((previous) =>
          previous.status === "ready"
            ? {
                ...previous,
                rulesetContent: snapshot.content,
                rulesetSettings: snapshot.settings,
                rulesetUpdatedAt: snapshot.updatedAt,
              }
            : previous
        );
        return snapshot;
      } catch (e) {
        logError("RulesetBuilderPage", e);
        return null;
      }
    }, [rulesetId, uid]);

  // An applied proposal or undo hands back the snapshot it leaves;
  // the page moves to it, so the conversation cards, the ruleset
  // view and its history all read the ruleset as it now stands.
  const handleRulesetApplied = useCallback(
    (applied: AppliedRulesetSnapshot) =>
      setPageState((previous) =>
        previous.status === "ready"
          ? {
              ...previous,
              rulesetContent: applied.content,
              rulesetSettings: applied.settings,
              rulesetUpdatedAt: applied.updatedAt,
            }
          : previous
      ),
    []
  );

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
              target={{ rulesetId: pageState.rulesetId }}
              rulesetContent={pageState.rulesetContent}
              rulesetSettings={pageState.rulesetSettings}
              rulesetUpdatedAt={pageState.rulesetUpdatedAt}
              onRulesetApplied={handleRulesetApplied}
              refreshRulesetSnapshot={refreshRulesetSnapshot}
              documentIds={selectedDocumentIds}
            />
            <BuilderDocumentsArea
              uid={uid}
              rulesetId={pageState.rulesetId}
              selectedDocumentIds={selectedDocumentIds}
              onSelectedDocumentIdsChange={handleSelectedDocumentIdsChange}
            />
            <BuilderRulesetViewArea
              rulesetName={pageState.rulesetName}
              rulesetId={pageState.rulesetId}
              content={pageState.rulesetContent}
              settings={pageState.rulesetSettings}
              updatedAt={pageState.rulesetUpdatedAt}
              onRulesetApplied={handleRulesetApplied}
              refreshRulesetSnapshot={refreshRulesetSnapshot}
            />
          </Box>
        )}
      </PageContent>
    </>
  );
}
