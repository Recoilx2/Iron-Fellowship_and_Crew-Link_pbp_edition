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
import { useListenToWorldRandomTables } from "stores/world/currentWorld/randomTables/useListenToWorldRandomTables";
import { useListenToWorldChapters } from "stores/world/currentWorld/chapters/useListenToWorldChapters";
import { useListenToWorldScenes } from "stores/world/currentWorld/scenes/useListenToWorldScenes";
import { useCurrentUserIsGm } from "hooks/useCurrentUserIsGm";
import { useListenToSharedAssets } from "stores/campaign/currentCampaign/sharedAssets/useListenToSharedAssets";
import { useListenToLogs } from "stores/gameLog/useListenToLogs";
import { usePlayContextRules } from "hooks/usePlayContextRules";
import { useSyncTheme } from "providers/ThemeProvider/useSyncTheme";
import { recordLastOpenedCampaignId } from "../../lastOpenedCampaign";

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
  const isCampaignGM = useCurrentUserIsGm();

  useEffect(() => {
    setCampaignId(campaignId);
    // Opening a campaign records it on this device, so the campaigns
    // home (#749) can lead with it next time.
    if (campaignId) {
      recordLastOpenedCampaignId(campaignId);
    }
    return () => {
      setCampaignId(undefined);
    };
  }, [campaignId, setCampaignId]);

  // The campaign plays by its own ruleset (#284): opening a campaign
  // builds its rules through the catalogue, and opening another one
  // after it rebuilds them with no page reload (#287).
  usePlayContextRules(rulesetId, expansionIds);

  useListenToCurrentCampaignCharacters();
  useListenToCurrentCampaignCharacterAssets();
  useListenToCurrentCampaignCharacterTracks();
  useListenToCampaignTracks();
  useListenToSharedAssets();

  useListenToLocations();
  useListenToNPCs();
  useListenToLoreDocuments();
  useListenToWorldRandomTables();

  // Chapters and scenes are GM-only end to end (#826): a campaign's GM is
  // a world GM, and a player starts neither listener, so no player joins
  // a GM topic or reads the GM-only tables.
  useListenToWorldChapters(isCampaignGM);
  useListenToWorldScenes(isCampaignGM);

  useListenToNotes();

  useListenToSettings();
  useListenToLogs();

  useSyncTheme();
}
