-- A playset's locations (ticket #363, spec #250): locations with hex
-- maps and GM details, mirroring the world tables so copying a playset
-- into a world (a later ticket) is a straight copy. Each location has a
-- GM details row and public and GM-only notes whose Yjs bytes live in
-- playset_note_contents, exactly as world locations do.
--
-- Access (decision #358): everything here is creator-only. Signed-in
-- users read the playset row itself, but no other user -- not even a GM
-- elsewhere -- reads its locations, GM details, notes or note contents,
-- and only the creator inserts, updates or deletes them. Signed out,
-- nothing is readable or writable: no grant or policy names anon.
--
-- Deleting a location removes its GM details, notes and note contents
-- by cascade. A location's parent may only be another location of the
-- same playset, guarded below. The NPC and lore tickets add their note
-- links to playset_notes; this file wires locations only.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets table; the guards
-- below keep it safe to re-run by hand.

BEGIN;

-- Creator check used by every policy below. Security definer so the
-- check runs even for people with no direct grant on the playsets
-- table; the private schema is never exposed through the data API. The
-- empty search path and the (select auth.uid()) subquery follow the
-- database performance guide.
CREATE OR REPLACE FUNCTION private.is_playset_creator(pid text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.playsets p
    WHERE p.id = pid
      AND p.creator = (select auth.uid())
  );
$$;

-- Locations, mirroring world_locations column for column (hex map and
-- its settings included), with playset_id in place of world_id.
CREATE TABLE IF NOT EXISTS public.playset_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  parent_location_id uuid NULL REFERENCES public.playset_locations (id) ON DELETE SET NULL,
  image_filenames text[] NOT NULL DEFAULT '{}',
  icon jsonb NULL,
  shared_with_players boolean NOT NULL DEFAULT true,
  character_bonds jsonb NOT NULL DEFAULT '{}'::jsonb,
  type text NULL,
  fields jsonb NULL,
  map jsonb NULL,
  map_rows integer NULL,
  map_cols integer NULL,
  map_hex_size integer NULL,
  map_background_image_filename text NULL,
  map_background_image_fit text NULL,
  map_stroke_color text NULL,
  show_map boolean NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS playset_locations_by_playset
  ON public.playset_locations (playset_id);

ALTER TABLE public.playset_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_locations_select_creator" ON public.playset_locations;
CREATE POLICY "playset_locations_select_creator" ON public.playset_locations
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_locations_insert_creator" ON public.playset_locations;
CREATE POLICY "playset_locations_insert_creator" ON public.playset_locations
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_locations_update_creator" ON public.playset_locations;
CREATE POLICY "playset_locations_update_creator" ON public.playset_locations
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_locations_delete_creator" ON public.playset_locations;
CREATE POLICY "playset_locations_delete_creator" ON public.playset_locations
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_locations TO authenticated;

DROP TRIGGER IF EXISTS playset_locations_updated_at ON public.playset_locations;
CREATE TRIGGER playset_locations_updated_at
  BEFORE UPDATE ON public.playset_locations
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A location's parent may only be another location of the same
-- playset: the plain foreign key would happily point a location at a
-- parent in a different playset, so this guard checks the parent's
-- playset on the way in.
CREATE OR REPLACE FUNCTION private.reject_playset_location_parent_other_playset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.parent_location_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.parent_location_id = NEW.id THEN
    RAISE EXCEPTION 'a playset location cannot be its own parent' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.playset_locations parent
    WHERE parent.id = NEW.parent_location_id
      AND parent.playset_id = NEW.playset_id
  ) THEN
    RAISE EXCEPTION 'a playset location parent must belong to the same playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_locations_parent_same_playset ON public.playset_locations;
CREATE TRIGGER playset_locations_parent_same_playset
  BEFORE INSERT OR UPDATE OF parent_location_id, playset_id ON public.playset_locations
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_location_parent_other_playset();

-- Structured GM-only fields for locations, one row per location,
-- mirroring world_location_gm_details.
CREATE TABLE IF NOT EXISTS public.playset_location_gm_details (
  location_id uuid PRIMARY KEY REFERENCES public.playset_locations (id) ON DELETE CASCADE,
  fields jsonb NULL,
  descriptor text NULL,
  trouble text NULL,
  location_features text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.playset_location_gm_details ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_location_gm_details_select_creator" ON public.playset_location_gm_details;
CREATE POLICY "playset_location_gm_details_select_creator" ON public.playset_location_gm_details
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_locations l
      WHERE l.id = location_id AND private.is_playset_creator(l.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_location_gm_details_insert_creator" ON public.playset_location_gm_details;
CREATE POLICY "playset_location_gm_details_insert_creator" ON public.playset_location_gm_details
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_locations l
      WHERE l.id = location_id AND private.is_playset_creator(l.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_location_gm_details_update_creator" ON public.playset_location_gm_details;
CREATE POLICY "playset_location_gm_details_update_creator" ON public.playset_location_gm_details
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.playset_locations l
      WHERE l.id = location_id AND private.is_playset_creator(l.playset_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_locations l
      WHERE l.id = location_id AND private.is_playset_creator(l.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_location_gm_details_delete_creator" ON public.playset_location_gm_details;
CREATE POLICY "playset_location_gm_details_delete_creator" ON public.playset_location_gm_details
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_locations l
      WHERE l.id = location_id AND private.is_playset_creator(l.playset_id)
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_location_gm_details TO authenticated;

DROP TRIGGER IF EXISTS playset_location_gm_details_updated_at ON public.playset_location_gm_details;
CREATE TRIGGER playset_location_gm_details_updated_at
  BEFORE UPDATE ON public.playset_location_gm_details
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- Playset notes: one public and one GM-only note per location,
-- mirroring world_notes. The NPC and lore tickets add their parent
-- links to this table.
CREATE TABLE IF NOT EXISTS public.playset_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  location_id uuid NULL REFERENCES public.playset_locations (id) ON DELETE CASCADE,
  gm_only boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(location_id) = 1)
);

CREATE INDEX IF NOT EXISTS playset_notes_by_playset
  ON public.playset_notes (playset_id);
CREATE INDEX IF NOT EXISTS playset_notes_by_location
  ON public.playset_notes (location_id);

-- One public and one GM note per location: the unique index uses NULLS
-- NOT DISTINCT because plain UNIQUE treats NULL parent links as
-- distinct (the same reason as world_notes).
DROP INDEX IF EXISTS playset_notes_unique_location;
CREATE UNIQUE INDEX playset_notes_unique_location ON public.playset_notes
  (location_id, gm_only) NULLS NOT DISTINCT
  WHERE location_id IS NOT NULL;

-- A note's location must belong to the note's own playset.
CREATE OR REPLACE FUNCTION private.reject_playset_note_other_playset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.location_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.playset_locations l
    WHERE l.id = NEW.location_id
      AND l.playset_id = NEW.playset_id
  ) THEN
    RAISE EXCEPTION 'a playset note location must belong to the same playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_notes_location_same_playset ON public.playset_notes;
CREATE TRIGGER playset_notes_location_same_playset
  BEFORE INSERT OR UPDATE OF location_id, playset_id ON public.playset_notes
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_note_other_playset();

-- Note access used by the table policies below: only the playset's
-- creator sees or writes a note, public side and GM-only side alike.
CREATE OR REPLACE FUNCTION private.is_playset_note_visible(nid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.playset_notes n
    WHERE n.id = nid
      AND private.is_playset_creator(n.playset_id)
  );
$$;

CREATE OR REPLACE FUNCTION private.is_playset_note_writable(nid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.playset_notes n
    WHERE n.id = nid
      AND private.is_playset_creator(n.playset_id)
  );
$$;

ALTER TABLE public.playset_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_notes_select_creator" ON public.playset_notes;
CREATE POLICY "playset_notes_select_creator" ON public.playset_notes
  FOR SELECT TO authenticated USING (
    private.is_playset_note_visible(id)
  );

DROP POLICY IF EXISTS "playset_notes_insert_creator" ON public.playset_notes;
CREATE POLICY "playset_notes_insert_creator" ON public.playset_notes
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_notes_update_creator" ON public.playset_notes;
CREATE POLICY "playset_notes_update_creator" ON public.playset_notes
  FOR UPDATE TO authenticated
  USING (private.is_playset_note_writable(id))
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_notes_delete_creator" ON public.playset_notes;
CREATE POLICY "playset_notes_delete_creator" ON public.playset_notes
  FOR DELETE TO authenticated USING (
    private.is_playset_note_writable(id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_notes TO authenticated;

DROP TRIGGER IF EXISTS playset_notes_updated_at ON public.playset_notes;
CREATE TRIGGER playset_notes_updated_at
  BEFORE UPDATE ON public.playset_notes
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- One row per playset note holding the editor content as base64,
-- mirroring world_note_contents.
CREATE TABLE IF NOT EXISTS public.playset_note_contents (
  note_id uuid PRIMARY KEY REFERENCES public.playset_notes (id) ON DELETE CASCADE,
  content text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.playset_note_contents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_note_contents_select_creator" ON public.playset_note_contents;
CREATE POLICY "playset_note_contents_select_creator" ON public.playset_note_contents
  FOR SELECT TO authenticated USING (
    private.is_playset_note_visible(note_id)
  );

DROP POLICY IF EXISTS "playset_note_contents_insert_creator" ON public.playset_note_contents;
CREATE POLICY "playset_note_contents_insert_creator" ON public.playset_note_contents
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_note_writable(note_id)
  );

DROP POLICY IF EXISTS "playset_note_contents_update_creator" ON public.playset_note_contents;
CREATE POLICY "playset_note_contents_update_creator" ON public.playset_note_contents
  FOR UPDATE TO authenticated
  USING (private.is_playset_note_writable(note_id))
  WITH CHECK (private.is_playset_note_writable(note_id));

DROP POLICY IF EXISTS "playset_note_contents_delete_creator" ON public.playset_note_contents;
CREATE POLICY "playset_note_contents_delete_creator" ON public.playset_note_contents
  FOR DELETE TO authenticated USING (
    private.is_playset_note_writable(note_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_note_contents TO authenticated;

DROP TRIGGER IF EXISTS playset_note_contents_updated_at ON public.playset_note_contents;
CREATE TRIGGER playset_note_contents_updated_at
  BEFORE UPDATE ON public.playset_note_contents
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

COMMIT;
