import { createHash } from "node:crypto";

import { getSupabaseClient } from "config/supabase.config";
import {
  adminClient,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

/**
 * Shared helpers for the playset live tests (#363 locations, #364
 * NPCs): the playset API calls read through the data-layer singleton,
 * so the calls sign that client in as the acting person, as the app's
 * signed-in client would.
 */
export async function signSingletonInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

export async function signSingletonOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

/** Inserts one playset as the person; `track`, when given, collects its id for cleanup. */
export async function insertPlaysetAs(
  person: LivePerson,
  name: string,
  track?: string[]
): Promise<string> {
  const { data, error } = await person.client
    .from("playsets")
    .insert({ name, creator: person.userId })
    .select("id")
    .single();
  if (error) throw error;
  if (!data) throw new Error(`could not insert playset ${name}`);
  track?.push(data.id);
  return data.id;
}

// Note contents arrive through the builder or import (later tickets),
// which write the saved copy directly at insert time; this stands in
// for that write as the creator.
export async function setNoteContentAs(
  person: LivePerson,
  noteId: string,
  content: string
): Promise<void> {
  const { error } = await person.client
    .from("playset_note_contents")
    .upsert({ note_id: noteId, content }, { onConflict: "note_id" });
  if (error) throw error;
}

/**
 * Makes an adventure readable by every signed-in user, so a GM who
 * did not create it can open it or start from it (#883, #828). New
 * adventures are private to their creator, so the helper turns the
 * adventure's shared switch on with the admin client; a test that
 * starts from another person's adventure calls it in its setup.
 */
export async function shareAdventure(
  config: LiveStackConfig,
  playsetId: string
): Promise<void> {
  const { data, error } = await adminClient(config)
    .from("playsets")
    .update({ shared: true })
    .eq("id", playsetId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`could not share playset ${playsetId}`);
}

/** The SHA-256 hex digest of a label, for naming test picture files. */
export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * The copy-id derivation (#649), recomputed independently of
 * Postgres: the first 128 bits of the SHA-256 of
 * `${world}:${kind}:${oldId}`.
 */
export function sha256CopyId(
  worldId: string,
  kind: string,
  oldId: string
): string {
  const hex = createHash("sha256")
    .update(`${worldId}:${kind}:${oldId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Reads rows as the service key; a failed read throws rather than looking empty. */
export async function readAsAdmin(
  config: LiveStackConfig,
  table: string,
  column: string,
  value: string
) {
  const { data, error } = await adminClient(config)
    .from(table)
    .select("*")
    .eq(column, value);
  if (error) throw error;
  return data ?? [];
}

/**
 * Deletes the given adventures and every picture file under their
 * folders, for a live test's cleanup: the files first, so removing an
 * adventure never leaves one behind in the bucket.
 */
export async function deleteAdventuresAndFiles(
  config: LiveStackConfig,
  playsetIds: readonly string[]
): Promise<void> {
  for (const playsetId of playsetIds) {
    const { data } = await adminClient(config).storage
      .from("picture-library")
      .list(`playsets/${playsetId}`, { limit: 100 });
    const paths = (data ?? [])
      .filter((entry) => entry.id)
      .map((entry) => `playsets/${playsetId}/${entry.name}`);
    if (paths.length > 0) {
      await adminClient(config)
        .storage.from("picture-library")
        .remove(paths)
        .catch(() => {});
    }
  }
  if (playsetIds.length > 0) {
    await adminClient(config)
      .from("playsets")
      .delete()
      .in("id", [...playsetIds]);
  }
}

/**
 * The note content a live test stages for a note it writes as text:
 * the stored JSON form, base64 of the bytes.
 */
export function noteContent(markdown: string): string {
  return Buffer.from(markdown, "utf8").toString("base64");
}

/**
 * The bytes of a picture file a live test uploads: the picture-library
 * bucket checks the declared type by its signature, never the picture
 * itself, so a handful of magic bytes stands in for one.
 */
export function pictureFileBytes(mimeType: string): Uint8Array {
  return mimeType === "image/jpeg"
    ? new Uint8Array([255, 216, 255, 224, 0, 16])
    : new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
}

/**
 * Uploads one picture's file, and its preview when it has one, into
 * the picture-library bucket as the given person: the apply's pictures
 * step reads the stored file before it writes the record (#835), so a
 * live test that stages picture records uploads their files first.
 */
export async function uploadPictureFilesAs(
  person: LivePerson,
  storageName: string,
  previewName: string | null,
  mimeType: string
): Promise<void> {
  const file = await person.client.storage
    .from("picture-library")
    .upload(
      storageName,
      new File([pictureFileBytes(mimeType)], "picture", { type: mimeType }),
      { contentType: mimeType, upsert: false }
    );
  if (file.error) throw file.error;
  if (previewName === null) return;
  const preview = await person.client.storage
    .from("picture-library")
    .upload(previewName, new File([pictureFileBytes("image/jpeg")], "picture", {
      type: "image/jpeg",
    }), { contentType: "image/jpeg", upsert: false });
  if (preview.error) throw preview.error;
}
