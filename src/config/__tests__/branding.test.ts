import { afterEach, describe, expect, it } from "vitest";
import { getAppBranding } from "../branding.config";
import {
  getActiveRulesetId,
  registerActiveRulesetIdReader,
} from "data/activeRuleset";
import { Themes } from "providers/ThemeProvider/themes/theme.types";

afterEach(() => {
  registerActiveRulesetIdReader(() => undefined);
});

describe("branding selection", () => {
  it("keeps the shipped games' branding", () => {
    expect(getAppBranding("classic")).toMatchObject({
      appName: "Iron Fellowship",
      title: "Iron Fellowship for Ironsworn",
      faviconPath: "/theme/sunset.svg",
      theme: Themes.Sunset,
    });

    expect(getAppBranding("starforged")).toMatchObject({
      appName: "Crew Link",
      title: "Crew Link for Starforged",
      faviconPath: "/theme/eidolon.svg",
      theme: Themes.Eidolon,
    });
  });

  it("keeps the server-wide branding after the store loads another campaign's ruleset", () => {
    // The store reader is what the rules store registers: its current id is
    // the last campaign opened, which branding must ignore (#297).
    registerActiveRulesetIdReader(() => "starforged");

    expect(getActiveRulesetId()).toBe("starforged");
    expect(getAppBranding()).toMatchObject({
      appName: "Iron Fellowship",
      title: "Iron Fellowship for Ironsworn",
      faviconPath: "/theme/sunset.svg",
      theme: Themes.Sunset,
    });
  });

  it("falls back to Ironsworn branding for an unknown id", () => {
    expect(getAppBranding("frontier")).toMatchObject({
      appName: "Iron Fellowship",
      title: "Iron Fellowship for Ironsworn",
      theme: Themes.Sunset,
    });
  });
});
