import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  constructUserWorldsChannelName,
  constructWorldChannelName,
  worldPayloadToChange,
  worldRowToDocument,
  worldUpdateToColumns,
  type WorldRow,
} from "api-calls/world/_getRef";
import { encodeNoteContent } from "api-calls/notes/noteContent";

// Seam under test (#469 item 1, #474): the world row mapping's
// description seed comes from the notes' seed helper in its leaf home
// (`noteContent`, so the mapping does not import the Note document
// module back), so `worldDescriptionSeedBytes` is spied on here
// (delegating to the real one) while the mapping itself runs for real.
const seedCalls = vi.hoisted(() => ({
  calls: [] as Array<string | null>,
}));
vi.mock("api-calls/notes/noteContent", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("api-calls/notes/noteContent")>();
  return {
    ...actual,
    worldDescriptionSeedBytes: (savedDescription: string | null) => {
      seedCalls.calls.push(savedDescription);
      return actual.worldDescriptionSeedBytes(savedDescription);
    },
  };
});

beforeEach(() => {
  seedCalls.calls.length = 0;
});

function makeRow(overrides: Partial<WorldRow> = {}): WorldRow {
  return {
    id: "world-1",
    setting_key: "ironlands",
    name: "Ironlands",
    description: null,
    introduction: null,
    new_truths: {},
    show_truths: true,
    owner_ids: ["user-1"],
    created_at: "2026-11-12T00:00:00.000Z",
    updated_at: "2026-11-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("world row mapping", () => {
  it("maps a row to the document stores read", () => {
    expect(worldRowToDocument(makeRow())).toMatchObject({
      settingKey: "ironlands",
      name: "Ironlands",
      ownerIds: ["user-1"],
    });
  });

  it("decodes the description bytes for a fresh editor document through the seed helper", () => {
    const bytes = new Uint8Array([1, 2, 3, 250]);
    const saved = encodeNoteContent(bytes);
    const doc = worldRowToDocument(makeRow({ description: saved }));
    expect(doc.worldDescription).toEqual(bytes);
    expect(seedCalls.calls).toEqual([saved]);
  });

  it("omits a description the seed helper cannot decode instead of throwing", () => {
    const doc = worldRowToDocument(
      makeRow({ description: "not base64!!" })
    );
    expect(doc.worldDescription).toBeUndefined();
    expect(seedCalls.calls).toEqual(["not base64!!"]);
  });

  it("omits empty truths and a missing description", () => {
    const doc = worldRowToDocument(makeRow());
    expect(doc.worldDescription).toBeUndefined();
    expect(doc.newTruths).toBeUndefined();
  });

  it("carries the introduction from the row onto the document (#368)", () => {
    const doc = worldRowToDocument(
      makeRow({ introduction: "The bell tolls for a changed harbor." })
    );
    expect(doc.introduction).toBe("The bell tolls for a changed harbor.");
  });

  it("omits an empty introduction so it shows nothing (#368)", () => {
    expect(worldRowToDocument(makeRow()).introduction).toBeUndefined();
    expect(
      worldRowToDocument(makeRow({ introduction: "" })).introduction
    ).toBeUndefined();
  });

  it("writes the introduction to its column (#368)", () => {
    expect(
      worldUpdateToColumns({ introduction: "A new harbor master arrives." })
    ).toEqual({ introduction: "A new harbor master arrives." });
  });

  it("carries the shows-setting-truths switch from the row onto the document (#812)", () => {
    expect(worldRowToDocument(makeRow()).showTruths).toBe(true);
    expect(
      worldRowToDocument(makeRow({ show_truths: false })).showTruths
    ).toBe(false);
  });

  it("writes the shows-setting-truths switch to its column (#812)", () => {
    expect(worldUpdateToColumns({ showTruths: false })).toEqual({
      show_truths: false,
    });
  });

  it("converts app-level updates into row columns", () => {
    expect(
      worldUpdateToColumns({ name: "Renamed", settingKey: "the_forge" })
    ).toEqual({ name: "Renamed", setting_key: "the_forge" });
  });

  it("never maps ownership into row columns", () => {
    expect(worldUpdateToColumns({ name: "Renamed", ownerIds: ["user-2"] })).toEqual({
      name: "Renamed",
    });
  });

  it("opens private channels per person and per world", () => {
    expect(constructUserWorldsChannelName("user-1")).toBe(
      "user-worlds:user-1"
    );
    expect(constructWorldChannelName("world-1")).toBe("world:world-1");
  });

  it("turns row events into upserts and removals", () => {
    expect(
      worldPayloadToChange({
        eventType: "INSERT",
        new: makeRow(),
        old: null,
      })
    ).toMatchObject({ kind: "upsert" });
    expect(
      worldPayloadToChange({
        eventType: "DELETE",
        new: {},
        old: { id: "world-1" },
      })
    ).toEqual({ kind: "remove", key: "world-1" });
  });
});
