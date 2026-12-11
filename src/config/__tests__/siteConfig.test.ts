import { afterEach, describe, expect, it, vi } from "vitest";
import { getAppBranding } from "../branding.config";
import { getSiteConfig, loadSiteConfig } from "../siteConfig";
import { Themes } from "providers/ThemeProvider/themes/theme.types";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock("functions/errorReference", () => ({ logError }));

function stubFetch(response: {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}) {
  vi.stubGlobal("fetch", vi.fn(async () => response));
}

function stubConfig(config: unknown) {
  stubFetch({ ok: true, status: 200, json: async () => config });
}

afterEach(async () => {
  stubFetch({ ok: false, status: 404, json: async () => ({}) });
  await loadSiteConfig();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("site config", () => {
  it("calls the site Iron Fellowship with no site config", async () => {
    stubFetch({ ok: false, status: 404, json: async () => ({}) });

    await loadSiteConfig();

    expect(getSiteConfig()).toEqual({
      name: "Iron Fellowship",
      theme: Themes.Sunset,
    });
    expect(getAppBranding()).toMatchObject({
      appName: "Iron Fellowship",
      title: "Iron Fellowship",
      theme: Themes.Sunset,
      faviconPath: "/theme/sunset.svg",
    });
  });

  it("reads the configured name and theme from the server config", async () => {
    stubConfig({ name: "Test Table", theme: "eidolon" });

    await loadSiteConfig();

    expect(getSiteConfig()).toEqual({
      name: "Test Table",
      theme: Themes.Eidolon,
    });
    expect(getAppBranding()).toMatchObject({
      appName: "Test Table",
      title: "Test Table",
      theme: Themes.Eidolon,
      faviconPath: "/theme/eidolon.svg",
    });
  });

  it("falls back to the defaults for a malformed config", async () => {
    stubConfig({ name: "   ", theme: "bogus" });

    await loadSiteConfig();

    expect(getSiteConfig()).toEqual({
      name: "Iron Fellowship",
      theme: Themes.Sunset,
    });
  });

  it("falls back to the defaults when the config cannot be read", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("config unavailable");
      }),
    );

    await loadSiteConfig();

    expect(getSiteConfig()).toEqual({
      name: "Iron Fellowship",
      theme: Themes.Sunset,
    });
    expect(logError).toHaveBeenCalled();
  });
});
