import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { isRecord } from "functions/isRecord";

/**
 * The one transactional apply's browser call (#824): names the
 * staged adventure document and the adventure it stages for, and
 * the database applies it in one transaction — the header fields
 * present overwrite the adventure's, each listed kind's step adds
 * its items, and the staging is deleted as the apply commits. A
 * refusal (a bad document shape, a caller who is not the creator)
 * writes nothing and leaves the staging for `discardStaging`.
 * Spec 3's Break it down calls this same function for its drafts.
 */

/** What the apply returns: counts per kind and each kind's key-to-id map. */
export interface ApplyAdventureDocumentResult {
  counts: Record<string, number>;
  ids: Record<string, Record<string, string>>;
}

function readResult(value: unknown): ApplyAdventureDocumentResult | undefined {
  if (!isRecord(value) || !isRecord(value.counts) || !isRecord(value.ids)) {
    return undefined;
  }
  const counts: Record<string, number> = {};
  for (const [kind, count] of Object.entries(value.counts)) {
    if (typeof count !== "number") {
      return undefined;
    }
    counts[kind] = count;
  }
  const ids: Record<string, Record<string, string>> = {};
  for (const [kind, byKey] of Object.entries(value.ids)) {
    if (!isRecord(byKey)) {
      return undefined;
    }
    const map: Record<string, string> = {};
    for (const [key, id] of Object.entries(byKey)) {
      if (typeof id !== "string") {
        return undefined;
      }
      map[key] = id;
    }
    ids[kind] = map;
  }
  return { counts, ids };
}

const applyStagedDocumentRequest = createApiFunction<
  { playsetId: string; stagingId: string },
  ApplyAdventureDocumentResult
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc(
    "apply_adventure_document",
    { p_playset_id: params.playsetId, p_staging_id: params.stagingId }
  );
  if (error) {
    throw error;
  }
  const result = readResult(data);
  if (!result) {
    throw new Error("The apply returned no result for the adventure document.");
  }
  return result;
}, "Failed to apply the staged adventure document.");

/**
 * Applies one staged adventure document to its adventure in one
 * transaction (#824) and returns the counts per kind and the map
 * from each kind's keys to the new ids. The staging is deleted by
 * the apply itself when it commits; on a refusal nothing is
 * written and the caller discards the staging with one call.
 */
export function applyStagedDocument(params: {
  playsetId: string;
  stagingId: string;
}): Promise<ApplyAdventureDocumentResult> {
  return applyStagedDocumentRequest(params);
}
