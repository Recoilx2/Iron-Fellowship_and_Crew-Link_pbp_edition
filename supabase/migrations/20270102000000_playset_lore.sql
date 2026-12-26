-- A playset's lore (ticket #365, spec #250): lore mirroring world
-- lore (name, image filenames, icon, sharing flag, tags), so copying
-- a playset into a world (a later ticket) is a straight copy. Each
-- entry has public and GM-only notes whose Yjs bytes live in
-- playset_note_contents, exactly as world lore does.
--
-- Access (decision #358): everything here is creator-only. Signed-in
-- users read the playset row itself, but no other user reads its lore
-- entries, notes or note contents, and only the creator inserts,
-- updates or deletes them. Signed out, nothing is readable or
-- writable: no grant or policy names anon.
--
-- Deleting a lore entry removes its notes and note contents by
-- cascade (its stored images go through the playset-images bucket,
-- handled by the API).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets, playset_locations,
-- playset_npcs and playset_notes tables; the guards below keep it
-- safe to re-run by hand.

BEGIN;

-- Lore entries, mirroring world_lore column for column, with
-- playset_id in place of world_id.
CREATE TABLE IF NOT EXISTS public.playset_lore (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  image_filenames text[] NOT NULL DEFAULT '{}',
  icon jsonb NULL,
  shared_with_players boolean NOT NULL DEFAULT true,
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS playset_lore_by_playset
  ON public.playset_lore (playset_id);

ALTER TABLE public.playset_lore ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_lore_select_creator" ON public.playset_lore;
CREATE POLICY "playset_lore_select_creator" ON public.playset_lore
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_lore_insert_creator" ON public.playset_lore;
CREATE POLICY "playset_lore_insert_creator" ON public.playset_lore
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_lore_update_creator" ON public.playset_lore;
CREATE POLICY "playset_lore_update_creator" ON public.playset_lore
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_lore_delete_creator" ON public.playset_lore;
CREATE POLICY "playset_lore_delete_creator" ON public.playset_lore
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_lore TO authenticated;

DROP TRIGGER IF EXISTS playset_lore_updated_at ON public.playset_lore;
CREATE TRIGGER playset_lore_updated_at
  BEFORE UPDATE ON public.playset_lore
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A lore entry never moves playsets by a direct update: its notes
-- carry their own playset_id (checked when the note itself changes),
-- so a moved entry would leave them pointing at the old playset.
CREATE OR REPLACE FUNCTION private.reject_playset_lore_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset lore entry cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_lore_playset_immutable ON public.playset_lore;
CREATE TRIGGER playset_lore_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_lore
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_lore_playset_change();

-- Playset notes gain their lore link (#365): exactly one parent --
-- location, NPC or lore -- per note, as the world notes do, with one
-- public and one GM-only note per lore entry.
ALTER TABLE public.playset_notes
  ADD COLUMN IF NOT EXISTS lore_id uuid NULL REFERENCES public.playset_lore (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS playset_notes_by_lore
  ON public.playset_notes (lore_id);

-- The NPCs migration's check names exactly one location-or-NPC
-- parent; widen it to exactly one parent of any kind.
ALTER TABLE public.playset_notes
  DROP CONSTRAINT IF EXISTS playset_notes_one_parent;
ALTER TABLE public.playset_notes
  ADD CONSTRAINT playset_notes_one_parent
  CHECK (num_nonnulls(location_id, npc_id, lore_id) = 1);

DROP INDEX IF EXISTS playset_notes_unique_lore;
CREATE UNIQUE INDEX playset_notes_unique_lore ON public.playset_notes
  (lore_id, gm_only) NULLS NOT DISTINCT
  WHERE lore_id IS NOT NULL;

-- A note's lore entry must belong to the note's own playset,
-- extending the locations migration's guard: the note access helpers
-- from that migration already gate on the playset's creator, so they
-- stand unchanged.
CREATE OR REPLACE FUNCTION private.reject_playset_note_other_playset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.location_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.playset_locations l
    WHERE l.id = NEW.location_id
      AND l.playset_id = NEW.playset_id
  ) THEN
    RAISE EXCEPTION 'a playset note location must belong to the same playset' USING ERRCODE = '23514';
  END IF;
  IF NEW.npc_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.playset_npcs n
    WHERE n.id = NEW.npc_id
      AND n.playset_id = NEW.playset_id
  ) THEN
    RAISE EXCEPTION 'a playset note NPC must belong to the same playset' USING ERRCODE = '23514';
  END IF;
  IF NEW.lore_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.playset_lore entry
    WHERE entry.id = NEW.lore_id
      AND entry.playset_id = NEW.playset_id
  ) THEN
    RAISE EXCEPTION 'a playset note lore entry must belong to the same playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_notes_lore_same_playset ON public.playset_notes;
CREATE TRIGGER playset_notes_lore_same_playset
  BEFORE INSERT OR UPDATE OF lore_id, playset_id ON public.playset_notes
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_note_other_playset();

COMMIT;
