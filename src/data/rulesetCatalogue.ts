import { Datasworn } from "@datasworn-community/core";
import { createDefaultRulesetLoader } from "./rulesetCatalogueLoader";
import type { RulesetLoader } from "./rulesetCatalogueLoader";

export type {
  MountedRulesetPackage,
  RulesetLoader,
} from "./rulesetCatalogueLoader";

export type RulesetSource = "built-in" | "mounted";

export interface RulesetCatalogueEntry {
  /** The catalogue id, which is not the package's Datasworn id. */
  id: string;
  name: string;
  source: RulesetSource;
}

export interface LoadedRuleset {
  id: string;
  name: string;
  package: Datasworn.Ruleset;
  /** Raw setting values, such as a config file's `x-mechanics`. */
  settings: Record<string, unknown>;
}

export interface RulesetCatalogue {
  list(): Promise<RulesetCatalogueEntry[]>;
  load(id: string): Promise<LoadedRuleset>;
}

const BUILT_IN_RULESETS: RulesetCatalogueEntry[] = [
  { id: "classic", name: "Ironsworn", source: "built-in" },
  { id: "starforged", name: "Starforged", source: "built-in" },
];

export function createRulesetCatalogue(
  loader: RulesetLoader,
): RulesetCatalogue {
  return {
    async list() {
      return [...BUILT_IN_RULESETS, ...(await loader.listMounted())];
    },

    async load(id) {
      const builtIn = BUILT_IN_RULESETS.find((entry) => entry.id === id);
      if (builtIn) {
        const rulesetPackage = await loader.loadBuiltIn(id);
        if (!rulesetPackage) {
          throw new Error(`Unknown ruleset: ${id}`);
        }
        return {
          id,
          name: builtIn.name,
          package: rulesetPackage,
          settings: {},
        };
      }

      const mounted = await loader.loadMounted(id);
      if (!mounted) {
        throw new Error(`Unknown ruleset: ${id}`);
      }
      return { id, ...mounted };
    },
  };
}

const defaultCatalogue = createRulesetCatalogue(createDefaultRulesetLoader());

/** The rulesets this server offers. Reads nothing until called. */
export function list(): Promise<RulesetCatalogueEntry[]> {
  return defaultCatalogue.list();
}

/** Loads one ruleset's package and raw settings. Rejects for an unknown id. */
export function load(id: string): Promise<LoadedRuleset> {
  return defaultCatalogue.load(id);
}
