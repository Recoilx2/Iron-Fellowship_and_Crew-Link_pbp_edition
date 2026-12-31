-- Chapters hold scenes in adventures and campaigns (ticket #819,
-- spec #708): a chapter is a titled stretch of the story with a
-- Markdown summary, and a scene is a set piece inside one -- how it
-- opens, what is at stake, what is meant to happen, what follows
-- each way it can turn out (win, lose, skip), GM notes, the items
-- it involves (NPCs, places, handouts, threats, pictures, as
-- ordered id lists) and the source passage it was written from
-- (a book key plus a section key, both optional). A scene is not a
-- script: these columns hold the set piece, nothing enacts it.
--
-- Access: chapters and scenes are GM-only on both sides -- the
-- adventure's creator (private.is_playset_creator) and the world's
-- GMs (private.is_world_gm, ADR 0002). No player ever reads a
-- chapter or a scene, adventure or world: there is no shared flag
-- on either table, and no policy names a viewer. Signed out,
-- nothing is readable or writable: no grant or policy names anon.
--
-- Deleting a chapter deletes its scenes: each scene hangs off its
-- chapter by a composite foreign key (chapter_id, parent) naming
-- the chapter's unique (id, parent) pair, so a scene can never
-- point at a chapter of another adventure or world, and the
-- chapter cascade takes its scenes with it on both sides.
--
-- World scenes add play state: a status (upcoming, in play or
-- done; upcoming by default), an outcome (none, win, lose or
-- skip; none by default), an outcome note and status_changed_at,
-- the stamp of when the current status began (restamped by
-- trigger whenever the status changes). Several scenes may be in
-- play at once: nothing fences one scene in play per world.
-- Recording outcomes is a later ticket's function; this file only
-- stores the state.
--
-- Copy at start (#799's step list): private.copy_playset_chapters
-- runs at position 80 and private.copy_playset_scenes at position
-- 90, after the kinds scenes link to (pictures 10, places 20, NPCs
-- 30, handouts 60, threats 70). Each copies under its deterministic
-- id (kinds 'chapter' and 'scene'); scene links remap to their
-- copies in order, and a link naming nothing in the adventure
-- drops out (the lists carry no foreign keys, as other item links
-- do). The passage copies as is. Every copied scene starts
-- upcoming with no outcome and an empty outcome note.
--
-- Live updates (#800's registry): world_chapters and world_scenes
-- register as GMs only -- full rows on the GM topics, key-only
-- deletes, never a shared topic (ADR 0002's policy and trigger
-- pieces; the client binding comes with the world store slices).
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the playsets, worlds,
-- locations, NPCs, handout, threat and picture tables, the
-- copy-step list and the broadcast registry; the guards below
-- keep it safe to re-run by hand. Applied migrations are never
-- edited.

BEGIN;

CREATE TABLE IF NOT EXISTS public.playset_chapters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playset_chapters_id_in_playset UNIQUE (id, playset_id)
);

CREATE INDEX IF NOT EXISTS playset_chapters_by_playset
  ON public.playset_chapters (playset_id, sort_order);

ALTER TABLE public.playset_chapters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_chapters_select_creator" ON public.playset_chapters;
CREATE POLICY "playset_chapters_select_creator" ON public.playset_chapters
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_chapters_insert_creator" ON public.playset_chapters;
CREATE POLICY "playset_chapters_insert_creator" ON public.playset_chapters
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_chapters_update_creator" ON public.playset_chapters;
CREATE POLICY "playset_chapters_update_creator" ON public.playset_chapters
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_chapters_delete_creator" ON public.playset_chapters;
CREATE POLICY "playset_chapters_delete_creator" ON public.playset_chapters
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_chapters TO authenticated;

DROP TRIGGER IF EXISTS playset_chapters_updated_at ON public.playset_chapters;
CREATE TRIGGER playset_chapters_updated_at
  BEFORE UPDATE ON public.playset_chapters
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A chapter never moves adventures by a direct update.
CREATE OR REPLACE FUNCTION private.reject_playset_chapter_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset chapter cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_chapters_playset_immutable ON public.playset_chapters;
CREATE TRIGGER playset_chapters_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_chapters
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_chapter_playset_change();

-- Adventure scenes: the set-piece fields and the ordered links to
-- NPCs, places, handouts, threats and pictures (plain uuid arrays,
-- as other item links are -- the copy and the apply drop what
-- names nothing), plus the optional source passage keys.
CREATE TABLE IF NOT EXISTS public.playset_scenes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  chapter_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  title text NOT NULL DEFAULT '',
  opening text NOT NULL DEFAULT '',
  stakes text NOT NULL DEFAULT '',
  intent text NOT NULL DEFAULT '',
  win_outcome text NOT NULL DEFAULT '',
  lose_outcome text NOT NULL DEFAULT '',
  skip_outcome text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  npc_ids uuid[] NOT NULL DEFAULT '{}',
  place_ids uuid[] NOT NULL DEFAULT '{}',
  handout_ids uuid[] NOT NULL DEFAULT '{}',
  threat_ids uuid[] NOT NULL DEFAULT '{}',
  picture_ids uuid[] NOT NULL DEFAULT '{}',
  passage_book text NULL,
  passage_section text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playset_scenes_chapter_in_playset
    FOREIGN KEY (chapter_id, playset_id)
    REFERENCES public.playset_chapters (id, playset_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS playset_scenes_by_chapter
  ON public.playset_scenes (chapter_id, sort_order);

CREATE INDEX IF NOT EXISTS playset_scenes_by_playset
  ON public.playset_scenes (playset_id, sort_order);

ALTER TABLE public.playset_scenes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_scenes_select_creator" ON public.playset_scenes;
CREATE POLICY "playset_scenes_select_creator" ON public.playset_scenes
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_scenes_insert_creator" ON public.playset_scenes;
CREATE POLICY "playset_scenes_insert_creator" ON public.playset_scenes
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_scenes_update_creator" ON public.playset_scenes;
CREATE POLICY "playset_scenes_update_creator" ON public.playset_scenes
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_scenes_delete_creator" ON public.playset_scenes;
CREATE POLICY "playset_scenes_delete_creator" ON public.playset_scenes
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_scenes TO authenticated;

DROP TRIGGER IF EXISTS playset_scenes_updated_at ON public.playset_scenes;
CREATE TRIGGER playset_scenes_updated_at
  BEFORE UPDATE ON public.playset_scenes
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A scene never moves adventures or chapters by a direct update.
CREATE OR REPLACE FUNCTION private.reject_playset_scene_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset scene cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_scenes_playset_immutable ON public.playset_scenes;
CREATE TRIGGER playset_scenes_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_scenes
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_scene_playset_change();

CREATE OR REPLACE FUNCTION private.reject_playset_scene_chapter_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.chapter_id IS DISTINCT FROM NEW.chapter_id THEN
    RAISE EXCEPTION 'a playset scene cannot move to another chapter' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_scenes_chapter_immutable ON public.playset_scenes;
CREATE TRIGGER playset_scenes_chapter_immutable
  BEFORE UPDATE OF chapter_id ON public.playset_scenes
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_scene_chapter_change();

CREATE TABLE IF NOT EXISTS public.world_chapters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES public.worlds (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT world_chapters_id_in_world UNIQUE (id, world_id)
);

CREATE INDEX IF NOT EXISTS world_chapters_by_world
  ON public.world_chapters (world_id, sort_order);

ALTER TABLE public.world_chapters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_chapters_select_gm" ON public.world_chapters;
CREATE POLICY "world_chapters_select_gm" ON public.world_chapters
  FOR SELECT TO authenticated USING (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_chapters_insert_gm" ON public.world_chapters;
CREATE POLICY "world_chapters_insert_gm" ON public.world_chapters
  FOR INSERT TO authenticated WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_chapters_update_gm" ON public.world_chapters;
CREATE POLICY "world_chapters_update_gm" ON public.world_chapters
  FOR UPDATE TO authenticated
  USING (
    private.is_world_gm(world_id)
  )
  WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_chapters_delete_gm" ON public.world_chapters;
CREATE POLICY "world_chapters_delete_gm" ON public.world_chapters
  FOR DELETE TO authenticated USING (
    private.is_world_gm(world_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.world_chapters TO authenticated;

DROP TRIGGER IF EXISTS world_chapters_updated_at ON public.world_chapters;
CREATE TRIGGER world_chapters_updated_at
  BEFORE UPDATE ON public.world_chapters
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

-- A chapter never moves worlds by a direct update.
CREATE OR REPLACE FUNCTION private.reject_world_chapter_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.world_id IS DISTINCT FROM NEW.world_id THEN
    RAISE EXCEPTION 'a world chapter cannot move to another world' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_chapters_world_immutable ON public.world_chapters;
CREATE TRIGGER world_chapters_world_immutable
  BEFORE UPDATE OF world_id ON public.world_chapters
  FOR EACH ROW EXECUTE FUNCTION private.reject_world_chapter_world_change();

-- Campaign scenes, mirroring playset_scenes field for field with
-- world_id in place of playset_id, plus play state.
CREATE TABLE IF NOT EXISTS public.world_scenes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES public.worlds (id) ON DELETE CASCADE,
  chapter_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  title text NOT NULL DEFAULT '',
  opening text NOT NULL DEFAULT '',
  stakes text NOT NULL DEFAULT '',
  intent text NOT NULL DEFAULT '',
  win_outcome text NOT NULL DEFAULT '',
  lose_outcome text NOT NULL DEFAULT '',
  skip_outcome text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  npc_ids uuid[] NOT NULL DEFAULT '{}',
  place_ids uuid[] NOT NULL DEFAULT '{}',
  handout_ids uuid[] NOT NULL DEFAULT '{}',
  threat_ids uuid[] NOT NULL DEFAULT '{}',
  picture_ids uuid[] NOT NULL DEFAULT '{}',
  passage_book text NULL,
  passage_section text NULL,
  status text NOT NULL DEFAULT 'upcoming',
  outcome text NOT NULL DEFAULT 'none',
  outcome_note text NOT NULL DEFAULT '',
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT world_scenes_chapter_in_world
    FOREIGN KEY (chapter_id, world_id)
    REFERENCES public.world_chapters (id, world_id) ON DELETE CASCADE,
  CONSTRAINT world_scenes_status_known CHECK (status IN ('upcoming', 'in_play', 'done')),
  CONSTRAINT world_scenes_outcome_known CHECK (outcome IN ('none', 'win', 'lose', 'skip'))
);

CREATE INDEX IF NOT EXISTS world_scenes_by_chapter
  ON public.world_scenes (chapter_id, sort_order);

CREATE INDEX IF NOT EXISTS world_scenes_by_world
  ON public.world_scenes (world_id, sort_order);

ALTER TABLE public.world_scenes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_scenes_select_gm" ON public.world_scenes;
CREATE POLICY "world_scenes_select_gm" ON public.world_scenes
  FOR SELECT TO authenticated USING (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_scenes_insert_gm" ON public.world_scenes;
CREATE POLICY "world_scenes_insert_gm" ON public.world_scenes
  FOR INSERT TO authenticated WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_scenes_update_gm" ON public.world_scenes;
CREATE POLICY "world_scenes_update_gm" ON public.world_scenes
  FOR UPDATE TO authenticated
  USING (
    private.is_world_gm(world_id)
  )
  WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_scenes_delete_gm" ON public.world_scenes;
CREATE POLICY "world_scenes_delete_gm" ON public.world_scenes
  FOR DELETE TO authenticated USING (
    private.is_world_gm(world_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.world_scenes TO authenticated;

DROP TRIGGER IF EXISTS world_scenes_updated_at ON public.world_scenes;
CREATE TRIGGER world_scenes_updated_at
  BEFORE UPDATE ON public.world_scenes
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

-- A scene never moves worlds or chapters by a direct update.
CREATE OR REPLACE FUNCTION private.reject_world_scene_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.world_id IS DISTINCT FROM NEW.world_id THEN
    RAISE EXCEPTION 'a world scene cannot move to another world' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_scenes_world_immutable ON public.world_scenes;
CREATE TRIGGER world_scenes_world_immutable
  BEFORE UPDATE OF world_id ON public.world_scenes
  FOR EACH ROW EXECUTE FUNCTION private.reject_world_scene_world_change();

CREATE OR REPLACE FUNCTION private.reject_world_scene_chapter_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.chapter_id IS DISTINCT FROM NEW.chapter_id THEN
    RAISE EXCEPTION 'a world scene cannot move to another chapter' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_scenes_chapter_immutable ON public.world_scenes;
CREATE TRIGGER world_scenes_chapter_immutable
  BEFORE UPDATE OF chapter_id ON public.world_scenes
  FOR EACH ROW EXECUTE FUNCTION private.reject_world_scene_chapter_change();

-- status_changed_at is when the current status began: a change of
-- status restamps it, an update that leaves the status alone does
-- not. The default stamps it at insert, when the first status
-- begins.
CREATE OR REPLACE FUNCTION private.stamp_world_scene_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_scenes_status_stamp ON public.world_scenes;
CREATE TRIGGER world_scenes_status_stamp
  BEFORE UPDATE OF status ON public.world_scenes
  FOR EACH ROW EXECUTE FUNCTION private.stamp_world_scene_status_change();

-- Live updates through the registry (#800): both tables GMs only,
-- never a shared topic.
INSERT INTO private.world_broadcast_registry (table_name, family, rule) VALUES
  ('world_chapters', 'chapters', 'gm_only')
ON CONFLICT (table_name) DO UPDATE
  SET family = EXCLUDED.family, rule = EXCLUDED.rule;

INSERT INTO private.world_broadcast_registry (table_name, family, rule) VALUES
  ('world_scenes', 'scenes', 'gm_only')
ON CONFLICT (table_name) DO UPDATE
  SET family = EXCLUDED.family, rule = EXCLUDED.rule;

DROP TRIGGER IF EXISTS realtime_broadcast_world_chapters ON public.world_chapters;
CREATE TRIGGER realtime_broadcast_world_chapters
  AFTER INSERT OR UPDATE OR DELETE ON public.world_chapters
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('chapters', 'gm_only');

DROP TRIGGER IF EXISTS realtime_broadcast_world_scenes ON public.world_scenes;
CREATE TRIGGER realtime_broadcast_world_scenes
  AFTER INSERT OR UPDATE OR DELETE ON public.world_scenes
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('scenes', 'gm_only');

-- The start copy (#799's step list, position 80): every adventure
-- chapter into the new world under its deterministic chapter id,
-- title, summary and order kept. Private with no grants, like the
-- other copy functions: the caller check stays in the start
-- function, which has already refused a signed-out caller before
-- any step runs, and the copies execute only inside its definer
-- context.
DROP FUNCTION IF EXISTS private.copy_playset_chapters(text, uuid);

CREATE FUNCTION private.copy_playset_chapters(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_chapters (
    id, world_id, title, summary, sort_order
  )
  SELECT
    private.playset_copy_id(new_world_id, 'chapter', src.id),
    new_world_id,
    src.title,
    src.summary,
    src.sort_order
    FROM public.playset_chapters src
   WHERE src.playset_id = pid;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_chapters(text, uuid) FROM PUBLIC, anon, authenticated;

-- The start copy (#799's step list, position 90): every adventure
-- scene into the new world under its deterministic scene id, its
-- chapter becoming the chapter's copy (the chapters step at
-- position 80 has already run), every Markdown field, the passage
-- keys and the story order kept. Each link list remaps to the
-- copies in order -- the kinds it names copied at positions 10 to
-- 70 -- and an id naming no item of this adventure drops out.
-- Every copied scene starts upcoming with no outcome and an empty
-- outcome note. Private with no grants, like the other copy
-- functions.
DROP FUNCTION IF EXISTS private.copy_playset_scenes(text, uuid);

CREATE FUNCTION private.copy_playset_scenes(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_scenes (
    id, world_id, chapter_id, sort_order, title, opening, stakes,
    intent, win_outcome, lose_outcome, skip_outcome, notes,
    npc_ids, place_ids, handout_ids, threat_ids, picture_ids,
    passage_book, passage_section, status, outcome, outcome_note
  )
  SELECT
    private.playset_copy_id(new_world_id, 'scene', src.id),
    new_world_id,
    private.playset_copy_id(new_world_id, 'chapter', src.chapter_id),
    src.sort_order,
    src.title,
    src.opening,
    src.stakes,
    src.intent,
    src.win_outcome,
    src.lose_outcome,
    src.skip_outcome,
    src.notes,
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'npc', named.id) ORDER BY wanted.ord)
        FROM unnest(src.npc_ids) WITH ORDINALITY AS wanted(link_id, ord)
        JOIN public.playset_npcs named
          ON named.id = wanted.link_id
         AND named.playset_id = pid
    ), '{}'::uuid[]),
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'location', named.id) ORDER BY wanted.ord)
        FROM unnest(src.place_ids) WITH ORDINALITY AS wanted(link_id, ord)
        JOIN public.playset_locations named
          ON named.id = wanted.link_id
         AND named.playset_id = pid
    ), '{}'::uuid[]),
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'handout', named.id) ORDER BY wanted.ord)
        FROM unnest(src.handout_ids) WITH ORDINALITY AS wanted(link_id, ord)
        JOIN public.playset_handouts named
          ON named.id = wanted.link_id
         AND named.playset_id = pid
    ), '{}'::uuid[]),
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'threat', named.id) ORDER BY wanted.ord)
        FROM unnest(src.threat_ids) WITH ORDINALITY AS wanted(link_id, ord)
        JOIN public.playset_threats named
          ON named.id = wanted.link_id
         AND named.playset_id = pid
    ), '{}'::uuid[]),
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'picture', named.id) ORDER BY wanted.ord)
        FROM unnest(src.picture_ids) WITH ORDINALITY AS wanted(link_id, ord)
        JOIN public.playset_pictures named
          ON named.id = wanted.link_id
         AND named.playset_id = pid
    ), '{}'::uuid[]),
    src.passage_book,
    src.passage_section,
    'upcoming',
    'none',
    ''
    FROM public.playset_scenes src
   WHERE src.playset_id = pid;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_scenes(text, uuid) FROM PUBLIC, anon, authenticated;

INSERT INTO private.playset_copy_steps (position, kind, function_name) VALUES
  (80, 'chapters', 'copy_playset_chapters')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

INSERT INTO private.playset_copy_steps (position, kind, function_name) VALUES
  (90, 'scenes', 'copy_playset_scenes')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

COMMIT;
