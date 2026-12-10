import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  defaultExpansions,
  findIncludedExpansionConfig,
  includedExpansions,
  includedRulesets,
  loadIncludedExpansion,
  registerMountedPackages,
  resetMountedPackagesRegistration,
  thirdPartyExpansions,
} from "../rulesets";
import {
  getActiveRulesetId,
  resetActiveRulesetId,
} from "data/activeRuleset";
import { getAppBranding, resetBranding } from "config/branding.config";
import { settingFor } from "config/rulesetSettings";
import { load as loadRuleset } from "data/rulesetCatalogue";

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../supabase/site/${name}`, import.meta.url),
      "utf8",
    ),
  );

vi.mock("hooks/useGameSystem", () => ({
  getSystem: () => "ironsworn",
}));

describe("ruleset lazy loaders", () => {
  beforeEach(() => {
    resetMountedPackagesRegistration();
    resetActiveRulesetId();
    resetBranding();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetActiveRulesetId();
    resetBranding();
  });

  it("can identify included expansions before their data is cached", () => {
    delete defaultExpansions.delve;
    delete thirdPartyExpansions.delve;

    expect(findIncludedExpansionConfig("delve")?.id).toBe("delve");
    expect(defaultExpansions.delve).toBeUndefined();
    expect(thirdPartyExpansions.delve).toBeUndefined();
  });

  it("loads included official expansions into the default expansion cache", async () => {
    delete defaultExpansions.delve;

    const expansion = await loadIncludedExpansion("delve");

    expect(expansion?._id).toBe("delve");
    expect(defaultExpansions.delve?._id).toBe("delve");
  });

  it("loads included third-party expansions into the third-party expansion cache", async () => {
    delete thirdPartyExpansions.ironsmith;

    const expansion = await loadIncludedExpansion("ironsmith");

    expect(expansion?._id).toBe("ironsmith");
    expect(thirdPartyExpansions.ironsmith?._id).toBe("ironsmith");
  });

  it("can identify lodestar as an included expansion before its data is cached", () => {
    delete defaultExpansions.lodestar;

    expect(findIncludedExpansionConfig("lodestar")?.id).toBe("lodestar");
    expect(defaultExpansions.lodestar).toBeUndefined();
  });

  it("loads lodestar into the default expansion cache", async () => {
    delete defaultExpansions.lodestar;

    const expansion = await loadIncludedExpansion("lodestar");

    expect(expansion?._id).toBe("lodestar");
    expect(defaultExpansions.lodestar?._id).toBe("lodestar");
  });

  it("registers a mounted expansion in the registries and expansion cache", async () => {
    const pkg = JSON.parse(
      readFileSync(
        new URL(
          "../../../supabase/site/config/rulesets/mounted_e2e.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        json: async () =>
          url === "/config/rulesets/manifest.json"
            ? {
                version: 1,
                expansions: [
                  {
                    id: "mounted_e2e",
                    path: "/config/rulesets/mounted_e2e.json",
                    name: "Mounted Test Expansion",
                    type: "expansion",
                    isHomebrew: true,
                  },
                ],
              }
            : pkg,
      })),
    );

    try {
      await registerMountedPackages();

      expect(findIncludedExpansionConfig("mounted_e2e")?.name).toBe(
        "Mounted Test Expansion",
      );
      expect(thirdPartyExpansions.mounted_e2e?._id).toBe("mounted_e2e");
      expect((await loadIncludedExpansion("mounted_e2e"))?._id).toBe(
        "mounted_e2e",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("files a mounted expansion under its own Datasworn ruleset, not the active one", async () => {
    const pkg = {
      ...JSON.parse(
        readFileSync(
          new URL(
            "../../../supabase/site/config/rulesets/mounted_e2e.json",
            import.meta.url,
          ),
          "utf8",
        ),
      ),
      _id: "mounted_starforged_expansion",
      ruleset: "starforged",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        json: async () =>
          url === "/config/rulesets/manifest.json"
            ? {
                version: 1,
                expansions: [
                  {
                    id: "mounted_starforged_expansion",
                    path: "/config/rulesets/mounted_starforged_expansion.json",
                    name: "Mounted Starforged Expansion",
                    type: "expansion",
                    isHomebrew: true,
                  },
                ],
              }
            : pkg,
      })),
    );

    try {
      // The mock above builds the site for Ironsworn, so classic is active.
      expect(getActiveRulesetId()).toBe("classic");
      await registerMountedPackages();

      expect(
        includedExpansions.starforged.mounted_starforged_expansion?.name,
      ).toBe("Mounted Starforged Expansion");
      expect(
        includedExpansions.classic.mounted_starforged_expansion,
      ).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("registers a mounted ruleset without replacing the active one or its branding", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path =
          url === "/config/rulesets/manifest.json"
            ? "config/rulesets/manifest.json"
            : url.endsWith("/frontier.json")
              ? "config/rulesets/frontier.json"
              : url.endsWith("/mounted_e2e.json")
                ? "config/rulesets/mounted_e2e.json"
                : undefined;
        return {
          ok: path !== undefined,
          status: path === undefined ? 404 : 200,
          json: async () => (path === undefined ? {} : fixture(path)),
        };
      }),
    );

    // The shipped manifest also names mounted_e2e, registered by an
    // earlier test; clear it so this registration starts clean.
    delete includedExpansions.classic.mounted_e2e;
    await registerMountedPackages();

    expect(includedRulesets.frontier?.name).toBe("Frontier Ruleset");
    // A config-file ruleset joins the catalogue; it does not become the
    // site's base, so the configured ruleset and shipped branding stay.
    expect(getActiveRulesetId()).toBe("classic");
    expect(getAppBranding().title).toBe("Iron Fellowship for Ironsworn");

    // The mounted ruleset's x-mechanics arrive as settings through the
    // catalogue load the store performs, not a global at registration.
    const loaded = await loadRuleset("frontier");
    expect(settingFor(loaded, "progressTracks")).toEqual([
      "Oath",
      "Trail",
      "Peril",
    ]);
    expect(settingFor(loaded, "actionTotalCap")).toBe(12);
  });

  it("passes a config file's x-mechanics through raw, per-setting", async () => {
    const frontier = fixture("config/rulesets/frontier.json");
    frontier["x-mechanics"] = {
      actionTotalCap: 0,
      momentumBurn: { min: "deep" },
      progressTracks: ["Oath", "Trail"],
      futureSetting: true,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const isManifest = url === "/config/rulesets/manifest.json";
        const isFrontier = url.endsWith("/frontier.json");
        return {
          ok: isManifest || isFrontier,
          status: isManifest || isFrontier ? 200 : 404,
          json: async () =>
            isManifest
              ? fixture("config/rulesets/manifest.json")
              : isFrontier
                ? frontier
                : {},
        };
      }),
    );

    const loaded = await loadRuleset("frontier");

    // Raw values survive untouched, including keys no setting reads yet.
    expect(loaded.settings).toEqual(frontier["x-mechanics"]);
    // Each setting falls back on its own: the malformed cap and burn read
    // their defaults while the good progress tracks still win.
    expect(settingFor(loaded, "progressTracks")).toEqual(["Oath", "Trail"]);
    expect(settingFor(loaded, "actionTotalCap")).toBe(10);
    expect(settingFor(loaded, "momentumBurn").min).toBe(-6);
  });
});
