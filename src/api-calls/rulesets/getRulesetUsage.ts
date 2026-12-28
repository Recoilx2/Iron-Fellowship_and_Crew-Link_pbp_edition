import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

/** A campaign the caller belongs to, named in a ruleset's usage. */
export interface UsageCampaign {
  id: string;
  name: string;
}

/** A character of the caller's own, named in a ruleset's usage. */
export interface UsageCharacter {
  id: string;
  name: string;
  /** The campaign the character plays in, or null for a lone character. */
  campaignId: string | null;
}

/**
 * Some of a list's rows by name, and how many more there are. A ruleset's
 * creator is told the campaigns they belong to and their own characters
 * by name and only the number of the rest: other players' names are not
 * theirs to see.
 */
export interface UsageList<Named> {
  named: Named[];
  /** How many rows are left unnamed. */
  others: number;
}

export interface UsageLists {
  campaigns: UsageList<UsageCampaign>;
  characters: UsageList<UsageCharacter>;
}

/** Where a ruleset is used; `asset` is null unless an asset id was asked about. */
export interface RulesetUsage extends UsageLists {
  /** The campaigns and characters on the ruleset that hold the asset. */
  asset: UsageLists | null;
}

/** How many campaigns, named or not, a usage list counts. */
export function campaignCount(usage: UsageLists): number {
  return usage.campaigns.named.length + usage.campaigns.others;
}

function readNamed<Named>(
  value: unknown,
  read: (row: Record<string, unknown>) => Named | null
): Named[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const rows: Named[] = [];
  for (const entry of value) {
    if (entry && typeof entry === "object") {
      const row = read(entry as Record<string, unknown>);
      if (row) {
        rows.push(row);
      }
    }
  }
  return rows;
}

function readOthers(value: unknown): number {
  return typeof value === "number" && value > 0 ? value : 0;
}

function readLists(value: unknown): UsageLists {
  const lists = (value && typeof value === "object" ? value : {}) as {
    campaigns?: { named?: unknown; other_count?: unknown };
    characters?: { named?: unknown; other_count?: unknown };
  };
  return {
    campaigns: {
      named: readNamed(lists.campaigns?.named, (row) =>
        typeof row.id === "string" && typeof row.name === "string"
          ? { id: row.id, name: row.name }
          : null
      ),
      others: readOthers(lists.campaigns?.other_count),
    },
    characters: {
      named: readNamed(lists.characters?.named, (row) =>
        typeof row.id === "string" && typeof row.name === "string"
          ? {
              id: row.id,
              name: row.name,
              campaignId:
                typeof row.campaign_id === "string" ? row.campaign_id : null,
            }
          : null
      ),
      others: readOthers(lists.characters?.other_count),
    },
  };
}

/**
 * Where a ruleset is used (#728, spec #707): the campaigns playing by it
 * and the characters on it and, given an asset id, those holding that
 * asset. The database function answers only the ruleset's creator and
 * refuses anyone else (and any built-in or config-file ruleset), so the
 * rejection carries the database error. Each list names the campaigns the
 * caller belongs to and their own characters, and counts the rest.
 */
export const getRulesetUsage = createApiFunction<
  { rulesetId: string; assetId?: string },
  RulesetUsage
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc("ruleset_usage", {
    p_ruleset_id: params.rulesetId,
    p_asset_id: params.assetId ?? null,
  });
  if (error) {
    throw error;
  }
  if (!data || typeof data !== "object") {
    throw new Error("No usage was returned for the ruleset.");
  }
  const asset = (data as { asset?: unknown }).asset;
  return {
    ...readLists(data),
    asset: asset ? readLists(asset) : null,
  };
}, "Failed to load where the ruleset is used.");
