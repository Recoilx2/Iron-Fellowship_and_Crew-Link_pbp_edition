-- A playset's random tables (ticket #366, spec #250): named tables
-- with a sharing flag and a die size, each holding an ordered list of
-- rows (roll range low/high and result text) as a JSON array on the
-- table's row, so copying a playset into a world (a later ticket) is a
-- straight copy. A table with no die size set rolls a d100 (#483);
-- the range check runs in the API modules and the builder server,
-- never here (#483) -- this table stores what it is given.
--
-- Access (decision #358): everything here is creator-only. Signed-in
-- users read the playset row itself, but no other user reads its
-- random tables, and only the creator inserts, updates or deletes
-- them. Signed out, nothing is readable or writable: no grant or
-- policy names anon.
--
-- Deleting a random table removes just its row: it has no notes,
-- GM details or stored images.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets table; the guards
-- below keep it safe to re-run by hand.

BEGIN;

-- Random tables: name, sharing flag, die size (null is the default
-- d100) and the ordered rows as a JSON array.
CREATE TABLE IF NOT EXISTS public.playset_random_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  shared_with_players boolean NOT NULL DEFAULT true,
  die_size integer NULL,
  rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS playset_random_tables_by_playset
  ON public.playset_random_tables (playset_id);

ALTER TABLE public.playset_random_tables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_random_tables_select_creator" ON public.playset_random_tables;
CREATE POLICY "playset_random_tables_select_creator" ON public.playset_random_tables
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_random_tables_insert_creator" ON public.playset_random_tables;
CREATE POLICY "playset_random_tables_insert_creator" ON public.playset_random_tables
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_random_tables_update_creator" ON public.playset_random_tables;
CREATE POLICY "playset_random_tables_update_creator" ON public.playset_random_tables
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_random_tables_delete_creator" ON public.playset_random_tables;
CREATE POLICY "playset_random_tables_delete_creator" ON public.playset_random_tables
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_random_tables TO authenticated;

DROP TRIGGER IF EXISTS playset_random_tables_updated_at ON public.playset_random_tables;
CREATE TRIGGER playset_random_tables_updated_at
  BEFORE UPDATE ON public.playset_random_tables
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A random table never moves playsets by a direct update.
CREATE OR REPLACE FUNCTION private.reject_playset_random_table_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset random table cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_random_tables_playset_immutable ON public.playset_random_tables;
CREATE TRIGGER playset_random_tables_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_random_tables
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_random_table_playset_change();

COMMIT;
