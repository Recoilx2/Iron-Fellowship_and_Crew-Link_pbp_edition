/**
 * The campaign opened last on this device (#749), kept only in this
 * browser's local storage: which campaign a person belongs to can
 * change on the server, so the campaigns home treats a recorded id it
 * no longer finds among their campaigns as no record at all.
 */
export const LAST_OPENED_CAMPAIGN_STORAGE_KEY =
  "iron-fellowship:lastOpenedCampaignId";

/** The recorded campaign id, or null when this device has none. */
export function readLastOpenedCampaignId(): string | null {
  if (typeof localStorage === "undefined") {
    return null;
  }
  try {
    return localStorage.getItem(LAST_OPENED_CAMPAIGN_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Records the campaign this device just opened. */
export function recordLastOpenedCampaignId(campaignId: string): void {
  if (typeof localStorage === "undefined" || !campaignId) {
    return;
  }
  try {
    localStorage.setItem(LAST_OPENED_CAMPAIGN_STORAGE_KEY, campaignId);
  } catch {
    // A browser that refuses the write simply records nothing.
  }
}
