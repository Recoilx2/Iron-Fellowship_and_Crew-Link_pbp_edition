import { basePaths } from "routes";
import { BASE_ROUTES } from "routes";

export enum CAMPAIGN_ROUTES {
  SELECT,
  SHEET,
  JOIN,
  GM_SCREEN,
  NEW,
}

export const campaignPaths: { [key in CAMPAIGN_ROUTES]: string } = {
  [CAMPAIGN_ROUTES.SELECT]: "",
  [CAMPAIGN_ROUTES.SHEET]: ":campaignId",
  [CAMPAIGN_ROUTES.JOIN]: ":campaignId/join",
  [CAMPAIGN_ROUTES.GM_SCREEN]: ":campaignId/gm-screen",
  [CAMPAIGN_ROUTES.NEW]: "new",
};

export function constructCampaignPath(key: CAMPAIGN_ROUTES) {
  if (key !== CAMPAIGN_ROUTES.SELECT && key !== CAMPAIGN_ROUTES.NEW) {
    throw new Error("Please use constructCampaignSheetPath function");
  } else {
    return `${basePaths[BASE_ROUTES.CAMPAIGN]}/${campaignPaths[key]}`;
  }
}

/** The choices the New campaign steps carry in their address, so the
 *  browser's Back and a reload keep them (#759). */
export interface NewCampaignPathParams {
  step?: number;
  name?: string;
  type?: string;
  ruleset?: string;
  adventure?: string;
  /** The campaign step 4 created, so Back or a reload of this address
   *  never creates a second one (#731). */
  campaign?: string;
}

/** The New campaign page's address, with any choices it is opened with
 *  (a step, or an adventure it was started from) in its query string. */
export function constructCampaignNewPath(
  params: NewCampaignPathParams = {}
): string {
  const search = new URLSearchParams();
  if (params.step !== undefined) {
    search.set("step", String(params.step));
  }
  if (params.name) {
    search.set("name", params.name);
  }
  if (params.type) {
    search.set("type", params.type);
  }
  if (params.ruleset) {
    search.set("ruleset", params.ruleset);
  }
  if (params.adventure) {
    search.set("adventure", params.adventure);
  }
  if (params.campaign) {
    search.set("campaign", params.campaign);
  }
  const query = search.toString();
  return `${constructCampaignPath(CAMPAIGN_ROUTES.NEW)}${
    query ? `?${query}` : ""
  }`;
}

export function constructCampaignSheetPath(
  campaignId: string,
  key: CAMPAIGN_ROUTES
) {
  if (key === CAMPAIGN_ROUTES.SELECT || key === CAMPAIGN_ROUTES.NEW) {
    throw new Error("Please use constructCampaignPath function");
  } else {
    return `${basePaths[BASE_ROUTES.CAMPAIGN]}/${campaignPaths[key].replace(
      ":campaignId",
      campaignId
    )}`;
  }
}
