import { matchPath, useLocation } from "react-router-dom";
import { BASE_ROUTES, basePaths } from "routes";

/**
 * Whether the current route is a campaign page.
 *
 * Tokens (and later the party panel) show only on the campaign page: a
 * world opened on its own page, or the world tab of a character sheet
 * opened from a campaign, shows none — even though the character sheet
 * sets the same current campaign in the store. So this matches the
 * campaign page's route itself, never the store's current campaign.
 */
export function useIsOnCampaignPage(): boolean {
  const { pathname } = useLocation();
  return (
    matchPath(
      { path: `${basePaths[BASE_ROUTES.CAMPAIGN]}/:campaignId`, end: true },
      pathname
    ) !== null
  );
}
