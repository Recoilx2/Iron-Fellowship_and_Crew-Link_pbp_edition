import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getPlaysetRow } from "api-calls/playsets/getPlaysetRow";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";
import { BuilderConversationArea } from "pages/Rulesets/RulesetBuilderPage/BuilderConversationArea";
import { BuilderDocumentsArea } from "pages/Rulesets/RulesetBuilderPage/BuilderDocumentsArea";
import { BuilderPageFrame } from "pages/Rulesets/RulesetBuilderPage/BuilderPageFrame";
import { constructPlaysetPath } from "../routes";

type BuilderPageState =
  | { status: "loading" }
  | { status: "refused" }
  | { status: "failed" }
  | { status: "ready"; playsetName: string; playsetId: string };

/**
 * The builder page for one playset (#376): the one builder (decision
 * #359) aimed at a playset target, in the shared builder page frame
 * (#376): the playset header over its areas. Only the playset's
 * creator opens it: anyone else sees a plain refusal and no area
 * (decision #397). A playset target shows the conversation and
 * documents areas (#377) -- its proposal cards (#378) land in their
 * own ticket, so the ruleset page's ruleset view area never shows
 * here.
 */
export function PlaysetBuilderPage() {
  const { playsetId } = useParams();
  const uid = useStore((store) => store.auth.uid);
  const [pageState, setPageState] = useState<BuilderPageState>({
    status: "loading",
  });
  // The documents and images ticked for the conversation (#377): page
  // state, as on the ruleset page. A new playset starts unticked.
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>(
    []
  );

  useEffect(() => {
    setSelectedDocumentIds([]);
  }, [playsetId]);

  const handleSelectedDocumentIdsChange = useCallback((ids: string[]) => {
    setSelectedDocumentIds(ids);
  }, []);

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

  const readyAreas =
    pageState.status === "ready" ? (
      <>
        <BuilderConversationArea
          uid={uid}
          target={{ playsetId: pageState.playsetId }}
          documentIds={selectedDocumentIds}
        />
        <BuilderDocumentsArea
          uid={uid}
          playsetId={pageState.playsetId}
          selectedDocumentIds={selectedDocumentIds}
          onSelectedDocumentIdsChange={handleSelectedDocumentIdsChange}
        />
      </>
    ) : undefined;

  return (
    <BuilderPageFrame
      headTitle={"Builder"}
      headerLabel={"Builder"}
      targetLine={
        pageState.status === "ready"
          ? `Adventure: ${pageState.playsetName}`
          : undefined
      }
      backPath={playsetId ? constructPlaysetPath(playsetId) : undefined}
      backLabel={"Back to the adventure"}
      status={pageState.status}
      refusedText={"Only this adventure's creator can open its builder."}
      failedText={"Error loading this adventure."}
    >
      {readyAreas}
    </BuilderPageFrame>
  );
}
