import {
  RouterProvider,
  createBrowserRouter,
  createRoutesFromElements,
} from "react-router-dom";
import { appRoutes } from "appRoutes";
import { useListenToCharacters } from "stores/character/useListenToCharacters";
import { useListenToCampaigns } from "stores/campaign/useListenToCampaigns";
import { useListenToAuth } from "stores/auth/useListenToAuth";
import { useListenToWorlds } from "stores/world/useListenToWorlds";
import { useListenToOracleSettings } from "stores/settings/useListenToOracleSettings";
import { useListenToAccessibilitySettings } from "stores/accessibilitySettings/useListenToAccessibilitySettings";
import { useListenToHomebrew } from "stores/homebrew/useListenToHomebrew";
import { useSyncDataswornTree } from "hooks/useSyncDataswornTree";
import { installStaleChunkReload } from "lib/staleChunkReload.lib";

const router = createBrowserRouter(createRoutesFromElements(appRoutes));

installStaleChunkReload((callback) => {
  if (router.state.navigation.state === "idle") {
    callback();
    return;
  }
  const unsubscribe = router.subscribe((state) => {
    if (state.navigation.state === "idle") {
      unsubscribe();
      callback();
    }
  });
});

export function Router() {
  useListenToAuth();

  useListenToAccessibilitySettings();

  useListenToCharacters();
  useListenToCampaigns();
  useListenToWorlds();
  useListenToOracleSettings();
  useListenToHomebrew();

  useSyncDataswornTree();

  return <RouterProvider router={router} />;
}
