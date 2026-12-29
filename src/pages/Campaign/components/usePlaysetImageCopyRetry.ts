import { useRef, useState } from "react";
import { PlaysetImageCopy } from "api-calls/playsets/startFromPlayset";
import { copyPlaysetStartImages } from "api-calls/playsets/copyPlaysetStartImages";
import { logError } from "functions/errorReference";

/** A started campaign whose images did not all copy yet (#373): the
 *  GM stays with the form that started it, is told which images are
 *  missing, and Retry copies only those before carrying on. Shared by
 *  the create-campaign dialog and the New campaign steps (#731). */
export interface PendingPlaysetImageCopy {
  campaignId: string;
  playsetStartId: string;
  failedCopies: PlaysetImageCopy[];
}

/**
 * Owns the pending image copy for a form that started a campaign from
 * an adventure: `copyImages` makes an attempt (the first one, with
 * every copy, or a retry, with only the missing ones), keeps the
 * copies that still failed as pending, and calls `onCompleted` with
 * the campaign id once every copy has landed and completion is
 * recorded. A copy attempt that itself blows up keeps the same
 * pending copies, so Retry offers exactly those again.
 */
export function usePlaysetImageCopyRetry(
  onCompleted: (campaignId: string) => void
) {
  const [pendingCopy, setPendingCopy] =
    useState<PendingPlaysetImageCopy | null>(null);
  const [copying, setCopying] = useState(false);
  const copyingRef = useRef(false);
  const completedRef = useRef(onCompleted);
  completedRef.current = onCompleted;

  const copyImages = async (pending: PendingPlaysetImageCopy) => {
    if (copyingRef.current) {
      return;
    }
    copyingRef.current = true;
    setCopying(true);
    try {
      const result = await copyPlaysetStartImages({
        playsetStartId: pending.playsetStartId,
        imageCopies: pending.failedCopies,
      });
      if (result.completed) {
        setPendingCopy(null);
        completedRef.current(pending.campaignId);
      } else {
        setPendingCopy({ ...pending, failedCopies: result.failedCopies });
      }
    } catch (e) {
      logError("usePlaysetImageCopyRetry", e);
      // The copy attempt itself blew up before reporting per-image
      // failures: offer the same copies again rather than carrying on
      // with a campaign whose images may be missing.
      setPendingCopy(pending);
    } finally {
      copyingRef.current = false;
      setCopying(false);
    }
  };

  const retryCopy = () =>
    pendingCopy ? copyImages(pendingCopy) : Promise.resolve();

  return { pendingCopy, copying, copyImages, retryCopy };
}
