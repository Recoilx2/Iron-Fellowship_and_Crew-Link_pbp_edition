import { useEffect, useState } from "react";
import { getPlaysetImageUrl } from "api-calls/playsets/playsetImages";
import { logError } from "functions/errorReference";

/**
 * Resolves one stored playset image to an object URL (#485), revoking
 * it when the filename changes or the caller goes away. A file that
 * cannot be read (missing, or no longer permitted) simply stays absent.
 */
export function useResolvedPlaysetImageUrl(
  playsetId: string,
  itemId: string,
  filename: string | null | undefined
): string | undefined {
  const [resolved, setResolved] = useState<
    { key: string; url: string } | undefined
  >(undefined);
  const key = filename ? `${playsetId}/${itemId}/${filename}` : undefined;

  useEffect(() => {
    if (!filename || !key) {
      return;
    }
    let cancelled = false;
    let objectUrl: string | undefined;
    getPlaysetImageUrl(playsetId, itemId, filename)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setResolved({ key, url });
      })
      .catch((e) => {
        logError("useResolvedPlaysetImageUrl", e);
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [playsetId, itemId, filename, key]);

  return key && resolved?.key === key ? resolved.url : undefined;
}
