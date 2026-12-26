import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { encodeNoteContent } from "./noteContent";
import {
  decodeNoteBytes,
  readNoteTextFromDoc,
  replaceNoteTextInDoc,
} from "./noteText";
import {
  campaignNoteRef,
  characterNoteRef,
  createInMemoryNoteDocumentStore,
  createSessionNoteDocumentStore,
  noteDocumentName,
  playsetNoteRef,
  worldDescriptionRef,
  worldNoteRef,
  type NoteRef,
} from "./noteDocument";

// The saved copies behind the session store: one base64 content (or world
// description) per table and id, served through a stubbed Supabase client.
const fake = vi.hoisted(() => ({
  saved: new Map<string, Map<string, string | null>>(),
  fromCalls: [] as string[],
}));
vi.mock("config/supabase.config", () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      fake.fromCalls.push(table);
      return {
        select: () => ({
          in: async (_column: string, ids: string[]) => {
            const byId = fake.saved.get(table) ?? new Map();
            const data = ids
              .filter((id) => byId.has(id))
              .map((id) =>
                table === "worlds"
                  ? { id, description: byId.get(id) ?? null }
                  : { note_id: id, content: byId.get(id) ?? null }
              );
            return { data, error: null };
          },
        }),
        upsert: async (row: { note_id: string; content: string | null }) => {
          const byId = fake.saved.get(table) ?? new Map();
          byId.set(row.note_id, row.content);
          fake.saved.set(table, byId);
          return { error: null };
        },
      };
    },
  }),
}));

// The saved-copy listeners the session store delegates to (ticket #469
// item 7): recorded here so the delegation test can check the session
// store's follower reaches the right listener for each note kind,
// without a live stack.
const followerCalls = vi.hoisted(() => ({
  noteContent: [] as unknown[][],
  worldNoteContent: [] as unknown[][],
  world: [] as unknown[][],
}));
vi.mock("./listenToNoteContent", () => ({
  listenToNoteContent: (...args: unknown[]) => {
    followerCalls.noteContent.push(args);
    return () => {};
  },
}));
vi.mock("api-calls/world/worldNotes", () => ({
  WORLD_NOTE_CONTENTS_TABLE: "world_note_contents",
  listenToWorldNoteContent: (...args: unknown[]) => {
    followerCalls.worldNoteContent.push(args);
    return () => {};
  },
}));
vi.mock("api-calls/world/listenToWorld", () => ({
  listenToWorld: (...args: unknown[]) => {
    followerCalls.world.push(args);
    return () => {};
  },
}));

function savedContent(text: string): string {
  const doc = new Y.Doc();
  replaceNoteTextInDoc(doc, text);
  return encodeNoteContent(Y.encodeStateAsUpdate(doc));
}

function seedSaved(table: string, id: string, text: string): void {
  const byId = fake.saved.get(table) ?? new Map<string, string | null>();
  byId.set(id, savedContent(text));
  fake.saved.set(table, byId);
}

const SAVE_FAILED = /Couldn't save the note\. Try again\. \(ref: [A-Z0-9]{6}\)/;

const KINDS: Array<{ label: string; ref: NoteRef; documentName: string }> = [
  {
    label: "character note",
    ref: characterNoteRef("character-note-1"),
    documentName: "character-notes/character-note-1",
  },
  {
    label: "campaign note",
    ref: campaignNoteRef("campaign-note-1"),
    documentName: "campaign-notes/campaign-note-1",
  },
  {
    label: "world note",
    ref: worldNoteRef("world-note-1"),
    documentName: "world-notes/world-note-1",
  },
  {
    label: "world description",
    ref: worldDescriptionRef("world-1"),
    documentName: "world-descriptions/world-1",
  },
];

beforeEach(() => {
  fake.saved.clear();
  fake.fromCalls.length = 0;
  followerCalls.noteContent.length = 0;
  followerCalls.worldNoteContent.length = 0;
  followerCalls.world.length = 0;
});

// Seam under test: the Note document module's interface (ticket #425),
// run against the in-memory document and against the session store with a
// stand-in note server. Callers see read, replace and add text, saved
// bytes for bulk reads and followers, and a clean failure when a write
// cannot reach the note server.
describe("note document (in-memory)", () => {
  it.each(KINDS)(
    "reads, replaces and adds text for a $label",
    async ({ ref }) => {
      const store = createInMemoryNoteDocumentStore([
        { ref, text: "Original text." },
      ]);

      await expect(store.readText(ref)).resolves.toBe("Original text.");

      await store.replaceText(ref, "Replaced text.");
      await expect(store.readText(ref)).resolves.toBe("Replaced text.");

      await store.addText(ref, "Added paragraph.");
      await expect(store.readText(ref)).resolves.toBe(
        "Replaced text.\nAdded paragraph."
      );
    }
  );

  it("adds paragraph text to a note that has none yet, with no leading blank line", async () => {
    const ref = campaignNoteRef("campaign-note-1");
    const store = createInMemoryNoteDocumentStore();

    await store.addText(ref, "First paragraph.");

    await expect(store.readText(ref)).resolves.toBe("First paragraph.");
  });

  it("fails writes with the generic message and writes nothing to the saved copy when the note server is unreachable", async () => {
    const ref = worldNoteRef("world-note-1");
    const store = createInMemoryNoteDocumentStore(
      [{ ref, text: "Saved text." }],
      { reachable: false }
    );

    await expect(store.replaceText(ref, "New text.")).rejects.toThrow(
      SAVE_FAILED
    );
    await expect(store.addText(ref, "New text.")).rejects.toThrow(SAVE_FAILED);

    const saved = await store.readSavedBytes([ref]);
    expect(decodeNoteBytes(saved.get(noteDocumentName(ref)) ?? new Uint8Array())).toBe(
      "Saved text."
    );
  });

  it("falls back to the saved copy's text for a read when the note server is unreachable", async () => {
    const ref = characterNoteRef("character-note-1");
    const store = createInMemoryNoteDocumentStore(
      [{ ref, text: "Saved text." }],
      { reachable: false }
    );

    await expect(store.readText(ref)).resolves.toBe("Saved text.");
  });

  it("follows a note's saved bytes and their later changes", async () => {
    const ref = campaignNoteRef("campaign-note-1");
    const store = createInMemoryNoteDocumentStore([
      { ref, text: "First saved text." },
    ]);
    const seen: string[] = [];
    const stop = store.followSavedBytes(
      ref,
      (bytes) => seen.push(bytes ? decodeNoteBytes(bytes) : "(no saved bytes)"),
      () => {}
    );

    await store.replaceText(ref, "Second saved text.");
    stop();
    await store.replaceText(ref, "Third saved text.");

    expect(seen).toEqual(["First saved text.", "Second saved text."]);
  });

  it("bulk-reads saved bytes for every listed note, null where nothing is saved", async () => {
    const store = createInMemoryNoteDocumentStore([
      { ref: KINDS[0].ref, text: "Character saved." },
      { ref: KINDS[3].ref, text: "World description saved." },
    ]);

    const saved = await store.readSavedBytes(
      KINDS.map((kind) => kind.ref)
    );

    expect(
      decodeNoteBytes(
        saved.get(KINDS[0].documentName) ?? new Uint8Array()
      )
    ).toBe("Character saved.");
    expect(
      decodeNoteBytes(
        saved.get(KINDS[3].documentName) ?? new Uint8Array()
      )
    ).toBe("World description saved.");
    expect(saved.get(KINDS[1].documentName)).toBeNull();
    expect(saved.get(KINDS[2].documentName)).toBeNull();
  });

  it("writes saved bytes directly, for a playset import to seed (#386)", async () => {
    const ref = playsetNoteRef("playset-note-1");
    const store = createInMemoryNoteDocumentStore();

    await store.writeSavedBytes(ref, new Uint8Array([1, 2, 3]));

    const saved = await store.readSavedBytes([ref]);
    expect(saved.get(noteDocumentName(ref))).toEqual(
      new Uint8Array([1, 2, 3])
    );
  });
});

describe("note document (session store)", () => {
  it("replaces each kind through a short session under that kind's document name, then closes it", async () => {
    const docs = new Map<string, Y.Doc>();
    const opened: string[] = [];
    let closes = 0;
    const store = createSessionNoteDocumentStore({
      openSession: async (ref) => {
        const name = noteDocumentName(ref);
        opened.push(name);
        const doc = docs.get(name) ?? new Y.Doc();
        docs.set(name, doc);
        return {
          text: () => readNoteTextFromDoc(doc),
          replace: async (text: string) => {
            replaceNoteTextInDoc(doc, text);
          },
          close: () => {
            closes += 1;
          },
        };
      },
    });

    for (const { ref } of KINDS) {
      await store.replaceText(ref, "Written through the session.");
    }

    expect(opened).toEqual(KINDS.map((kind) => kind.documentName));
    expect(closes).toBe(KINDS.length);
    // A successful write never touches the saved copy: no contents
    // table (or worlds row) is queried on the way through (ticket #475).
    expect(fake.fromCalls).toEqual([]);
    for (const { documentName } of KINDS) {
      expect(
        readNoteTextFromDoc(docs.get(documentName) as Y.Doc)
      ).toBe("Written through the session.");
    }
  });

  it("fails a write with the generic message, touching no saved copy, when the note server never answers", async () => {
    const store = createSessionNoteDocumentStore({
      openSession: () => new Promise(() => {}),
      writeTimeoutMs: 40,
    });

    await expect(
      store.replaceText(worldDescriptionRef("world-1"), "New description.")
    ).rejects.toThrow(SAVE_FAILED);
    await expect(
      store.addText(worldDescriptionRef("world-1"), "New description.")
    ).rejects.toThrow(SAVE_FAILED);

    expect(fake.fromCalls).toEqual([]);
  });

  it("reads through the session when the note server answers, preferring it over the saved copy", async () => {
    const ref = campaignNoteRef("campaign-note-1");
    seedSaved("campaign_note_contents", ref.id, "Saved text.");
    const doc = new Y.Doc();
    replaceNoteTextInDoc(doc, "Live text.");
    const store = createSessionNoteDocumentStore({
      openSession: async () => ({
        text: () => readNoteTextFromDoc(doc),
        replace: async () => {},
        close: () => {},
      }),
    });

    await expect(store.readText(ref)).resolves.toBe("Live text.");
  });

  it("falls back to the saved copy within the time limit when the note server never answers a read", async () => {
    const ref = campaignNoteRef("campaign-note-1");
    seedSaved("campaign_note_contents", ref.id, "Saved text.");
    const store = createSessionNoteDocumentStore({
      openSession: () => new Promise(() => {}),
      readTimeoutMs: 40,
    });

    const started = Date.now();
    await expect(store.readText(ref)).resolves.toBe("Saved text.");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("bulk-reads saved bytes from the saved copies without opening sessions", async () => {
    seedSaved("character_note_contents", "character-note-1", "Character saved.");
    seedSaved("campaign_note_contents", "campaign-note-1", "Campaign saved.");
    seedSaved("world_note_contents", "world-note-1", "World note saved.");
    seedSaved("worlds", "world-1", "World description saved.");
    let opens = 0;
    const store = createSessionNoteDocumentStore({
      openSession: async () => {
        opens += 1;
        throw new Error("must not open a session for a bulk read");
      },
    });

    const saved = await store.readSavedBytes(KINDS.map((kind) => kind.ref));

    expect(opens).toBe(0);
    expect(
      decodeNoteBytes(saved.get(KINDS[0].documentName) ?? new Uint8Array())
    ).toBe("Character saved.");
    expect(
      decodeNoteBytes(saved.get(KINDS[1].documentName) ?? new Uint8Array())
    ).toBe("Campaign saved.");
    expect(
      decodeNoteBytes(saved.get(KINDS[2].documentName) ?? new Uint8Array())
    ).toBe("World note saved.");
    expect(
      decodeNoteBytes(saved.get(KINDS[3].documentName) ?? new Uint8Array())
    ).toBe("World description saved.");
    expect([...fake.fromCalls].sort()).toEqual([
      "campaign_note_contents",
      "character_note_contents",
      "world_note_contents",
      "worlds",
    ]);
  });

  it("writes saved bytes straight to a playset note's contents row (#386)", async () => {
    const ref = playsetNoteRef("playset-note-1");
    const store = createSessionNoteDocumentStore({
      openSession: async () => {
        throw new Error("must not open a session for a saved-bytes write");
      },
    });

    await store.writeSavedBytes(ref, new Uint8Array([1, 2, 3]));

    expect(fake.fromCalls).toEqual(["playset_note_contents"]);
    expect(
      fake.saved.get("playset_note_contents")?.get("playset-note-1")
    ).toBe(encodeNoteContent(new Uint8Array([1, 2, 3])));
    const saved = await store.readSavedBytes([ref]);
    expect(saved.get(noteDocumentName(ref))).toEqual(
      new Uint8Array([1, 2, 3])
    );
  });

  it("refuses saved-bytes writes for a world description, which has no contents table", async () => {
    const store = createSessionNoteDocumentStore({
      openSession: async () => {
        throw new Error("must not open a session for a saved-bytes write");
      },
    });

    await expect(
      store.writeSavedBytes(
        worldDescriptionRef("world-1"),
        new Uint8Array([1, 2, 3])
      )
    ).rejects.toThrow("no saved copy to write");
    expect(fake.fromCalls).toEqual([]);
  });

  it("delegates its saved-copy follower to the saved-copy listeners for each note kind", () => {
    const store = createSessionNoteDocumentStore({
      openSession: async () => {
        throw new Error("must not open a session for a saved-copy follow");
      },
    });
    const seenBytes: Array<Uint8Array | undefined> = [];
    const seenErrors: unknown[] = [];
    const onBytes = (bytes?: Uint8Array) => {
      seenBytes.push(bytes);
    };
    const onError = (error: unknown) => {
      seenErrors.push(error);
    };

    store.followSavedBytes(
      characterNoteRef("character-note-1"),
      onBytes,
      onError
    );
    expect(followerCalls.noteContent).toEqual([
      [undefined, true, "character-note-1", onBytes, onError],
    ]);

    store.followSavedBytes(
      campaignNoteRef("campaign-note-1"),
      onBytes,
      onError,
      { campaignId: "campaign-1", isGM: true }
    );
    expect(followerCalls.noteContent.at(-1)).toEqual([
      "campaign-1",
      false,
      "campaign-note-1",
      onBytes,
      onError,
      true,
    ]);

    store.followSavedBytes(worldNoteRef("world-note-1"), onBytes, onError, {
      isGM: true,
    });
    expect(followerCalls.worldNoteContent).toEqual([
      ["world-note-1", onBytes, onError, true],
    ]);

    const stop = store.followSavedBytes(
      worldDescriptionRef("world-1"),
      onBytes,
      onError,
      { isGM: true }
    );
    expect(typeof stop).toBe("function");
    const worldCall = followerCalls.world.at(-1);
    expect(worldCall?.[0]).toBe("world-1");
    expect(worldCall?.[2]).toBe(onError);
    expect(worldCall?.[3]).toBe(true);
    const onWorld = worldCall?.[1] as (
      world?: { worldDescription?: Uint8Array }
    ) => void;
    onWorld({ worldDescription: new Uint8Array([7, 8]) });
    onWorld(undefined);
    expect(seenBytes).toEqual([new Uint8Array([7, 8]), undefined]);
    expect(seenErrors).toEqual([]);
  });
});
