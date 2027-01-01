/**
 * The one parse of the deployment's per-image cap setting (#1237,
 * PR #1274 review round 1): both the browser
 * (`src/api-calls/storage/imageLimits.ts`, from
 * `VITE_CHAT_IMAGE_MAX_MB`) and the AI functions server
 * (`_shared/ai/storedFiles.ts`, from `CHAT_IMAGE_MAX_MB` in the runtime
 * env) read the same CHAT_IMAGE_MAX_MB setting, so the browser, the
 * buckets and the vision turn must refuse the same files on any
 * deployment. Sharing the parse (not just the setting) keeps a drift
 * in validation or default from recreating that mismatch.
 */

/** The per-image cap when the setting is missing or broken, in MB. */
export const DEFAULT_CHAT_IMAGE_MAX_MB = 10;

/**
 * The deployment's per-image cap in megabytes: a positive integer, or
 * the default when the raw setting is missing or broken. The
 * deployment start checks reject anything but a positive integer
 * (`supabase/site/check-image-cap.sh` server-side, `bin/gen-env.py`
 * client-side), so a numeric prefix like "5abc" or "5.9" is broken
 * here too, not a 5 MB cap.
 */
export function parseChatImageMaxMb(raw: string | undefined): number {
  if (!raw || !/^[1-9]\d*$/.test(raw)) {
    return DEFAULT_CHAT_IMAGE_MAX_MB;
  }
  return Number.parseInt(raw, 10);
}
