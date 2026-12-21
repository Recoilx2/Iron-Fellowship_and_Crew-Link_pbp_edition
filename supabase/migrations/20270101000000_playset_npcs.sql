-- A playset's NPCs (ticket #364, spec #250): NPCs mirroring the world
-- NPCs (voice included) and their GM details table, so copying a
-- playset into a world (a later ticket) is a straight copy. Each NPC
-- has a GM details row and public and GM-only notes whose Yjs bytes
-- live in playset_note_contents, exactly as world NPCs do.
--
-- Access (decision #358): everything here is creator-only. Signed-in
-- users read the playset row itself, but no other user reads its NPCs,
-- GM details, notes or note contents, and only the creator inserts,
-- updates or deletes them. Signed out, nothing is readable or
-- writable: no grant or policy names anon.
--
-- Deleting an NPC removes its GM details, notes and note contents by
-- cascade (its stored images go through the playset-images bucket,
-- handled by the API). An NPC's last location may only name a location
-- of the same playset, guarded below.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets, playset_locations
-- and playset_notes tables; the guards below keep it safe to re-run
-- by hand.

BEGIN;

-- NPCs, mirroring world_npcs column for column (voice included, from
-- #360), with playset_id in place of world_id. last_location_id stays
-- text, as on the world side, naming a playset location's id.
CREATE TABLE IF NOT EXISTS public.playset_npcs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  image_filenames text[] NOT NULL DEFAULT '{}',
  icon jsonb NULL,
  shared_with_players boolean NOT NULL DEFAULT true,
  pronouns text NULL,
  species text NULL,
  last_location_id text NULL,
  character_connections jsonb NOT NULL DEFAULT '{}'::jsonb,
  character_bonds jsonb NOT NULL DEFAULT '{}'::jsonb,
  character_bond_progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  rank text NULL,
  callsign text NULL,
  voice text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS playset_npcs_by_playset
  ON public.playset_npcs (playset_id);

ALTER TABLE public.playset_npcs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_npcs_select_creator" ON public.playset_npcs;
CREATE POLICY "playset_npcs_select_creator" ON public.playset_npcs
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_npcs_insert_creator" ON public.playset_npcs;
CREATE POLICY "playset_npcs_insert_creator" ON public.playset_npcs
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_npcs_update_creator" ON public.playset_npcs;
CREATE POLICY "playset_npcs_update_creator" ON public.playset_npcs
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_npcs_delete_creator" ON public.playset_npcs;
CREATE POLICY "playset_npcs_delete_creator" ON public.playset_npcs
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_npcs TO authenticated;

DROP TRIGGER IF EXISTS playset_npcs_updated_at ON public.playset_npcs;
CREATE TRIGGER playset_npcs_updated_at
  BEFORE UPDATE ON public.playset_npcs
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- An NPC's last location may only name a location of the same playset:
-- the column is text (mirroring the world side, whose locations are
-- named by id), so this guard checks the named location's playset on
-- the way in.
CREATE OR REPLACE FUNCTION private.reject_playset_npc_last_location_other_playset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.last_location_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.playset_locations l
    WHERE l.id::text = NEW.last_location_id
      AND l.playset_id = NEW.playset_id
  ) THEN
    RAISE EXCEPTION 'a playset NPC last location must belong to the same playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_npcs_last_location_same_playset ON public.playset_npcs;
CREATE TRIGGER playset_npcs_last_location_same_playset
  BEFORE INSERT OR UPDATE OF last_location_id, playset_id ON public.playset_npcs
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_npc_last_location_other_playset();

-- An NPC never moves playsets by a direct update: its notes carry
-- their own playset_id (checked when the note itself changes), so a
-- moved NPC would leave them pointing at the old playset.
CREATE OR REPLACE FUNCTION private.reject_playset_npc_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset NPC cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_npcs_playset_immutable ON public.playset_npcs;
CREATE TRIGGER playset_npcs_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_npcs
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_npc_playset_change();

-- Structured GM-only fields for NPCs, one row per NPC, mirroring
-- world_npc_gm_details. The GM notes bytes live in the gm_only
-- playset_notes row, not here.
CREATE TABLE IF NOT EXISTS public.playset_npc_gm_details (
  npc_id uuid PRIMARY KEY REFERENCES public.playset_npcs (id) ON DELETE CASCADE,
  goal text NULL,
  role text NULL,
  descriptor text NULL,
  disposition text NULL,
  activity text NULL,
  first_look text NULL,
  revealed_aspect text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.playset_npc_gm_details ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_npc_gm_details_select_creator" ON public.playset_npc_gm_details;
CREATE POLICY "playset_npc_gm_details_select_creator" ON public.playset_npc_gm_details
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_npcs n
      WHERE n.id = npc_id AND private.is_playset_creator(n.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_npc_gm_details_insert_creator" ON public.playset_npc_gm_details;
CREATE POLICY "playset_npc_gm_details_insert_creator" ON public.playset_npc_gm_details
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_npcs n
      WHERE n.id = npc_id AND private.is_playset_creator(n.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_npc_gm_details_update_creator" ON public.playset_npc_gm_details;
CREATE POLICY "playset_npc_gm_details_update_creator" ON public.playset_npc_gm_details
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.playset_npcs n
      WHERE n.id = npc_id AND private.is_playset_creator(n.playset_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_npcs n
      WHERE n.id = npc_id AND private.is_playset_creator(n.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_npc_gm_details_delete_creator" ON public.playset_npc_gm_details;
CREATE POLICY "playset_npc_gm_details_delete_creator" ON public.playset_npc_gm_details
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_npcs n
      WHERE n.id = npc_id AND private.is_playset_creator(n.playset_id)
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_npc_gm_details TO authenticated;

DROP TRIGGER IF EXISTS playset_npc_gm_details_updated_at ON public.playset_npc_gm_details;
CREATE TRIGGER playset_npc_gm_details_updated_at
  BEFORE UPDATE ON public.playset_npc_gm_details
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- Playset notes gain their NPC link (#364): exactly one parent --
-- location or NPC -- per note, as the world notes do, with one public
-- and one GM-only note per NPC. The lore ticket adds its link later.
ALTER TABLE public.playset_notes
  ADD COLUMN IF NOT EXISTS npc_id uuid NULL REFERENCES public.playset_npcs (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS playset_notes_by_npc
  ON public.playset_notes (npc_id);

-- The locations migration's check names exactly one location parent;
-- widen it to exactly one parent of any kind. PostgreSQL auto-names
-- that single-column check playset_notes_location_id_check.
ALTER TABLE public.playset_notes
  DROP CONSTRAINT IF EXISTS playset_notes_location_id_check;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'playset_notes_one_parent'
      AND conrelid = 'public.playset_notes'::regclass
  ) THEN
    ALTER TABLE public.playset_notes
      ADD CONSTRAINT playset_notes_one_parent
      CHECK (num_nonnulls(location_id, npc_id) = 1);
  END IF;
END;
$$;

DROP INDEX IF EXISTS playset_notes_unique_npc;
CREATE UNIQUE INDEX playset_notes_unique_npc ON public.playset_notes
  (npc_id, gm_only) NULLS NOT DISTINCT
  WHERE npc_id IS NOT NULL;

-- A note's NPC must belong to the note's own playset, extending the
-- locations migration's guard: the note access helpers above already
-- gate on the playset's creator, so they stand unchanged.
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
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_notes_npc_same_playset ON public.playset_notes;
CREATE TRIGGER playset_notes_npc_same_playset
  BEFORE INSERT OR UPDATE OF npc_id, playset_id ON public.playset_notes
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_note_other_playset();

COMMIT;
