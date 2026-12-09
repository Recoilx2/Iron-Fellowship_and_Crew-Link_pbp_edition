import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { useListenToCampaignTracks } from "stores/campaign/currentCampaign/tracks/useListenToCampaignTracks";
import { useListenToCurrentCampaignCharacters } from "stores/campaign/currentCampaign/characters/useListenToCurrentCampaignCharacters";
import { useStore } from "stores/store";
import { useListenToCurrentCampaignCharacterAssets } from "stores/campaign/currentCampaign/characters/useListenToCurrentCampaignCharacterAssets";
import { useListenToCurrentCampaignCharacterTracks } from "stores/campaign/currentCampaign/characters/useListenToCurrentCampaignCharacterTracks";
import { useListenToSettings } from "stores/settings/useListenToSettings";
import { useListenToNotes } from "stores/notes/useListenToNotes";
import { useListenToLocations } from "stores/world/currentWorld/locations/useListenToLocations";
import { useListenToNPCs } from "stores/world/currentWorld/npcs/useListenToNPCs";
import { useListenToLoreDocuments } from "stores/world/currentWorld/lore/useListenToLoreDocuments";
import { useListenToSharedAssets } from "stores/campaign/currentCampaign/sharedAssets/useListenToSharedAssets";
import { useListenToLogs } from "stores/gameLog/useListenToLogs";
import { useListenToHomebrewContent } from "stores/homebrew/useListenToHomebrewContent";
import { useSyncTheme } from "providers/ThemeProvider/useSyncTheme";
import { logError } from "functions/errorReference";

export function useSyncStore() {
  const { campaignId } = useParams();

  const setCampaignId = useStore(
    (store) => store.campaigns.currentCampaign.setCurrentCampaignId
  );
  const expansionIds = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign?.expansionIds
  );
  const rulesetId = useStore(
    (store) => store.campaigns.currentCampaign.currentCampaign?.rulesetId
  );
  const setRuleset = useStore((store) => store.rules.setRuleset);

  useEffect(() => {
    setCampaignId(campaignId);
    return () => {
      setCampaignId(undefined);
    };
  }, [campaignId, setCampaignId]);

  // The campaign plays by its own ruleset (#284): opening a campaign loads
  // its rules through the catalogue, and opening another one after it
  // reloads them with no page reload.
  useEffect(() => {
    if (rulesetId) {
      setRuleset(rulesetId).catch((e) => logError("useSyncStore", e));
    }
  }, [rulesetId, setRuleset]);

  useListenToCurrentCampaignCharacters();
  useListenToCurrentCampaignCharacterAssets();
  useListenToCurrentCampaignCharacterTracks();
  useListenToCampaignTracks();
  useListenToSharedAssets();

  useListenToLocations();
  useListenToNPCs();
  useListenToLoreDocuments();

  useListenToNotes();

  useListenToSettings();
  useListenToLogs();

  useListenToHomebrewContent(expansionIds ?? []);

  useSyncTheme();
}
