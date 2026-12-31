// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  adventureKindDefinitions,
  getAdventureKindDefinition,
} from "./adventureKindDefinitions";
import { loreKindDefinition } from "./adventureKinds/loreKind";
import { randomTableKindDefinition } from "./adventureKinds/randomTableKind";
import type {
  PlaysetLoreTableRow,
  PlaysetRandomTableTableRow,
} from "./_getRef";

// Seam under test: the adventure kind definitions' public mapping
// surface (#798) — a stored row (with its notes, where the kind has
// them) to its adventure-package document item and back, plus the
// registry lookup later export/import code reads kinds through.

const loreRow: PlaysetLoreTableRow = {
  id: "lore-1",
  playset_id: "playset-1",
  name: "The Drowned Bell",
  image_filenames: ["bell.png"],
  icon: { name: "bell" },
  shared_with_players: false,
  tags: ["harbour", "bell"],
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

const randomTableRow: PlaysetRandomTableTableRow = {
  id: "table-1",
  playset_id: "playset-1",
  name: "Weather",
  shared_with_players: true,
  die_size: 6,
  rows: [
    { low: 1, high: 3, result: "Calm" },
    { low: 4, high: 6, result: "Storm" },
  ],
  created_at: "2027-01-03T00:00:00.000Z",
  updated_at: "2027-01-03T00:00:00.000Z",
};

describe("adventure kind definitions", () => {
  it("maps a lore row with public and GM-only notes to its document item and back, field for field", () => {
    const item = loreKindDefinition.toDocumentItem({
      row: loreRow,
      key: "the-drowned-bell",
      publicNoteContent: markdownToYjsUpdate("The bell **rings** beneath the harbour."),
      gmNoteContent: markdownToYjsUpdate("Only the keeper knows."),
      pictureKeys: ["bell-picture"],
    });

    expect(item).toEqual({
      key: "the-drowned-bell",
      name: "The Drowned Bell",
      tags: ["harbour", "bell"],
      text: "The bell **rings** beneath the harbour.",
      gmNotes: "Only the keeper knows.",
      pictures: ["bell-picture"],
      hidden: true,
      app: { icon: { name: "bell" } },
    });

    expect(
      loreKindDefinition.fromDocumentItem(item, {
        pictureFilenames: ["bell.png"],
      })
    ).toEqual({
      name: "The Drowned Bell",
      image_filenames: ["bell.png"],
      icon: { name: "bell" },
      shared_with_players: false,
      tags: ["harbour", "bell"],
    });

    const noteContents = loreKindDefinition.documentItemToNoteContents?.(item);
    expect(noteContents).toBeDefined();
    expect(yjsUpdateToMarkdown(noteContents?.publicNoteContent)).toBe(
      "The bell **rings** beneath the harbour."
    );
    expect(yjsUpdateToMarkdown(noteContents?.gmNoteContent)).toBe(
      "Only the keeper knows."
    );
  });

  it("maps a gap-free 1d6 random table row to its document item and back, field for field", () => {
    const item = randomTableKindDefinition.toDocumentItem({
      row: randomTableRow,
      key: "weather",
    });

    expect(item).toEqual({
      key: "weather",
      name: "Weather",
      die: 6,
      gmOnly: false,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });

    expect(randomTableKindDefinition.fromDocumentItem(item)).toEqual({
      name: "Weather",
      shared_with_players: true,
      die_size: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
  });

  it("looks kinds up by id and lists them in dependency order", () => {
    expect(getAdventureKindDefinition("lore")?.id).toBe("lore");
    expect(getAdventureKindDefinition("random-table")?.id).toBe(
      "random-table"
    );
    expect(getAdventureKindDefinition("no-such-kind")).toBeUndefined();
    expect(adventureKindDefinitions.map((kind) => kind.id)).toEqual([
      "lore",
      "random-table",
    ]);
  });
});
