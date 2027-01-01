import { useEffect, useState } from "react";
import { PICTURE_LIBRARY_BUCKET } from "api-calls/playsets/playsetImages";
import { getBucketImageUrl } from "api-calls/storage/bucketImages";
import { logError } from "functions/errorReference";

/**
 * Resolves one handout picture's stored preview file to an object URL
 * (#841), reading it from the adventure picture library's bucket with
 * the reader's own token, and revoking the URL when the path changes
 * or the caller goes away. A file that cannot be read (missing, or no
 * longer permitted) simply leaves the preview absent: the handout and
 * its text still list.
 */
export function useHandoutPictureUrl(
  previewPath: string | undefined
): string | undefined {
  const [resolved, setResolved] = useState<
    { path: string; url: string } | undefined
  >(undefined);

  useEffect(() => {
    if (!previewPath) {
      return;
    }
    let cancelled = false;
    let objectUrl: string | undefined;
    getBucketImageUrl(
      PICTURE_LIBRARY_BUCKET,
      previewPath,
      "Failed to load the handout's picture."
    )
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setResolved({ path: previewPath, url });
      })
      .catch((e) => {
        logError("useHandoutPictureUrl", e);
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [previewPath]);

  return resolved && resolved.path === previewPath ? resolved.url : undefined;
}
