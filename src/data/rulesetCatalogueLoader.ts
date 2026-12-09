import { Datasworn } from "@datasworn-community/core";
import { getRulesetRow } from "api-calls/rulesets/getRulesetRow";
import { listRulesetRows } from "api-calls/rulesets/listRulesetRows";
import type { RulesetTableRow } from "api-calls/rulesets/_getRef";
import { logError } from "functions/errorReference";
import type { RulesetCatalogueEntry } from "./rulesetCatalogue";
import {
  MOUNTED_MANIFEST_PATH,
  loadMountedManifest,
  parseRulesetMechanics,
} from "./mountedRulesets";
import { includedRulesets } from "./rulesets";

/** The package side of a mounted ruleset, as the loader found it. */
export interface MountedRulesetPackage {
  name: string;
  package: Datasworn.Ruleset;
  settings: Record<string, unknown>;
}

/**
 * The loader seam. The default loader reads the built-in packages, the
 * mounted manifest and the rulesets table; tests pass a fake so no package
 * or network is touched.
 */
export interface RulesetLoader {
  loadBuiltIn(id: string): Promise<Datasworn.Ruleset | undefined>;
  listMounted(): Promise<RulesetCatalogueEntry[]>;
  loadMounted(id: string): Promise<MountedRulesetPackage | undefined>;
  listRulesetRows(): Promise<RulesetTableRow[]>;
  loadRulesetRow(id: string): Promise<RulesetTableRow | undefined>;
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
  return { id, name, source: "mounted", hasRow: false, creator: null };
}

function readRawSettings(value: unknown): Record<string, unknown> {
  // The validated `x-mechanics` values, as before: a config file with an
  // invalid mechanics entry is skipped whole (the parser logs it), so the
  // ruleset reads its defaults instead.
  const parsed = parseRulesetMechanics(value);
  return parsed ? ({ ...parsed } as Record<string, unknown>) : {};
}

export function createDefaultRulesetLoader(): RulesetLoader {
  return {
    async loadBuiltIn(id) {
      return includedRulesets[id]?.load();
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

    // Table reads go through the rulesets data calls (#455); a failed read
    // rejects so callers can show their failure state instead of reading
    // the failure as an empty catalogue.
    listRulesetRows,

    async loadRulesetRow(id) {
      return getRulesetRow({ rulesetId: id });
    },
  };
}
