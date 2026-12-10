import { appDetails } from "config/appDetails.config";
import { getSiteConfig } from "config/siteConfig";
import { Themes } from "providers/ThemeProvider/themes/theme.types";

export interface AppBranding {
  appName: string;
  title: string;
  description: string;
  /** Theme-derived default icon. */
  faviconPath: string;
  openGraphPath: string;
  theme: Themes;
}

const shippedFavicons: Record<Themes, string> = {
  [Themes.Sunset]: "/theme/sunset.svg",
  [Themes.Hinterlands]: "/theme/hinterlands.svg",
  [Themes.Eidolon]: "/theme/eidolon.svg",
  [Themes.Myriad]: "/theme/myriad.svg",
};

/** The shipped opengraph image for each theme family. */
const openGraphFolders: Record<Themes, string> = {
  [Themes.Sunset]: "ironsworn",
  [Themes.Hinterlands]: "ironsworn",
  [Themes.Eidolon]: "starforged",
  [Themes.Myriad]: "starforged",
};

/**
 * Branding for the whole site, read from the server config loaded at
 * start-up: the configured name is the app name and the page title, and
 * its theme is the default outside any campaign (#294, decisions #277
 * and #297). Opening a campaign never renames the shell.
 */
export function getAppBranding(): AppBranding {
  const site = getSiteConfig();
  const theme = site.theme;

  return {
    appName: site.name,
    title: site.name,
    description: appDetails.description,
    faviconPath: shippedFavicons[theme],
    openGraphPath: `/assets/${openGraphFolders[theme]}/opengraph-default.png`,
    theme,
  };
}
