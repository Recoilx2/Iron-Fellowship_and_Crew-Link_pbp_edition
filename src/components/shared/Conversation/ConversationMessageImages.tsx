import { useEffect, useState } from "react";
import { Box, Dialog, Stack } from "@mui/material";

/**
 * The images a message carries, as thumbnails under it with the full image
 * in a dialog on tap (spec #251, #413; ticket #991): the one thumbnail
 * component for both surfaces that show stored images. The caller supplies
 * how one path's bytes are loaded — the chat loads them with the viewer's
 * own token, the GM assistant with the GM's — and this component only
 * shows them, revoking each object URL when the image is replaced or, in
 * load-once mode, the message leaves the screen.
 *
 * Without `reloadSeconds` an image loads once for a given path list. With
 * it (the chat feed), bytes are cached across mounts and fetched again on
 * that cadence — on display and once a minute while mounted — so a viewer
 * whose access is revoked stops seeing the image shortly after; the
 * replaced object URL is revoked, so the old bytes are freed. `cacheKey`
 * namespaces that cache per bucket, so two surfaces never share an entry.
 */

/** Loads one stored image's bytes and returns an object URL for them. */
export type ConversationImageLoader = (path: string) => Promise<string>;

// A fetch counts as stale shortly before the reload cadence, so the
// refresh lands before access changes should show.
const REFRESH_SKEW_MS = 60 * 1000;

const urlCache = new Map<string, { url: string; loadedAt: number }>();

function freshCachedUrl(
  key: string,
  reloadSeconds: number,
  now: number
): string | undefined {
  const entry = urlCache.get(key);
  if (
    entry &&
    now - entry.loadedAt <
      reloadSeconds * 1000 - REFRESH_SKEW_MS
  ) {
    return entry.url;
  }
  return undefined;
}

export function ConversationMessageImages(props: {
  paths: readonly string[];
  loadUrl: ConversationImageLoader;
  /** Re-fetch on this cadence (seconds), caching between mounts; absent loads once. */
  reloadSeconds?: number;
  /** Cache namespace for reload mode, so buckets never share an entry. */
  cacheKey?: string;
}) {
  const { paths, loadUrl, reloadSeconds, cacheKey } = props;
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const pathsKey = paths.join("\n");
  const keyFor = (path: string): string => `${cacheKey ?? ""}\n${path}`;

  // Load-once mode: the assistant's thumbnails. Each object URL is revoked
  // when its path list is replaced or the message leaves the screen.
  useEffect(() => {
    if (reloadSeconds !== undefined) {
      return;
    }
    let live = true;
    const loaded: string[] = [];
    for (const path of pathsKey.length > 0 ? pathsKey.split("\n") : []) {
      loadUrl(path).then(
        (url) => {
          if (!live) {
            URL.revokeObjectURL(url);
            return;
          }
          loaded.push(url);
          setUrls((current) =>
            current[path] === url ? current : { ...current, [path]: url }
          );
        },
        () => {
          // A refused or missing image shows nothing: the message's words
          // stay readable, and the access rules answered.
          if (live) {
            setFailed((current) => ({ ...current, [path]: true }));
          }
        }
      );
    }
    return () => {
      live = false;
      for (const url of loaded) {
        URL.revokeObjectURL(url);
      }
    };
    // The loader is the caller's module function; a new path list alone
    // asks for a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathsKey, reloadSeconds]);

  // Reload mode: the chat feed. Bytes are cached with their load time and
  // fetched again on the cadence, so revoked access stops showing shortly
  // after; cached URLs survive unmount for the next showing.
  useEffect(() => {
    if (reloadSeconds === undefined) {
      return;
    }
    const reloadEverySeconds = reloadSeconds;
    let live = true;

    function resolve(path: string) {
      const key = keyFor(path);
      if (freshCachedUrl(key, reloadEverySeconds, Date.now())) {
        return;
      }
      loadUrl(path).then(
        (url) => {
          if (!live) {
            URL.revokeObjectURL(url);
            return;
          }
          const previous = urlCache.get(key)?.url;
          urlCache.set(key, { url, loadedAt: Date.now() });
          if (previous && previous !== url) {
            URL.revokeObjectURL(previous);
          }
          setUrls((current) =>
            current[path] === url ? current : { ...current, [path]: url }
          );
        },
        () => {
          if (live) {
            setFailed((current) => ({ ...current, [path]: true }));
          }
        }
      );
    }

    for (const path of paths) {
      resolve(path);
    }
    const refresh = setInterval(() => {
      if (!live) {
        return;
      }
      for (const path of paths) {
        resolve(path);
      }
    }, REFRESH_SKEW_MS);
    return () => {
      live = false;
      clearInterval(refresh);
    };
    // The loader and cache key are the caller's module constants; a new
    // path array alone asks for a resolve, as the feed's re-render does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths, reloadSeconds]);

  if (paths.length === 0) {
    return null;
  }

  const urlFor = (path: string): string | undefined =>
    reloadSeconds === undefined
      ? urls[path]
      : (freshCachedUrl(keyFor(path), reloadSeconds, Date.now()) ??
        urls[path]);

  const open = openIndex !== null ? paths[openIndex] : undefined;
  const openUrl = open ? urlFor(open) : undefined;

  return (
    <>
      <Stack
        direction={"row"}
        spacing={1}
        sx={{ flexWrap: "wrap", py: 0.5 }}
        aria-label={"Attached images"}
      >
        {paths.map((path, index) => {
          const url = urlFor(path);
          if (failed[path]) {
            return null;
          }
          return (
            <Box
              key={path}
              component={"img"}
              src={url}
              alt={`Attached image ${index + 1}`}
              onClick={() => url && setOpenIndex(index)}
              sx={{
                maxWidth: 240,
                maxHeight: 160,
                objectFit: "cover",
                borderRadius: 1,
                cursor: url ? "pointer" : "default",
              }}
            />
          );
        })}
      </Stack>
      <Dialog
        open={open !== undefined}
        onClose={() => setOpenIndex(null)}
        maxWidth={"lg"}
        aria-label={"Attached image"}
      >
        {openUrl && (
          <Box
            component={"img"}
            src={openUrl}
            alt={"Attached image enlarged"}
            sx={{ maxWidth: "90vw", maxHeight: "90vh", display: "block" }}
          />
        )}
      </Dialog>
    </>
  );
}
