import { Datasworn } from "@datasworn-community/core";
import type { RulesetTableRow } from "api-calls/rulesets/_getRef";
import { createDefaultRulesetLoader } from "./rulesetCatalogueLoader";
import type { RulesetLoader } from "./rulesetCatalogueLoader";

export type {
  MountedRulesetPackage,
  RulesetLoader,
} from "./rulesetCatalogueLoader";

export type RulesetSource = "built-in" | "mounted" | "user";

export interface RulesetCatalogueEntry {
  /** The catalogue id, which is not the package's Datasworn id. */
  id: string;
  name: string;
  source: RulesetSource;
  /** Whether the entry has a row in the rulesets table (#305's picker rule). */
  hasRow: boolean;
  /**
   * The user who made a user ruleset, or null for built-in and mounted
   * entries and for a user ruleset whose creator account is gone (#288
   * shows a delete action only to this user).
   */
  creator: string | null;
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
  {
    id: "classic",
    name: "Ironsworn",
    source: "built-in",
    hasRow: true,
    creator: null,
  },
  {
    id: "starforged",
    name: "Starforged",
    source: "built-in",
    hasRow: true,
    creator: null,
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The catalogue entry a table row lists as; the database calls it `builtin`. */
function entryFromRow(row: RulesetTableRow): RulesetCatalogueEntry {
  return {
    id: row.id,
    name: row.name,
    source: row.source === "builtin" ? "built-in" : row.source,
    hasRow: true,
    creator: row.creator,
  };
}

export function createRulesetCatalogue(
  loader: RulesetLoader,
): RulesetCatalogue {
  return {
    async list() {
      const rows = await loader.listRulesetRows();
      const rowIds = new Set(rows.map((row) => row.id));
      const mounted = await loader.listMounted();
      return [
        ...rows.map(entryFromRow),
        ...mounted.filter((entry) => !rowIds.has(entry.id)),
      ];
    },

    async load(id) {
      // Built-ins resolve from the shipped packages without reading the
      // table, so start-up and the sign-in page work signed out.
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

      // A mounted ruleset may have no row yet, and at signed-out start-up
      // the table read itself can fail: fall through to the mounted
      // package, but surface the read failure when nothing matches either
      // (#455), so a failed read never reads as a missing ruleset.
      let row: RulesetTableRow | undefined;
      let rowError: unknown;
      try {
        row = await loader.loadRulesetRow(id);
      } catch (e) {
        rowError = e;
      }
      if (row?.source === "user") {
        if (!isRecord(row.content)) {
          throw new Error(`Ruleset ${id} is missing its content`);
        }
        return {
          id,
          name: row.name,
          package: row.content as unknown as Datasworn.Ruleset,
          settings: isRecord(row.settings) ? { ...row.settings } : {},
        };
      }

      const mounted = await loader.loadMounted(id);
      if (!mounted) {
        if (row?.source === "mounted") {
          // The row written at stack start stays when its file is removed;
          // a campaign using it gets this plain message instead of its
          // rules (#298).
          throw new Error(
            `Ruleset ${id} (${row.name}) cannot be loaded: this ruleset's file is missing on the server`,
          );
        }
        // Homebrew collections file their ruleset by its Datasworn id
        // (#299), which for a user ruleset is not its catalogue row id
        // (#272): resolve that id to the row whose content carries it,
        // the dual-match the expansion selector already offers (#303),
        // so a collection made for a user ruleset opens in the editor
        // (#304). A failed resolve keeps the failure below (#455).
        let byDataswornId: RulesetTableRow | undefined;
        try {
          byDataswornId = await loader.loadRulesetRowByDataswornId(id);
        } catch {
          byDataswornId = undefined;
        }
        if (byDataswornId?.source === "user") {
          if (!isRecord(byDataswornId.content)) {
            throw new Error(
              `Ruleset ${byDataswornId.id} is missing its content`,
            );
          }
          return {
            id: byDataswornId.id,
            name: byDataswornId.name,
            package: byDataswornId.content as unknown as Datasworn.Ruleset,
            settings: isRecord(byDataswornId.settings)
              ? { ...byDataswornId.settings }
              : {},
          };
        }
        if (rowError) {
          throw rowError;
        }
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

/**
 * Loads one ruleset's package and raw settings by catalogue id, or by a
 * user ruleset's Datasworn id (the id homebrew collections file, #299).
 * Rejects for an unknown id.
 */
export function load(id: string): Promise<LoadedRuleset> {
  return defaultCatalogue.load(id);
}
