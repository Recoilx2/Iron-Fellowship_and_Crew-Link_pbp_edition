import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getRulesetRow } from "api-calls/rulesets/getRulesetRow";
import {
  campaignCount,
  getRulesetUsage,
} from "api-calls/rulesets/getRulesetUsage";
import { snapshotFromRow } from "api-calls/rulesets/rulesetChangeModule";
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
import { constructRulesetPath } from "../routes";
import {
  BuilderPageFrame,
  type BuilderPanelId,
  type BuilderPanels,
} from "./BuilderPageFrame";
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
  // Where the ruleset is used (#752), for the summary's usage notice:
  // asked only once the page stands ready for its creator (the only
  // person the database function answers). A failed read shows no
  // notice; the page reads on without it, as the ruleset page does.
  const [usage, setUsage] = useState<{
    campaignCount: number;
    campaignNames: string[];
    otherCampaigns: number;
  } | null>(null);

  // The phone tab showing (#776): the frame's tab row drives it
  // on a phone; the conversation area reads it to show its
  // earlier-conversations list. A new ruleset starts on it.
  const [activePanel, setActivePanel] =
    useState<BuilderPanelId>("conversation");

  useEffect(() => {
    setSelectedDocumentIds([]);
    setActivePanel("conversation");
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

  const readyRulesetId =
    pageState.status === "ready" ? pageState.rulesetId : undefined;
  useEffect(() => {
    setUsage(null);
    if (!readyRulesetId) {
      return;
    }
    let cancelled = false;
    getRulesetUsage({ rulesetId: readyRulesetId })
      .then((result) => {
        if (!cancelled) {
          setUsage({
            campaignCount: campaignCount(result),
            campaignNames: result.campaigns.named.map((c) => c.name),
            otherCampaigns: result.campaigns.others,
          });
        }
      })
      .catch((e) => logError("RulesetBuilderPage", e));
    return () => {
      cancelled = true;
    };
  }, [readyRulesetId]);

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

  const readyPanels: BuilderPanels | undefined =
    pageState.status === "ready"
      ? {
          conversation: (
            <BuilderConversationArea
              uid={uid}
              target={{ rulesetId: pageState.rulesetId }}
              rulesetContent={pageState.rulesetContent}
              rulesetSettings={pageState.rulesetSettings}
              rulesetUpdatedAt={pageState.rulesetUpdatedAt}
              onRulesetApplied={handleRulesetApplied}
              refreshRulesetSnapshot={refreshRulesetSnapshot}
              documentIds={selectedDocumentIds}
              phonePanel={activePanel}
              onOpenConversationPanel={() => setActivePanel("conversation")}
            />
          ),
          documents: (
            <BuilderDocumentsArea
              uid={uid}
              rulesetId={pageState.rulesetId}
              selectedDocumentIds={selectedDocumentIds}
              onSelectedDocumentIdsChange={handleSelectedDocumentIdsChange}
            />
          ),
          contents: (
            <BuilderRulesetViewArea
              rulesetName={pageState.rulesetName}
              rulesetId={pageState.rulesetId}
              content={pageState.rulesetContent}
              settings={pageState.rulesetSettings}
              updatedAt={pageState.rulesetUpdatedAt}
              currentUserId={uid}
              onRulesetApplied={handleRulesetApplied}
              refreshRulesetSnapshot={refreshRulesetSnapshot}
              campaignCount={usage?.campaignCount}
              campaignNames={usage?.campaignNames}
              otherCampaigns={usage?.otherCampaigns}
            />
          ),
        }
      : undefined;

  return (
    <BuilderPageFrame
      headTitle={"Builder"}
      headerLabel={"Builder"}
      targetLine={
        pageState.status === "ready"
          ? `Ruleset: ${pageState.rulesetName}`
          : undefined
      }
      backPath={rulesetId ? constructRulesetPath(rulesetId) : undefined}
      backLabel={"Back to the ruleset"}
      status={pageState.status}
      refusedText={"Only this ruleset's creator can open its builder."}
      failedText={"Error loading this ruleset."}
      panels={readyPanels}
      activePanel={activePanel}
      onActivePanelChange={setActivePanel}
    />
  );
}
