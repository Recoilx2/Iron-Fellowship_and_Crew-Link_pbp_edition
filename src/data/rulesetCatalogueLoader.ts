import { Datasworn } from "@datasworn-community/core";
import { getSupabaseClient } from "config/supabase.config";
import { logError } from "functions/errorReference";
import type { RulesetCatalogueEntry } from "./rulesetCatalogue";
import {
  MECHANICS_KEY,
  MOUNTED_MANIFEST_PATH,
  loadMountedManifest,
} from "./mountedRulesets";
import { includedRulesets } from "./rulesets";

/** The package side of a mounted ruleset, as the loader found it. */
export interface MountedRulesetPackage {
  name: string;
  package: Datasworn.Ruleset;
  settings: Record<string, unknown>;
}

/** A `public.rulesets` row's `source`, as stored in the database (#272). */
export type RulesetRowSource = "builtin" | "mounted" | "user";

/** One row of the rulesets table, before the catalogue maps its source. */
export interface RulesetTableRow {
  id: string;
  name: string;
  creator: string | null;
  source: RulesetRowSource;
  /** The row's Datasworn content; null for built-in and mounted rows. */
  content: unknown;
  /** The row's settings values; anything but a record reads as none. */
  settings: unknown;
  copied_from: string | null;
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
  if (!isRecord(value)) {
    return {};
  }
  const settings = value[MECHANICS_KEY];
  return isRecord(settings) ? { ...settings } : {};
}

const ROW_SOURCES: RulesetRowSource[] = ["builtin", "mounted", "user"];

/** Reads one rulesets-table row, or undefined when it is not shaped like one. */
function readRulesetRow(value: unknown): RulesetTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, name, creator, source, content, settings, copied_from } = value;
  if (typeof id !== "string" || typeof name !== "string") {
    return undefined;
  }
  if (!ROW_SOURCES.includes(source as RulesetRowSource)) {
    return undefined;
  }
  if (creator !== null && typeof creator !== "string") {
    return undefined;
  }
  if (copied_from !== null && typeof copied_from !== "string") {
    return undefined;
  }
  return {
    id,
    name,
    creator: creator as string | null,
    source: source as RulesetRowSource,
    content,
    settings,
    copied_from: copied_from as string | null,
  };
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

    async listRulesetRows() {
      try {
        const { data, error } = await getSupabaseClient()
          .from("rulesets")
          // Listing needs no row's Datasworn content, which can be large.
          .select("id,name,creator,source,settings,copied_from");
        if (error) {
          throw new Error(`rulesets request failed: ${error.message}`);
        }
        return (data ?? [])
          .map(readRulesetRow)
          .filter((row): row is RulesetTableRow => row !== undefined);
      } catch (e) {
        logError("rulesetCatalogue", e);
        return [];
      }
    },

    async loadRulesetRow(id) {
      try {
        const { data, error } = await getSupabaseClient()
          .from("rulesets")
          .select("id,name,creator,source,content,settings,copied_from")
          .eq("id", id)
          .maybeSingle();
        if (error) {
          throw new Error(`rulesets request failed: ${error.message}`);
        }
        return data ? readRulesetRow(data) : undefined;
      } catch (e) {
        logError("rulesetCatalogue", e);
        return undefined;
      }
    },
  };
}
