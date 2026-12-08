import { Datasworn } from "@datasworn-community/core";
import { logError } from "functions/errorReference";
import type { RulesetCatalogueEntry } from "./rulesetCatalogue";
import {
  MECHANICS_KEY,
  MOUNTED_MANIFEST_PATH,
  loadMountedManifest,
} from "./mountedRulesets";

/** The package side of a mounted ruleset, as the loader found it. */
export interface MountedRulesetPackage {
  name: string;
  package: Datasworn.Ruleset;
  settings: Record<string, unknown>;
}

/**
 * The loader seam. The default loader reads the built-in packages and the
 * mounted manifest; tests pass a fake so no package or network is touched.
 */
export interface RulesetLoader {
  loadBuiltIn(id: string): Promise<Datasworn.Ruleset | undefined>;
  listMounted(): Promise<RulesetCatalogueEntry[]>;
  loadMounted(id: string): Promise<MountedRulesetPackage | undefined>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The catalogue has no active ruleset, so it reads only the manifest's
 * ruleset ref; loading the package happens in `loadMounted`. The legacy
 * manifest loader validates a whole stack against an active id, which this
 * module deliberately does not have.
 */
function readMountedRuleset(
  manifest: unknown,
): RulesetCatalogueEntry | undefined {
  if (!isRecord(manifest) || !isRecord(manifest.ruleset)) {
    return undefined;
  }
  const { id, name, type } = manifest.ruleset;
  if (typeof id !== "string" || typeof name !== "string" || type !== "ruleset") {
    return undefined;
  }
  return { id, name, source: "mounted" };
}

function readRawSettings(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    return {};
  }
  const settings = value[MECHANICS_KEY];
  return isRecord(settings) ? { ...settings } : {};
}

export function createDefaultRulesetLoader(): RulesetLoader {
  return {
    async loadBuiltIn(id) {
      switch (id) {
        case "classic": {
          const { classic } = await import(
            "@datasworn-community/ironsworn-classic"
          );
          return classic;
        }
        case "starforged": {
          const { starforged } = await import(
            "@datasworn-community/starforged"
          );
          return starforged;
        }
        default:
          return undefined;
      }
    },

    async listMounted() {
      try {
        const response = await fetch(MOUNTED_MANIFEST_PATH);
        if (response.status === 404) {
          return [];
        }
        if (!response.ok) {
          throw new Error(
            `manifest request failed with HTTP ${response.status}`,
          );
        }
        const ruleset = readMountedRuleset(await response.json());
        return ruleset ? [ruleset] : [];
      } catch (e) {
        logError("rulesetCatalogue", e);
        return [];
      }
    },

    async loadMounted(id) {
      const { packages } = await loadMountedManifest(id);
      const mounted = packages.find(
        ({ ref }) => ref.type === "ruleset" && ref.id === id,
      );
      if (!mounted) {
        return undefined;
      }
      return {
        name: mounted.ref.name,
        package: mounted.data as Datasworn.Ruleset,
        settings: readRawSettings(mounted.data),
      };
    },
  };
}
