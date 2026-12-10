import { logError } from "functions/errorReference";
import { Themes } from "providers/ThemeProvider/themes/theme.types";

/**
 * Where nginx serves a copy's read-only site config, beside the mounted
 * rulesets (`/config/rulesets/`). Renaming the site is a file edit here,
 * never a rebuild (#294, decision #277).
 */
export const SITE_CONFIG_PATH = "/config/site.json";

export interface SiteConfig {
  name: string;
  theme: Themes;
}

/** The site name and the theme outside any campaign when no config names them. */
export const DEFAULT_SITE_CONFIG: SiteConfig = {
  name: "Iron Fellowship",
  theme: Themes.Sunset,
};

let currentSiteConfig: SiteConfig = { ...DEFAULT_SITE_CONFIG };

export function getSiteConfig(): SiteConfig {
  return currentSiteConfig;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const THEME_VALUES: string[] = Object.values(Themes);

/**
 * A config names the site and may name its theme; each field falls back to
 * the default on its own, so one malformed field never loses the other.
 */
export function parseSiteConfig(value: unknown): SiteConfig {
  if (!isRecord(value)) {
    return { ...DEFAULT_SITE_CONFIG };
  }
  const name =
    typeof value.name === "string" && value.name.trim().length > 0
      ? value.name.trim()
      : DEFAULT_SITE_CONFIG.name;
  const theme =
    typeof value.theme === "string" && THEME_VALUES.includes(value.theme)
      ? (value.theme as Themes)
      : DEFAULT_SITE_CONFIG.theme;
  return { name, theme };
}

/**
 * Reads the site config at start-up, before the first render. A copy with
 * no config file (404) simply keeps the defaults; anything unreadable or
 * malformed is logged and also falls back, so a bad file never stops the
 * site from starting.
 */
export async function loadSiteConfig(): Promise<SiteConfig> {
  try {
    const response = await fetch(SITE_CONFIG_PATH);
    if (response.status === 404) {
      currentSiteConfig = { ...DEFAULT_SITE_CONFIG };
      return currentSiteConfig;
    }
    if (!response.ok) {
      throw new Error(`site config request failed with HTTP ${response.status}`);
    }
    currentSiteConfig = parseSiteConfig(await response.json());
  } catch (e) {
    logError("siteConfig", e);
    currentSiteConfig = { ...DEFAULT_SITE_CONFIG };
  }
  return currentSiteConfig;
}
