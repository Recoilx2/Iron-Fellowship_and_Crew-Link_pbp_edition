/**
 * Loads a campaign's ruleset content for the GM assistant's ruleset
 * lookup tools (ticket #405, spec #251, decision #416): the server reads
 * the campaign's ruleset id, then resolves the content by source —
 * built-in and config-file (mounted) rulesets are fetched as Datasworn
 * JSON from the web container, user rulesets' content is read from the
 * catalogue table row. Base ruleset only (decision #417): expansions and
 * homebrew are out of scope.
 *
 * The parser reads only what the lookup tools need — moves (id, name,
 * text) and oracle tables (id, name, dice expression, rows with roll
 * ranges and text) — straight from the Datasworn JSON shape, without the
 * Datasworn library (the server imports no npm packages). Every read
 * carries the caller's JWT through PostgREST, so row-level security stays
 * the only gate.
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import { logServerError } from "../_shared/ai/log.ts";
import { mountedPackageUrl } from "../shared/mountedRulesetPath.ts";

/** One move the lookup tools can return: its id, name and rules text. */
export interface RulesetMove {
  id: string;
  name: string;
  text: string;
}

/** One row of an oracle table: the roll range and its result text. */
export interface RulesetOracleRow {
  low: number;
  high: number;
  result: string;
}

/** One oracle table the lookup tools can return or roll. */
export interface RulesetOracleTable {
  id: string;
  name: string;
  /** The die expression, e.g. "1d100"; parsed for the roll tool. */
  dice: string;
  rows: RulesetOracleRow[];
}

/** The parsed ruleset content the lookup tools read. */
export interface RulesetContent {
  moves: RulesetMove[];
  oracles: RulesetOracleTable[];
}

class RulesetLoadFailed extends Error {}

/** Reads a JSON fetch response, or throws RulesetLoadFailed. */
async function fetchJson(
  fetchImpl: UpstreamFetch,
  url: string,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "GET" });
  } catch {
    logServerError("RULESET_FETCH_FAILED", "ruleset fetch failed");
    throw new RulesetLoadFailed();
  }
  if (!response.ok) {
    logServerError("RULESET_FETCH_FAILED", "ruleset fetch returned non-ok", {
      status: response.status,
    });
    throw new RulesetLoadFailed();
  }
  try {
    return await response.json();
  } catch {
    logServerError("RULESET_FETCH_FAILED", "ruleset fetch returned non-JSON");
    throw new RulesetLoadFailed();
  }
}

/** True when the value is a plain object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses a dice expression like "1d100" into the die size, or null. */
export function parseDieSize(dice: string): number | null {
  const match = /^\d+d(\d+)$/.exec(dice.trim());
  if (!match) return null;
  const size = Number(match[1]);
  return Number.isInteger(size) && size > 0 ? size : null;
}

/**
 * Parses the moves out of a Datasworn ruleset package. Walks every move
 * category's contents; nested collections are followed too. A move with
 * no text is skipped.
 */
function parseMoves(packageJson: Record<string, unknown>): RulesetMove[] {
  const moves: RulesetMove[] = [];
  const seen = new Set<string>();

  const walkCategory = (category: unknown): void => {
    if (!isRecord(category)) return;
    const contents = category.contents;
    if (isRecord(contents)) {
      for (const move of Object.values(contents)) {
        if (!isRecord(move)) continue;
        const id = typeof move._id === "string" ? move._id : null;
        const name = typeof move.name === "string" ? move.name : null;
        const text = typeof move.text === "string" ? move.text : null;
        if (id && name && text && !seen.has(id)) {
          seen.add(id);
          moves.push({ id, name, text });
        }
      }
    }
    const collections = category.collections;
    if (isRecord(collections)) {
      for (const sub of Object.values(collections)) {
        walkCategory(sub);
      }
    }
  };

  const movesRoot = packageJson.moves;
  if (isRecord(movesRoot)) {
    for (const category of Object.values(movesRoot)) {
      walkCategory(category);
    }
  }
  return moves;
}

/**
 * Parses the oracle tables out of a Datasworn ruleset package. Walks every
 * oracle collection's contents and nested collections; only table-type
 * rollables (table_text, table_text2, table_text3) with rows are kept.
 */
function parseOracles(packageJson: Record<string, unknown>): RulesetOracleTable[] {
  const tables: RulesetOracleTable[] = [];
  const seen = new Set<string>();

  const walkCollection = (collection: unknown): void => {
    if (!isRecord(collection)) return;
    const contents = collection.contents;
    if (isRecord(contents)) {
      for (const rollable of Object.values(contents)) {
        if (!isRecord(rollable)) continue;
        const oracleType = rollable.oracle_type;
        if (
          oracleType !== "table_text" &&
          oracleType !== "table_text2" &&
          oracleType !== "table_text3"
        ) {
          continue;
        }
        const id = typeof rollable._id === "string" ? rollable._id : null;
        const name = typeof rollable.name === "string" ? rollable.name : null;
        const dice = typeof rollable.dice === "string" ? rollable.dice : "1d100";
        const rawRows = rollable.rows;
        if (!id || !name || !Array.isArray(rawRows) || seen.has(id)) continue;
        const rows: RulesetOracleRow[] = [];
        for (const row of rawRows) {
          if (!isRecord(row)) continue;
          const roll = row.roll;
          const text = typeof row.text === "string" ? row.text : null;
          if (!isRecord(roll) || !text) continue;
          const low = typeof roll.min === "number" ? roll.min : null;
          const high = typeof roll.max === "number" ? roll.max : null;
          if (low === null || high === null) continue;
          rows.push({ low, high, result: text });
        }
        if (rows.length > 0) {
          seen.add(id);
          tables.push({ id, name, dice, rows });
        }
      }
    }
    const collections = collection.collections;
    if (isRecord(collections)) {
      for (const sub of Object.values(collections)) {
        walkCollection(sub);
      }
    }
  };

  const oraclesRoot = packageJson.oracles;
  if (isRecord(oraclesRoot)) {
    for (const collection of Object.values(oraclesRoot)) {
      walkCollection(collection);
    }
  }
  return tables;
}

/** Parses a Datasworn ruleset package JSON into the lookup tools' shape. */
export function parseRulesetContent(packageJson: unknown): RulesetContent {
  if (!isRecord(packageJson)) {
    throw new RulesetLoadFailed();
  }
  return {
    moves: parseMoves(packageJson),
    oracles: parseOracles(packageJson),
  };
}

/**
 * Fetches a built-in ruleset's JSON from the web container (the Vite
 * build emits it at /builtin-rulesets/<id>.json; decision #416). The
 * path is `builtin-rulesets/`, not `rulesets/`: a physical `rulesets/`
 * directory in the site root would make nginx's `try_files $uri/`
 * serve it instead of the SPA's index.html, breaking the `/rulesets`
 * page route.
 */
async function fetchBuiltinRuleset(
  env: GmAssistantEnv,
  fetchImpl: UpstreamFetch,
  rulesetId: string,
): Promise<unknown> {
  const base = (env.webContainerUrl ?? "").replace(/\/+$/, "");
  if (!base) throw new RulesetLoadFailed();
  return fetchJson(fetchImpl, `${base}/builtin-rulesets/${encodeURIComponent(rulesetId)}.json`);
}

/**
 * Fetches a config-file (mounted) ruleset's JSON from the web container:
 * reads the manifest at /config/rulesets/manifest.json, finds the package
 * whose id matches, and fetches its path.
 */
async function fetchMountedRuleset(
  env: GmAssistantEnv,
  fetchImpl: UpstreamFetch,
  rulesetId: string,
): Promise<unknown> {
  const base = (env.webContainerUrl ?? "").replace(/\/+$/, "");
  if (!base) throw new RulesetLoadFailed();
  const manifest = await fetchJson(
    fetchImpl,
    `${base}/config/rulesets/manifest.json`,
  );
  if (!isRecord(manifest)) throw new RulesetLoadFailed();
  const rulesetRef = manifest.ruleset;
  if (!isRecord(rulesetRef)) throw new RulesetLoadFailed();
  if (rulesetRef.id !== rulesetId) throw new RulesetLoadFailed();
  // The path must pass the one mount-path rule the client's manifest
  // parser enforces (shared/mountedRulesetPath.ts), so a bad manifest
  // cannot point the server anywhere else.
  let packagePath: string;
  try {
    packagePath = mountedPackageUrl(rulesetRef.path).pathname;
  } catch {
    throw new RulesetLoadFailed();
  }
  return fetchJson(fetchImpl, `${base}${packagePath}`);
}

/**
 * Loads the campaign's ruleset content for the lookup tools. Reads the
 * campaign's ruleset id and the catalogue row with the caller's JWT, then
 * resolves by source: user rows carry their content in the table;
 * built-in and mounted rows are fetched from the web container. Throws
 * RulesetLoadFailed when the content cannot be loaded.
 */
export async function loadCampaignRulesetContent(
  env: GmAssistantEnv,
  callerToken: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<RulesetContent> {
  // The campaign's ruleset id.
  const campaign = await postgrest(
    env,
    callerToken,
    `campaigns?id=eq.${encodeURIComponent(campaignId)}&select=ruleset_id`,
    fetchImpl,
  );
  if (campaign.status !== 200 || campaign.rows.length === 0) {
    throw new RulesetLoadFailed();
  }
  const rulesetId = campaign.rows[0].ruleset_id;
  if (typeof rulesetId !== "string" || !rulesetId.trim()) {
    throw new RulesetLoadFailed();
  }

  // The catalogue row names the source.
  const row = await postgrest(
    env,
    callerToken,
    `rulesets?id=eq.${encodeURIComponent(rulesetId)}&select=id,source,content`,
    fetchImpl,
  );
  if (row.status !== 200 || row.rows.length === 0) {
    throw new RulesetLoadFailed();
  }
  const source = row.rows[0].source;
  const content = row.rows[0].content;

  let packageJson: unknown;
  if (source === "user") {
    // A user ruleset carries its Datasworn content in the row.
    packageJson = content;
  } else if (source === "builtin") {
    packageJson = await fetchBuiltinRuleset(env, fetchImpl, rulesetId);
  } else if (source === "mounted") {
    packageJson = await fetchMountedRuleset(env, fetchImpl, rulesetId);
  } else {
    throw new RulesetLoadFailed();
  }

  return parseRulesetContent(packageJson);
}

export { RulesetLoadFailed };
