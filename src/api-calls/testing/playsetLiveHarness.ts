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
 * did not create it can start from it (#883). Today every adventure
 * already is, so this only confirms the row exists with the admin
 * client; the ticket that makes new adventures private to their
 * creator changes this helper to set the adventure's shared switch
 * instead, and no test changes.
 */
export async function shareAdventure(
  config: LiveStackConfig,
  playsetId: string
): Promise<void> {
  const { data, error } = await adminClient(config)
    .from("playsets")
    .select("id")
    .eq("id", playsetId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`could not confirm playset ${playsetId} exists`);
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
