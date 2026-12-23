import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getPlaysetRow } from "api-calls/playsets/getPlaysetRow";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";
import { BuilderConversationArea } from "pages/Rulesets/RulesetBuilderPage/BuilderConversationArea";
import { BuilderPageFrame } from "pages/Rulesets/RulesetBuilderPage/BuilderPageFrame";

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
 * (decision #397). A playset target shows the conversation area
 * only for now -- its documents (#377) and proposal cards (#378)
 * land in their own tickets, so the ruleset page's documents and
 * ruleset view areas never show here.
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

  const readyAreas =
    pageState.status === "ready" ? (
      <BuilderConversationArea
        uid={uid}
        target={{ playsetId: pageState.playsetId }}
      />
    ) : undefined;

  return (
    <BuilderPageFrame
      headTitle={"Builder for a playset"}
      headerLabel={"Builder for a playset"}
      targetName={
        pageState.status === "ready" ? pageState.playsetName : undefined
      }
      status={pageState.status}
      refusedText={"Only this playset's creator can open its builder."}
      failedText={"Error loading this playset."}
    >
      {readyAreas}
    </BuilderPageFrame>
  );
}
