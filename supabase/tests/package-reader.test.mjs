import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as Y from "yjs";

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

  it("upgrades a playset.json note to Markdown in plain Node (#808)", async () => {
    const { readPackageManifest } = await import(pathToFileURL(MODULE).href);

    // A stored note built the way the note server stores it: a Yjs
    // XmlFragment document, base64 of its update. Built with plain
    // yjs here (no DOM), as the upgrade must read it in plain Node.
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment("default");
    const paragraph = new Y.XmlElement("paragraph");
    const text = new Y.XmlText("The bell rings twice.");
    paragraph.insert(0, [text]);
    text.format(9, 5, { bold: true });
    fragment.insert(0, [paragraph]);
    const contentBase64 = Buffer.from(Y.encodeStateAsUpdate(doc)).toString(
      "base64"
    );

    const result = readPackageManifest({
      manifestPath: "playset.json",
      manifestText: JSON.stringify({
        schemaVersion: 1,
        playset: {
          id: "playset-1",
          name: "The Drowned Bell",
          description: "",
          introduction: "",
          content_filter: {},
        },
        locations: [],
        npcs: [],
        lore: [
          {
            id: "lore-tide",
            playset_id: "playset-1",
            name: "The Tide Ledger",
            image_filenames: [],
            icon: null,
            shared_with_players: true,
            tags: [],
            created_at: "2027-01-03T00:00:00.000Z",
            updated_at: "2027-01-03T00:00:00.000Z",
            publicNote: { contentBase64 },
            gmOnlyNote: null,
            images: [],
          },
        ],
        randomTables: [],
        plotSteps: [],
      }),
      filePaths: ["playset.json"],
    });

    assert.equal(result.problems, undefined);
    assert.equal(result.document.lore[0].text, "The bell **rings** twice.");
    assert.equal(result.document.lore[0].hidden, false);
  });

  it("keeps every fixture picture under 2 KB", () => {
    for (const file of FILE_PATHS.filter((p) => p.startsWith("pictures/"))) {
      const { size } = statSync(join(FIXTURE, file));
      assert.ok(size < 2048, `${file} is ${size} bytes`);
      console.log(`${file}: ${size} bytes`);
    }
  });
});
