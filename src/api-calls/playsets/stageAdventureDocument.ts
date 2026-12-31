import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  splitPreparedDocument,
  type PreparedDocument,
} from "../../../supabase/functions/shared/preparedDocument.ts";

/**
 * The one request cap for staging a prepared adventure document
 * (#823): every staging request stays under it, so the whole
 * document never travels in one request. 1 MB at most; the live
 * test measures a request at this size through the gateway (see
 * the ticket handoff for the measured size), and if that ceiling
 * ever proves lower, only this number — and the part count —
 * changes.
 */
export const STAGING_REQUEST_CAP_BYTES = 1024 * 1024;

const encoder = new TextEncoder();

function jsonByteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/**
 * The bytes the inserted row adds around a part — the staging and
 * adventure ids and the field names — measured on the real ids, so
 * the parts are split against what is left of the cap.
 */
function rowEnvelopeBytes(stagingId: string, playsetId: string): number {
  const withIds = {
    staging_id: stagingId,
    playset_id: playsetId,
    part_number: 999_999_999,
    kind: "book-section",
    content: null,
  };
  const barePart = {
    part_number: 999_999_999,
    kind: "book-section",
    content: null,
  };
  return jsonByteLength(withIds) - jsonByteLength(barePart) + 64;
}

const stageDocumentRequest = createApiFunction<
  { playsetId: string; prepared: PreparedDocument; cap?: number },
  string
>(async (params) => {
  const cap = params.cap ?? STAGING_REQUEST_CAP_BYTES;
  const client = getSupabaseClient();

  // Split before beginning, with a placeholder staging id of the
  // same uuid length the database returns, so a split that cannot
  // fit under the cap leaves no partial staging behind.
  const PLACEHOLDER_STAGING_ID = "00000000-0000-0000-0000-000000000000";
  const contentCap =
    cap - rowEnvelopeBytes(PLACEHOLDER_STAGING_ID, params.playsetId);
  if (contentCap <= 0) {
    throw new Error(
      `the request cap of ${cap} bytes is too small to stage an adventure document`
    );
  }
  const parts = splitPreparedDocument(params.prepared, contentCap);

  const { data: stagingId, error } = await client.rpc(
    "begin_adventure_staging",
    { p_playset_id: params.playsetId }
  );
  if (error) {
    throw error;
  }
  if (typeof stagingId !== "string" || stagingId === "") {
    throw new Error("No staging was started for the adventure document.");
  }
  for (const part of parts) {
    const { error: insertError } = await client.from("playset_stagings").insert({
      staging_id: stagingId,
      playset_id: params.playsetId,
      part_number: part.part_number,
      kind: part.kind,
      content: part.content,
    });
    if (insertError) {
      throw insertError;
    }
  }
  return stagingId;
}, "Failed to stage the adventure document.");

const discardStagingRequest = createApiFunction<string, void>(async (stagingId) => {
  const { error } = await getSupabaseClient().rpc(
    "discard_adventure_staging",
    { p_staging_id: stagingId }
  );
  if (error) {
    throw error;
  }
}, "Failed to discard the staged adventure document.");

/**
 * Stages a prepared adventure document in parts under the request
 * cap (#823): starts a staging (deleting that adventure's stagings
 * older than a day), then inserts one part per request — book
 * sections first, then the items in batches. Returns the staging
 * id the transactional apply will name.
 */
export function stageDocument(
  playsetId: string,
  prepared: PreparedDocument,
  options: { cap?: number } = {}
): Promise<string> {
  return stageDocumentRequest({
    playsetId,
    prepared,
    cap: options.cap,
  });
}

/** Discards one staging's parts in one call (#823). */
export function discardStaging(stagingId: string): Promise<void> {
  return discardStagingRequest(stagingId);
}
