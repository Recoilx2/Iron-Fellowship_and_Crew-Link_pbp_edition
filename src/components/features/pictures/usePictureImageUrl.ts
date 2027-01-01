import { useEffect, useState } from "react";
import { logError } from "functions/errorReference";
import {
  loadPictureFile,
  loadPicturePreview,
} from "api-calls/playsets/playsetPictures";
import type { PlaysetPictureTableRow } from "api-calls/playsets/adventureKinds/pictureKind";

/**
 * Resolves one picture's bytes to an object URL (#843), revoking it
 * when the picture changes or the caller goes away. `preview` loads
 * the small preview the grid shows; `file` the full picture, which
 * only the form shows. A file that cannot be read (missing, or no
 * longer permitted) simply stays absent.
 */
export function usePictureImageUrl(
  picture: PlaysetPictureTableRow,
  kind: "preview" | "file"
): string | undefined {
  const [resolved, setResolved] = useState<
    { key: string; url: string } | undefined
  >(undefined);
  const name =
    kind === "preview"
      ? (picture.preview_name ?? picture.storage_name)
      : picture.storage_name;
  const key = `${picture.id}:${kind}:${name}`;

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | undefined;
    const load = kind === "preview" ? loadPicturePreview : loadPictureFile;
    load(picture)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setResolved({ key, url });
      })
      .catch((e) => {
        logError("usePictureImageUrl", e);
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [picture, kind, key]);

  return resolved?.key === key ? resolved.url : undefined;
}
