import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const MODULE = join(dir, "..", "functions", "shared", "packageReader.ts");
const FIXTURE = join(dir, "fixtures", "the-drowned-bell");

const FILE_PATHS = [
  "adventure.json",
  "books/main.md",
  "pictures/saltmere-harbour.jpg",
  "pictures/brother-anselm.png",
  "pictures/letter-from-the-abbot.jpg",
];

describe("package reader node import (#807)", () => {
  it("imports with plain node and reads the Drowned Bell fixture", async () => {
    const { readPackageManifest } = await import(pathToFileURL(MODULE).href);

    const manifestText = readFileSync(join(FIXTURE, "adventure.json"), "utf8");
    const result = readPackageManifest({
      manifestPath: "adventure.json",
      manifestText,
      filePaths: FILE_PATHS,
    });

    assert.equal(result.problems, undefined);
    const { document } = result;
    assert.equal(document.adventure.name, "The Drowned Bell");
    assert.deepEqual(document.adventure.suggestedRuleset, {
      id: "classic",
      name: "Ironsworn",
    });
    assert.equal(document.adventure.useSettingTruths, true);
    assert.equal(document.books.length, 1);
    assert.equal(document.pictures.length, 3);
    assert.equal(document.places.length, 2);
    assert.equal(document.npcs.length, 2);
    assert.equal(document.lore.length, 2);
    assert.equal(document.tables.length, 2);
    assert.equal(document.handouts.length, 2);
    assert.equal(document.threats.length, 2);
    assert.equal(document.chapters.length, 2);
    // Defaults filled by the reader.
    const witch = document.threats.find((t) => t.key === "salt-witch");
    assert.equal(witch.rank, "dangerous");
    assert.equal(witch.hidden, true);
    const omen = document.tables.find((t) => t.key === "omen");
    assert.equal(omen.die, 100);
    assert.equal(omen.gmOnly, true);
    assert.equal(JSON.stringify(document).includes("x-fixture-note"), false);
  });

  it("refuses formatVersion 2 with the exact message", async () => {
    const { readPackageManifest } = await import(pathToFileURL(MODULE).href);

    const manifest = JSON.parse(
      readFileSync(join(FIXTURE, "adventure.json"), "utf8")
    );
    manifest.formatVersion = 2;

    assert.deepEqual(
      readPackageManifest({
        manifestPath: "adventure.json",
        manifestText: JSON.stringify(manifest),
        filePaths: FILE_PATHS,
      }),
      {
        problems: [
          "This package uses format version 2; this app reads versions up to 1. Update the app, or export the package again from a version that matches.",
        ],
      }
    );
  });

  it("keeps every fixture picture under 2 KB", () => {
    for (const file of FILE_PATHS.filter((p) => p.startsWith("pictures/"))) {
      const { size } = statSync(join(FIXTURE, file));
      assert.ok(size < 2048, `${file} is ${size} bytes`);
      console.log(`${file}: ${size} bytes`);
    }
  });
});
