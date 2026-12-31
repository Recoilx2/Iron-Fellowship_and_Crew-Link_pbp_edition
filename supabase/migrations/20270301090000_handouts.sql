-- Handouts in adventures and campaigns (ticket #816, spec #708): a
-- handout is a letter, a wanted poster or a map, as Markdown text, one
-- library picture or both, starting hidden from players. An adventure
-- holds its handouts in playset_handouts and a campaign started from
-- it copies them into world_handouts, pictures pointing at the copied
-- picture records (#813).
--
-- Columns on both tables: title, Markdown text, one picture
-- reference (a playset_pictures / world_pictures id, or none), the
-- shared_with_players flag every other kind uses (default false: a
-- handout is hidden until revealed) and a story order. A row must
-- have text, a picture or both -- the has_content checks refuse an
-- empty handout (23514).
--
-- Access (decision #358 for adventures, the world helpers for
-- campaigns): adventure handouts are the creator's alone, reads and
-- writes. World handouts: the world's GMs (private.is_world_gm) read
-- and write every row; members of a campaign linked to the world
-- (private.is_world_viewer) read only revealed rows. Signed out,
-- nothing is readable or writable: no grant or policy names anon.
--
-- Copy at start (#799's step list): private.copy_playset_handouts
-- runs at position 60, after the pictures (position 10) it remaps to.
-- Each handout copies under its deterministic handout id, keeping
-- title, text, hidden flag and order; its picture becomes the
-- picture's copy only when the picture belongs to this adventure, and
-- a picture naming nothing here drops out -- a handout left with
-- neither text nor a copyable picture (a picture-only handout naming
-- a foreign picture) has nothing to copy and is skipped rather than
-- failing the whole start.
--
-- Live updates (#800's registry): world_handouts registers with the
-- players_see_revealed rule -- revealed rows publish to players,
-- every row to GMs, and a row hidden again leaves the shared topic
-- at once by key (ADR 0002: not even the id of a hidden row reaches
-- a player). The client binding joins with the world store slices.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the playsets, worlds and
-- picture library tables, the copy-step list and the broadcast
-- registry; the guards below keep it safe to re-run by hand. Applied
-- migrations are never edited.

BEGIN;

CREATE TABLE IF NOT EXISTS public.playset_handouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  text text NOT NULL DEFAULT '',
  picture_id uuid NULL REFERENCES public.playset_pictures (id) ON DELETE SET NULL,
  shared_with_players boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playset_handouts_has_content CHECK (char_length(trim(text)) > 0 OR picture_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS playset_handouts_by_playset
  ON public.playset_handouts (playset_id, sort_order);

ALTER TABLE public.playset_handouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_handouts_select_creator" ON public.playset_handouts;
CREATE POLICY "playset_handouts_select_creator" ON public.playset_handouts
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_handouts_insert_creator" ON public.playset_handouts;
CREATE POLICY "playset_handouts_insert_creator" ON public.playset_handouts
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_handouts_update_creator" ON public.playset_handouts;
CREATE POLICY "playset_handouts_update_creator" ON public.playset_handouts
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_handouts_delete_creator" ON public.playset_handouts;
CREATE POLICY "playset_handouts_delete_creator" ON public.playset_handouts
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_handouts TO authenticated;

DROP TRIGGER IF EXISTS playset_handouts_updated_at ON public.playset_handouts;
CREATE TRIGGER playset_handouts_updated_at
  BEFORE UPDATE ON public.playset_handouts
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A handout never moves adventures by a direct update.
CREATE OR REPLACE FUNCTION private.reject_playset_handout_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset handout cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_handouts_playset_immutable ON public.playset_handouts;
CREATE TRIGGER playset_handouts_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_handouts
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_handout_playset_change();

CREATE TABLE IF NOT EXISTS public.world_handouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES public.worlds (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  text text NOT NULL DEFAULT '',
  picture_id uuid NULL REFERENCES public.world_pictures (id) ON DELETE SET NULL,
  shared_with_players boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT world_handouts_has_content CHECK (char_length(trim(text)) > 0 OR picture_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS world_handouts_by_world
  ON public.world_handouts (world_id, sort_order);

ALTER TABLE public.world_handouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_handouts_select_shared_or_gm" ON public.world_handouts;
CREATE POLICY "world_handouts_select_shared_or_gm" ON public.world_handouts
  FOR SELECT TO authenticated USING (
    private.is_world_gm(world_id)
    OR (shared_with_players AND private.is_world_viewer(world_id))
  );

DROP POLICY IF EXISTS "world_handouts_insert_gm" ON public.world_handouts;
CREATE POLICY "world_handouts_insert_gm" ON public.world_handouts
  FOR INSERT TO authenticated WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_handouts_update_gm" ON public.world_handouts;
CREATE POLICY "world_handouts_update_gm" ON public.world_handouts
  FOR UPDATE TO authenticated
  USING (
    private.is_world_gm(world_id)
  )
  WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_handouts_delete_gm" ON public.world_handouts;
CREATE POLICY "world_handouts_delete_gm" ON public.world_handouts
  FOR DELETE TO authenticated USING (
    private.is_world_gm(world_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.world_handouts TO authenticated;

DROP TRIGGER IF EXISTS world_handouts_updated_at ON public.world_handouts;
CREATE TRIGGER world_handouts_updated_at
  BEFORE UPDATE ON public.world_handouts
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

-- A world handout never moves worlds by a direct update.
CREATE OR REPLACE FUNCTION private.reject_world_handout_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.world_id IS DISTINCT FROM NEW.world_id THEN
    RAISE EXCEPTION 'a world handout cannot move to another world' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_handouts_world_immutable ON public.world_handouts;
CREATE TRIGGER world_handouts_world_immutable
  BEFORE UPDATE OF world_id ON public.world_handouts
  FOR EACH ROW EXECUTE FUNCTION private.reject_world_handout_world_change();

-- Live updates through the registry (#800): revealed rows to
-- players, every row to GMs, a row hidden again dropped for players
-- by key at once.
INSERT INTO private.world_broadcast_registry (table_name, family, rule) VALUES
  ('world_handouts', 'handouts', 'players_see_revealed')
ON CONFLICT (table_name) DO UPDATE
  SET family = EXCLUDED.family, rule = EXCLUDED.rule;

DROP TRIGGER IF EXISTS realtime_broadcast_world_handouts ON public.world_handouts;
CREATE TRIGGER realtime_broadcast_world_handouts
  AFTER INSERT OR UPDATE OR DELETE ON public.world_handouts
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('handouts', 'players_see_revealed');

-- The start copy (#799's step list, position 60): every adventure
-- handout into the new world under its deterministic handout id,
-- title, text, hidden flag and story order kept. Its picture becomes
-- the picture's copy (the pictures step at position 10 has already
-- run) only when the picture belongs to this adventure; a picture
-- naming nothing here drops out. A handout a dropped picture would
-- leave empty -- picture-only, naming a foreign picture -- is
-- skipped rather than failing the whole start. Private with no
-- grants, like the other copy functions: the caller check stays in
-- the start function, which has already refused a signed-out caller
-- before any step runs, and the copies execute only inside its
-- definer context.
DROP FUNCTION IF EXISTS private.copy_playset_handouts(text, uuid);

CREATE FUNCTION private.copy_playset_handouts(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_handouts (
    id, world_id, title, text, picture_id, shared_with_players, sort_order
  )
  SELECT
    private.playset_copy_id(new_world_id, 'handout', src.id),
    new_world_id,
    src.title,
    src.text,
    (
      SELECT private.playset_copy_id(new_world_id, 'picture', named.id)
        FROM public.playset_pictures named
       WHERE named.id = src.picture_id
         AND named.playset_id = pid
    ),
    src.shared_with_players,
    src.sort_order
    FROM public.playset_handouts src
   WHERE src.playset_id = pid
     AND (
       char_length(trim(src.text)) > 0
       OR EXISTS (
         SELECT 1 FROM public.playset_pictures named
          WHERE named.id = src.picture_id
            AND named.playset_id = pid
       )
     );
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_handouts(text, uuid) FROM PUBLIC, anon, authenticated;

INSERT INTO private.playset_copy_steps (position, kind, function_name) VALUES
  (60, 'handouts', 'copy_playset_handouts')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

COMMIT;
