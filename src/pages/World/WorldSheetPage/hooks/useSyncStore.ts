import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { useStore } from "stores/store";
import { useListenToLocations } from "stores/world/currentWorld/locations/useListenToLocations";
import { useListenToLoreDocuments } from "stores/world/currentWorld/lore/useListenToLoreDocuments";
import { useListenToNPCs } from "stores/world/currentWorld/npcs/useListenToNPCs";
import { useListenToPlotSteps } from "stores/world/currentWorld/plotSteps/useListenToPlotSteps";
import { profileForSettingKey } from "config/rulesetProfile";
import { logError } from "functions/errorReference";

export function useSyncStore() {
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
  useListenToPlotSteps();
}
