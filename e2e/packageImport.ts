import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import JSZip from "jszip";

import { adminClient, type StackConfig } from "./fixtures";

/**
 * The invented adventure package and its zips for the browser specs
 * (#871, spec #708). The package lives at
 * `supabase/tests/fixtures/the-drowned-bell`, the same fixture the
 * reader, the checks and the prepare step's unit tests use, so the
 * specs import the very package those steps prove. Nothing here
 * reaches into the app: a spec builds a zip from the fixture, hands
 * it to the page's file picker and reads back what the page shows.
 *
 * Kept out of `e2e/fixtures.ts` per the ticket's approach
 * constraints: a browser helper this ticket starts lives in a helper
 * file of its own.
 */

/** The fixture package's folder on disk. */
export const PACKAGE_FIXTURE = join(
  process.cwd(),
  "supabase/tests/fixtures/the-drowned-bell"
);

/** One file as the browser's file picker takes it. */
export interface PackageZipFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface PackageZipOptions {
  /**
   * Zip everything under this one top-level folder, the way zipping a
   * folder does; the package's root is then that folder.
   */
  topFolder?: string;
  /** Change the package before it is zipped: edit a file, add one. */
  edit?: (files: Map<string, Buffer>) => void;
}

/** The fixture's files, by their path inside the package. */
export function fixturePackageFiles(): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      const inside = relative(PACKAGE_FIXTURE, path).split(sep).join("/");
      files.set(inside, readFileSync(path));
    }
  };
  walk(PACKAGE_FIXTURE);
  return files;
}

/**
 * The fixture as a zip file the page can import: its files by their
 * paths inside the package, optionally under one top-level folder,
 * after `edit` has changed them.
 */
export async function packageZipFile(
  options: PackageZipOptions = {}
): Promise<PackageZipFile> {
  const files = fixturePackageFiles();
  options.edit?.(files);
  const zip = new JSZip();
  const prefix = options.topFolder ? `${options.topFolder}/` : "";
  for (const [path, bytes] of files) {
    zip.file(`${prefix}${path}`, bytes);
  }
  const buffer = await zip.generateAsync({ type: "nodebuffer" });
  return {
    name: `${options.topFolder ?? "the-drowned-bell"}.zip`,
    mimeType: "application/zip",
    buffer,
  };
}

/** The manifest as JSON, for a spec that breaks one thing in it. */
export function fixtureManifest(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(PACKAGE_FIXTURE, "adventure.json"), "utf8")
  ) as Record<string, unknown>;
}

/** Every file under one storage folder, as full paths. */
async function listFiles(
  config: StackConfig,
  bucket: string,
  folder: string
): Promise<string[]> {
  const paths: string[] = [];
  const { data } = await adminClient(config)
    .storage.from(bucket)
    .list(folder, { limit: 100 });
  for (const entry of data ?? []) {
    const path = `${folder}/${entry.name}`;
    if (entry.id) {
      paths.push(path);
      continue;
    }
    paths.push(...(await listFiles(config, bucket, path)));
  }
  return paths;
}

/**
 * Deletes an imported adventure and the files it left: its picture
 * library folder, its old-style item picture folders and its row
 * (books, staging and items go with the row).
 */
export async function deleteAdventureWithFiles(
  config: StackConfig,
  playsetId: string
): Promise<void> {
  const admin = adminClient(config);
  const library = await listFiles(config, "picture-library", `playsets/${playsetId}`);
  if (library.length > 0) {
    await admin.storage.from("picture-library").remove(library);
  }
  const itemPictures = await listFiles(config, "playset-images", playsetId);
  if (itemPictures.length > 0) {
    await admin.storage.from("playset-images").remove(itemPictures);
  }
  await admin.from("playsets").delete().eq("id", playsetId);
}
