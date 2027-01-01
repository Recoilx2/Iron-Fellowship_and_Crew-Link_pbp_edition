import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";
import type { PreparedDocument } from "../../../supabase/functions/shared/preparedDocument.ts";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader.ts";
import { applyStagedDocument } from "./applyAdventureDocument";
import { discardStaging, stageDocument } from "./stageAdventureDocument";

const config = liveStackConfig();

// Seam under test: the apply's places and NPCs steps through the real
// client (#836, spec #708) — the fixture's knowing places and NPCs land
// with their GM details, both notes, app values, pictures, parent,
// hex-map background and cells, and last-seen place, hidden unless the
// document says otherwise, all pointing at the new ids. A cell, parent
// or picture reference that resolves to nothing fails the whole apply
// naming its kind, key and field, and writes nothing. They skip without
// a stack, like every other live test.
describe.skipIf(!config)("applying an adventure's places and NPCs", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    for (const playsetId of playsetIds) {
      const { data } = await adminClient(cfg).storage
        .from("picture-library")
        .list(`playsets/${playsetId}`, { limit: 100 });
      const paths = (data ?? [])
        .filter((entry) => entry.id)
        .map((entry) => `playsets/${playsetId}/${entry.name}`);
      if (paths.length > 0) {
        await adminClient(cfg).storage
          .from("picture-library")
          .remove(paths)
          .catch(() => {});
      }
    }
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpPeople(label: string) {
    const creator = await createPerson(cfg, "creator");
    people.push(creator);
    const playsetId = await insertPlaysetAs(creator, label, playsetIds);
    return { creator, playsetId };
  }

  const FIXTURE = new URL(
    "../../../supabase/tests/fixtures/the-drowned-bell/",
    import.meta.url
  );
  const noteContent = (markdown: string) =>
    Buffer.from(markdown, "utf8").toString("base64");

  /** The fixture's two knowing places and two NPCs, as a prepared document. */
  function fixturePrepared(): PreparedDocument {
    const manifestText = readFileSync(
      new URL("adventure.json", FIXTURE),
      "utf8"
    );
    const result = readPackageManifest({
      manifestPath: "adventure.json",
      manifestText,
      filePaths: [
        "adventure.json",
        "books/main.md",
        "pictures/saltmere-harbour.jpg",
        "pictures/brother-anselm.png",
        "pictures/letter-from-the-abbot.jpg",
      ],
    });
    if ("problems" in result) throw new Error(result.problems.join("; "));
    const document = result.document;
    return {
      formatVersion: 1,
      generator: document.generator,
      adventure: document.adventure,
      books: [],
      // The two pictures the places and the NPC name: the harbour's
      // map and Brother Anselm's portrait. Each gets its own stored
      // file and digest, so the pictures step writes one record each.
      pictures: document.pictures.slice(0, 2).map((picture, index) => ({
        key: picture.key,
        caption: picture.caption,
        tags: picture.tags,
        kind: picture.kind,
        hidden: picture.hidden,
        storageName: `playsets/__ADVENTURE__/${String(index + 1).repeat(64)}.jpg`,
        previewName: null,
        digest: String(index + 1).repeat(64),
        originalFileName: picture.file,
        packagePath: picture.file,
        mimeType: "image/jpeg",
        sizeBytes: 1234,
        width: null,
        height: null,
      })),
      places: document.places.map((place) => {
        const { description, gmNotes, ...rest } = place;
        return {
          ...rest,
          // The fixture's hex map leaves the size, fit, stroke and
          // shown flag out; the test carries them to prove they land.
          ...(rest.hexMap
            ? {
                hexMap: {
                  ...rest.hexMap,
                  hexSize: 30,
                  backgroundFit: "cover" as const,
                  strokeColor: "dark" as const,
                  shown: true,
                },
              }
            : {}),
          publicNoteContent: noteContent(description),
          gmNoteContent: noteContent(gmNotes),
        };
      }),
      npcs: document.npcs.map((npc) => {
        const { description, gmNotes, ...rest } = npc;
        return {
          ...rest,
          publicNoteContent: noteContent(description),
          gmNoteContent: noteContent(gmNotes),
        };
      }),
      lore: [],
      tables: [],
      handouts: [],
      threats: [],
      chapters: [],
    };
  }

  /** The prepared document with its picture files named for its adventure. */
  function preparedFor(playsetId: string): PreparedDocument {
    const prepared = fixturePrepared();
    return {
      ...prepared,
      pictures: prepared.pictures.map((picture) => ({
        ...picture,
        storageName: picture.storageName.replace("__ADVENTURE__", playsetId),
      })),
    };
  }

  /** Uploads every picture file the document names, as its creator. */
  async function uploadPictures(
    person: LivePerson,
    prepared: PreparedDocument
  ): Promise<void> {
    for (const picture of prepared.pictures) {
      const { error } = await person.client.storage
        .from("picture-library")
        .upload(
          picture.storageName,
          new File([new Uint8Array([255, 216, 255, 224, 0, 16])], "picture.jpg", {
            type: "image/jpeg",
          }),
          { contentType: "image/jpeg", upsert: false }
        );
      if (error) throw error;
    }
  }

  it("applies the fixture's places and NPCs with every field, pointing at the new ids", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpPeople("Places and NPCs Adventure");
    const prepared = preparedFor(playsetId);
    await uploadPictures(creator, prepared);
    await signSingletonInAs(creator);
    const stagingId = await stageDocument(playsetId, prepared);

    const result = await applyStagedDocument({ playsetId, stagingId });

    expect(result.counts).toEqual({
      pictures: 2,
      places: 2,
      npcs: 2,
      lore: 0,
      tables: 0,
    });
    const places = result.ids.places ?? {};
    const npcs = result.ids.npcs ?? {};
    const pictures = result.ids.pictures ?? {};
    expect(Object.keys(places).sort()).toEqual(["abbey", "saltmere"]);
    expect(Object.keys(npcs).sort()).toEqual(["anselm", "mayor-oka"]);
    expect(Object.keys(pictures).sort()).toEqual(["anselm", "harbour-map"]);

    const placeRows = await readAsAdmin(
      cfg,
      "playset_locations",
      "playset_id",
      playsetId
    );
    expect(placeRows).toHaveLength(2);
    const harbour = placeRows.find(
      (row: { id: string }) => row.id === places["saltmere"]
    );
    const abbey = placeRows.find(
      (row: { id: string }) => row.id === places["abbey"]
    );

    // The harbour: the document says it is not hidden, and its hex
    // map's cells hold the abbey's new id with the cell's own type and
    // colour; its background is the harbour map picture.
    expect(harbour?.name).toBe("Saltmere Harbour");
    expect(harbour?.shared_with_players).toBe(true);
    expect(harbour?.parent_location_id).toBeNull();
    expect(harbour?.map_rows).toBe(8);
    expect(harbour?.map_cols).toBe(10);
    expect(harbour?.map_hex_size).toBe(30);
    expect(harbour?.map_background_image_fit).toBe("cover");
    expect(harbour?.map_stroke_color).toBe("dark");
    expect(harbour?.show_map).toBe(true);
    expect(harbour?.map_background_picture_id).toBe(pictures["harbour-map"]);
    expect(harbour?.map_background_image_filename).toBe(
      prepared.pictures.find((picture) => picture.key === "harbour-map")
        ?.storageName
    );
    expect(harbour?.picture_ids).toEqual([]);
    expect(harbour?.map).toEqual({
      "3": {
        "4": {
          type: "location",
          background: { color: "water" },
          locationIds: [places["abbey"]],
        },
      },
    });

    const harbourGM = await readAsAdmin(
      cfg,
      "playset_location_gm_details",
      "location_id",
      places["saltmere"] ?? ""
    );
    expect(harbourGM).toHaveLength(1);
    expect(harbourGM[0]?.trouble).toBe("The tide no longer goes out.");
    expect(harbourGM[0]?.descriptor).toBeNull();
    expect(harbourGM[0]?.location_features).toBeNull();

    const harbourNotes = await readAsAdmin(
      cfg,
      "playset_notes",
      "location_id",
      places["saltmere"] ?? ""
    );
    expect(harbourNotes).toHaveLength(2);
    const preparedHarbour = prepared.places.find(
      (place) => place.key === "saltmere"
    );
    for (const note of harbourNotes) {
      const contents = await readAsAdmin(
        cfg,
        "playset_note_contents",
        "note_id",
        note.id
      );
      expect(contents).toHaveLength(1);
      expect(contents[0]?.content).toBe(
        note.gm_only
          ? preparedHarbour?.gmNoteContent
          : preparedHarbour?.publicNoteContent
      );
    }

    // The abbey: hidden by the document's default, inside the harbour.
    expect(abbey?.name).toBe("Saltmere Abbey");
    expect(abbey?.shared_with_players).toBe(false);
    expect(abbey?.parent_location_id).toBe(places["saltmere"]);
    expect(abbey?.map).toBeNull();

    const npcRows = await readAsAdmin(
      cfg,
      "playset_npcs",
      "playset_id",
      playsetId
    );
    expect(npcRows).toHaveLength(2);
    const anselm = npcRows.find(
      (row: { id: string }) => row.id === npcs["anselm"]
    );
    const mayor = npcRows.find(
      (row: { id: string }) => row.id === npcs["mayor-oka"]
    );

    // Brother Anselm: last seen at the abbey, portrait attached, both
    // notes, rank and voice, and his GM details.
    expect(anselm?.name).toBe("Brother Anselm");
    expect(anselm?.shared_with_players).toBe(false);
    expect(anselm?.rank).toBe("dangerous");
    expect(anselm?.voice).toBe("Whispers, never finishes a sentence");
    expect(anselm?.last_location_id).toBe(places["abbey"]);
    expect(anselm?.picture_ids).toEqual([pictures["anselm"]]);
    expect(anselm?.image_filenames).toEqual([
      prepared.pictures.find((picture) => picture.key === "anselm")?.storageName,
    ]);
    const anselmGM = await readAsAdmin(
      cfg,
      "playset_npc_gm_details",
      "npc_id",
      npcs["anselm"] ?? ""
    );
    expect(anselmGM).toHaveLength(1);
    expect(anselmGM[0]?.goal).toBe("To keep the bell silent, whatever it costs");
    expect(anselmGM[0]?.role).toBe("Bell-keeper");
    const anselmNotes = await readAsAdmin(
      cfg,
      "playset_notes",
      "npc_id",
      npcs["anselm"] ?? ""
    );
    expect(anselmNotes).toHaveLength(2);
    const preparedAnselm = prepared.npcs.find((npc) => npc.key === "anselm");
    for (const note of anselmNotes) {
      const contents = await readAsAdmin(
        cfg,
        "playset_note_contents",
        "note_id",
        note.id
      );
      expect(contents[0]?.content).toBe(
        note.gm_only
          ? preparedAnselm?.gmNoteContent
          : preparedAnselm?.publicNoteContent
      );
    }

    // The bare NPC is hidden too, with no place and no pictures.
    expect(mayor?.shared_with_players).toBe(false);
    expect(mayor?.last_location_id).toBeNull();
    expect(mayor?.picture_ids).toEqual([]);

    // The apply deleted its staging as it committed.
    expect(
      await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId)
    ).toEqual([]);
  });

  it("a bad cell, parent or picture reference fails with its kind, key and field and writes nothing", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpPeople("Bad Reference Adventure");
    const prepared = preparedFor(playsetId);
    await uploadPictures(creator, prepared);
    await signSingletonInAs(creator);

    async function applyAndCatch(
      document: PreparedDocument
    ): Promise<{ code?: string; message: string }> {
      const stagingId = await stageDocument(playsetId, document);
      const failure = await applyStagedDocument({ playsetId, stagingId }).then(
        () => null,
        (error: unknown) => error as { code?: string; message: string }
      );
      if (!failure) throw new Error("the apply should have been refused");
      await discardStaging(stagingId).catch(() => {});
      return failure;
    }

    const withBadCell = preparedFor(playsetId);
    withBadCell.places = withBadCell.places.map((place) =>
      place.key === "saltmere" && place.hexMap
        ? {
            ...place,
            hexMap: {
              ...place.hexMap,
              cells: place.hexMap.cells.map((cell) => ({
                ...cell,
                places: ["nowhere"],
              })),
            },
          }
        : place
    );
    const badCell = await applyAndCatch(withBadCell);
    expect(badCell.code).toBe("23514");
    expect(badCell.message).toMatch(
      /places "saltmere": hexMap\.cells names the place "nowhere"/
    );

    const withBadParent = preparedFor(playsetId);
    withBadParent.places = withBadParent.places.map((place) =>
      place.key === "abbey" ? { ...place, parent: "nowhere" } : place
    );
    const badParent = await applyAndCatch(withBadParent);
    expect(badParent.code).toBe("23514");
    expect(badParent.message).toMatch(
      /places "abbey": parent names the place "nowhere"/
    );

    const withBadPicture = preparedFor(playsetId);
    withBadPicture.npcs = withBadPicture.npcs.map((npc) =>
      npc.key === "anselm" ? { ...npc, pictures: ["nowhere"] } : npc
    );
    const badPicture = await applyAndCatch(withBadPicture);
    expect(badPicture.code).toBe("23514");
    expect(badPicture.message).toMatch(
      /npcs "anselm": pictures reference "nowhere" does not resolve/
    );

    // Nothing was written by any refused document.
    expect(
      await readAsAdmin(cfg, "playset_locations", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_npcs", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_pictures", "playset_id", playsetId)
    ).toEqual([]);
  });
});
