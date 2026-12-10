import { afterEach, describe, expect, it } from "vitest";
import { getAppBranding } from "../branding.config";
import { registerActiveRulesetIdReader } from "data/activeRuleset";
import { Themes } from "providers/ThemeProvider/themes/theme.types";

afterEach(() => {
  registerActiveRulesetIdReader(() => undefined);
});

describe("branding selection", () => {
  it("uses the default site branding with no site config", () => {
    expect(getAppBranding()).toMatchObject({
      appName: "Iron Fellowship",
      title: "Iron Fellowship",
      faviconPath: "/theme/sunset.svg",
      openGraphPath: "/assets/ironsworn/opengraph-default.png",
      theme: Themes.Sunset,
    });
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
