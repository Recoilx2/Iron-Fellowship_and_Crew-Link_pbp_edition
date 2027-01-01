import JSZip from "jszip";

/**
 * A package zip opened in the browser (#871): the files it holds,
 * each with its path inside the package, and the zip's own size.
 *
 * The package's root is the zip's own root, or the one top-level
 * folder a zip of a folder usually makes (`docs/adventure-package.md`
 * section 2). Every path here is relative to that root, so the
 * import's reader and checks see `adventure.json`, `books/main.md`
 * and so on whichever way the package was zipped, and the folder
 * import (#872) hands over the same kind of map.
 *
 * A zip is unpacked whole, so a large one costs memory; past 200 MB
 * the summary says so and points at the folder import (see
 * `zipSizeWarning`). The hard limit stays well above a half-gig
 * package, which the doc says to bring as a folder.
 */

/** The file picker's and drop target's accepted zip type. */
export const PACKAGE_ZIP_ACCEPT = ".zip,application/zip";

/** The largest zip the page accepts, above the half-gig package the doc names. */
export const MAX_PACKAGE_ZIP_SIZE = 512 * 1024 * 1024;

/** The limit in words, for the drop target and the refusal. */
export const MAX_PACKAGE_ZIP_SIZE_LABEL = `${
  MAX_PACKAGE_ZIP_SIZE / (1024 * 1024)
} MB`;

/** The size past which the summary recommends the folder import instead. */
export const ZIP_MEMORY_WARNING_BYTES = 200 * 1024 * 1024;

/** What a package zip holds: each file by its path inside the package. */
export interface PackageArchive {
  files: Map<string, Blob>;
  sizeBytes: number;
}

/**
 * A zip the person can fix: it is not a zip, it is over the limit, or
 * it holds no package. The dialog shows these in full, unlike an
 * unexpected failure, which shows the generic message with its "ref:".
 */
export class PackageZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageZipError";
  }
}

/** The package's manifest names, newest first: the format, then the old export. */
const MANIFEST_NAMES = ["adventure.json", "playset.json"] as const;

/** Zip metadata nobody means as package content. */
const IGNORED_SEGMENTS: readonly string[] = ["__MACOSX"];
const IGNORED_NAMES = new Set([".DS_Store"]);

function isIgnoredEntry(path: string): boolean {
  const segments = path.split("/");
  if (segments.some((segment) => IGNORED_SEGMENTS.includes(segment))) {
    return true;
  }
  const name = segments[segments.length - 1] ?? "";
  return IGNORED_NAMES.has(name) || name.startsWith("._");
}

/**
 * The prefix the package's paths sit under: nothing (the zip's own
 * root), or the one top-level folder holding the manifest. Undefined
 * when neither holds a manifest.
 */
function packageRootPrefix(paths: readonly string[]): string | undefined {
  if (MANIFEST_NAMES.some((name) => paths.includes(name))) {
    return "";
  }
  const topLevel = new Set(
    paths.map((path) => path.split("/")[0]).filter((segment) => segment !== "")
  );
  if (topLevel.size !== 1) {
    return undefined;
  }
  const folder = [...topLevel][0] as string;
  const holdsManifest = MANIFEST_NAMES.some((name) =>
    paths.includes(`${folder}/${name}`)
  );
  return holdsManifest ? `${folder}/` : undefined;
}

/**
 * Opens a package zip: unpacks its files under their paths relative
 * to the package's root. Refuses a file over the limit before
 * unpacking anything, a file that is not a zip, and a zip that holds
 * no manifest at its root or in its one top-level folder.
 */
export async function readPackageZipFile(file: Blob): Promise<PackageArchive> {
  const sizeBytes = file.size;
  if (sizeBytes > MAX_PACKAGE_ZIP_SIZE) {
    throw new PackageZipError(
      `This adventure zip is over the ${MAX_PACKAGE_ZIP_SIZE_LABEL} limit.`
    );
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch (e) {
    throw new PackageZipError(
      `This adventure zip could not be read: ${
        e instanceof Error ? e.message : String(e)
      }`
    );
  }
  const entries = Object.values(zip.files).filter(
    (entry) => !entry.dir && !isIgnoredEntry(entry.name)
  );
  const paths = entries.map((entry) => entry.name);
  const prefix = packageRootPrefix(paths);
  if (prefix === undefined) {
    throw new PackageZipError(
      "This zip has no adventure.json at its root or in a single top-level folder; it is not an adventure package."
    );
  }
  const files = new Map<string, Blob>();
  for (const entry of entries) {
    const path = entry.name.slice(prefix.length);
    if (path === "") continue;
    files.set(path, await entry.async("blob"));
  }
  return { files, sizeBytes };
}

/**
 * The summary's warning for a zip this large: it is held in memory
 * whole, so the doc recommends a folder import on a desktop. Null
 * under 200 MB, where unpacking it is unremarkable.
 */
export function zipSizeWarning(sizeBytes: number): string | null {
  if (sizeBytes <= ZIP_MEMORY_WARNING_BYTES) {
    return null;
  }
  const megabytes = Math.round(sizeBytes / (1024 * 1024));
  return `This zip is ${megabytes} MB, so the browser holds it all in memory while it imports. On a desktop, importing the folder instead is gentler.`;
}
