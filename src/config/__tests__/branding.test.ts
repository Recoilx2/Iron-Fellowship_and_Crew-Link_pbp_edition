import { afterEach, describe, expect, it, vi } from "vitest";
import { getAppBranding } from "../branding.config";
import { loadSiteConfig } from "../siteConfig";
import { registerActiveRulesetIdReader } from "data/activeRuleset";
import { Themes } from "providers/ThemeProvider/themes/theme.types";

afterEach(async () => {
  registerActiveRulesetIdReader(() => undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })),
  );
  await loadSiteConfig();
  vi.unstubAllGlobals();
});

describe("branding selection", () => {
  it("uses the default site branding with no site config", () => {
    expect(getAppBranding()).toMatchObject({
      appName: "Iron Fellowship",
      title: "Iron Fellowship",
      faviconPath: "/theme/sunset.svg",
      openGraphPath: "/assets/opengraph-default.png",
      theme: Themes.Sunset,
    });
  });

  it("uses one neutral link-preview picture for every theme", async () => {
    // No theme family's preview may carry a baked-in site name or
    // hostname: a renamed site must not preview under another brand (#294).
    for (const theme of Object.values(Themes)) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => ({ name: "Test Table", theme }),
        })),
      );
      await loadSiteConfig();

      expect(getAppBranding()).toMatchObject({
        openGraphPath: "/assets/opengraph-default.png",
        theme,
      });
    }
  });

  it("keeps the site branding after the store loads another campaign's ruleset", () => {
    // The store reader is what the rules store registers: its current id is
    // the last campaign opened, which branding must ignore (#297).
    registerActiveRulesetIdReader(() => "starforged");

    expect(getAppBranding()).toMatchObject({
      appName: "Iron Fellowship",
      title: "Iron Fellowship",
      faviconPath: "/theme/sunset.svg",
      theme: Themes.Sunset,
    });
  });
});
