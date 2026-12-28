import { useEffect, useState } from "react";
import { Box, Dialog, Stack } from "@mui/material";

/**
 * The images a message carries, as thumbnails under it with the full image
 * in a dialog on tap (spec #251, #413). The caller supplies how one path's
 * bytes are loaded — the GM assistant loads them with the GM's own token,
 * through the bucket's access rules — and this component only shows them,
 * revoking each object URL when the image is replaced or the message leaves
 * the screen.
 */

/** Loads one stored image's bytes and returns an object URL for them. */
export type ConversationImageLoader = (path: string) => Promise<string>;

export function ConversationMessageImages(props: {
  paths: readonly string[];
  loadUrl: ConversationImageLoader;
}) {
  const { paths, loadUrl } = props;
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const pathsKey = paths.join("\n");

  useEffect(() => {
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
  }, [pathsKey]);

  if (paths.length === 0) {
    return null;
  }

  const open = openIndex !== null ? paths[openIndex] : undefined;
  const openUrl = open ? urls[open] : undefined;

  return (
    <>
      <Stack
        direction={"row"}
        spacing={1}
        sx={{ flexWrap: "wrap", py: 0.5 }}
        aria-label={"Attached images"}
      >
        {paths.map((path, index) => (
          <Box
            key={path}
            component={"img"}
            src={urls[path]}
            alt={`Attached image ${index + 1}`}
            onClick={() => urls[path] && setOpenIndex(index)}
            sx={{
              maxWidth: 240,
              maxHeight: 160,
              objectFit: "cover",
              borderRadius: 1,
              cursor: urls[path] ? "pointer" : "default",
            }}
          />
        ))}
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
