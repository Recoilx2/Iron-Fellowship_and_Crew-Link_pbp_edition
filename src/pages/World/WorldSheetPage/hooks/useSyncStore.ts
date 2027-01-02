import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useStore } from "stores/store";
import { useListenToLocations } from "stores/world/currentWorld/locations/useListenToLocations";
import { useListenToLoreDocuments } from "stores/world/currentWorld/lore/useListenToLoreDocuments";
import { useListenToNPCs } from "stores/world/currentWorld/npcs/useListenToNPCs";
import { useListenToPlotSteps } from "stores/world/currentWorld/plotSteps/useListenToPlotSteps";
import { useListenToWorldChapters } from "stores/world/currentWorld/chapters/useListenToWorldChapters";
import { useListenToWorldScenes } from "stores/world/currentWorld/scenes/useListenToWorldScenes";
import { useListenToWorldThreats } from "stores/world/currentWorld/threats/useListenToWorldThreats";
import { profileForSettingKey } from "config/rulesetProfile";
import { logError } from "functions/errorReference";
import { getIsWorldGM } from "api-calls/world/getIsWorldGM";
import { AUTH_STATE } from "stores/auth/auth.slice.type";

export interface WorldSheetSync {
  /**
   * Whether the viewer is a world GM -- an owner or a GM of a campaign
   * linked to this world, the rule the database enforces for plot steps
   * (ticket #370, decision #394).
   */
  isWorldGM: boolean;
  /**
   * Whether the GM check has settled: every input that could still turn
   * the answer (the session, the world document, the fetched
   * linked-campaign check) is known. Until it settles, a ?tab=plot-steps
   * address is left alone, so a GM whose check lands late stays on plot
   * steps (#685).
   */
  gmCheckSettled: boolean;
}

export function useSyncStore(): WorldSheetSync {
  const { worldId } = useParams();

  const setWorldId = useStore(
    (store) => store.worlds.currentWorld.setCurrentWorldId
  );
  const settingKey = useStore(
    (store) => store.worlds.currentWorld.currentWorld?.settingKey
  );
  const setRuleset = useStore((store) => store.rules.setRuleset);

  useEffect(() => {
    setWorldId(worldId);
    return () => {
      setWorldId(undefined);
    };
  }, [setWorldId, worldId]);

  // The world sheet has no campaign, so it plays by the profile matching
  // the world's setting key (decision #297): loading that ruleset is what
  // makes every profile read on the page follow the world.
  useEffect(() => {
    if (settingKey) {
      setRuleset(profileForSettingKey(settingKey).id).catch((e) =>
        logError("useSyncStore", e)
      );
    }
  }, [settingKey, setRuleset]);

  useListenToLocations();
  useListenToNPCs();
  useListenToLoreDocuments();

  // The world-GM check the plot steps listener and the Plot steps tab
  // both follow. The loaded campaign answers at once when there is one;
  // the fetched linked-campaign check covers a direct visit or reload,
  // where no campaign is loaded at all. showGMFields is not this rule --
  // it stays on for every co-op member and off for a linked campaign's
  // GM arriving without the world.
  const currentWorldId = useStore(
    (store) => store.worlds.currentWorld.currentWorldId
  );
  const world = useStore((store) => store.worlds.currentWorld.currentWorld);
  const uid = useStore((store) => store.auth.uid);
  const authStatus = useStore((store) => store.auth.status);
  const currentCampaign = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign
  );

  const isOwner = !!world && !!uid && world.ownerIds.includes(uid);
  const isLoadedCampaignGM =
    !!currentWorldId &&
    currentCampaign?.worldId === currentWorldId &&
    (currentCampaign.gmIds?.includes(uid) ?? false);

  // The fetched check, keyed by the inputs it answers for: an answer
  // from a previous world or user reads as still pending, never as a no.
  const needsLinkedCheck =
    !!currentWorldId && !!uid && !isOwner && !isLoadedCampaignGM;
  const checkKey = needsLinkedCheck ? `${currentWorldId}:${uid}` : null;
  const [resolvedCheck, setResolvedCheck] = useState<{
    key: string;
    isGM: boolean;
  } | null>(null);
  useEffect(() => {
    if (!checkKey || !currentWorldId || !uid) {
      return;
    }
    let live = true;
    getIsWorldGM(currentWorldId, uid)
      .then((value) => {
        if (live) {
          setResolvedCheck({ key: checkKey, isGM: value });
        }
      })
      .catch(() => {
        if (live) {
          setResolvedCheck({ key: checkKey, isGM: false });
        }
      });
    return () => {
      live = false;
    };
  }, [checkKey, currentWorldId, uid]);

  const isLinkedCampaignGM =
    checkKey === null
      ? false
      : resolvedCheck?.key === checkKey
        ? resolvedCheck.isGM
        : undefined;

  const isWorldGM =
    isOwner || isLoadedCampaignGM || isLinkedCampaignGM === true;
  // Settled only when nothing can still turn the answer: the session is
  // known, the world document has loaded (so ownership is known), and
  // the fetched check has landed when it was needed. Until then a
  // ?tab=plot-steps visit keeps its address (#685).
  const gmCheckSettled =
    authStatus !== AUTH_STATE.LOADING &&
    !!currentWorldId &&
    !!world &&
    (isOwner || isLoadedCampaignGM || isLinkedCampaignGM !== undefined);

  // Plot steps are GM-only end to end, so a player's page never starts
  // the listener (#685): no denied GM-topic join and no reads of the
  // GM-only table, every 10 seconds included. A GM whose check lands
  // late starts it when the check settles.
  useListenToPlotSteps(isWorldGM);

  // Chapters and scenes are GM-only end to end too (#826): a player's
  // page starts neither listener, so it never joins a GM topic or reads
  // the GM-only tables, and a GM whose check lands late starts them when
  // it settles.
  useListenToWorldChapters(isWorldGM);
  useListenToWorldScenes(isWorldGM);

  // Threats follow the world-GM rule in halves (#880): everyone follows
  // the threats they may see -- a player only the revealed ones -- and a
  // world GM alone follows the threats' GM details.
  useListenToWorldThreats(isWorldGM);

  return { isWorldGM, gmCheckSettled };
}
