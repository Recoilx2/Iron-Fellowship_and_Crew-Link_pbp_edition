-- An adventure's story order is the database's (#839's review; the
-- chapter half is #884's): the browser used to send the position it had
-- read when a form opened or a page loaded, so two people editing one
-- adventure at once wrote positions from a stale copy. A save then
-- clobbered a reorder (two scenes sharing a place), an appended scene
-- landed on another creator's place, a reorder re-inserted a scene
-- someone had deleted as a blank untitled row, and a save moved a scene
-- back to a chapter someone else had moved it out of.
--
-- This file adds the functions that place rows instead of trusting a
-- position: an append takes the last place plus one, a move goes to the
-- end of its target chapter, and a reorder renumbers densely only when
-- the list it is given is still the story's own. Content is written by
-- the caller's own UPDATE (no position, no chapter): a save that finds
-- no row refuses rather than re-creating it. The deletes go through
-- functions too, so every write of one adventure's story takes the same
-- lock.
--
-- All seven run as the signed-in caller (security invoker, the default),
-- so row-level security still decides who may write -- the adventure's
-- creator (private.is_playset_creator), exactly as the chapter and scene
-- tables' policies say -- and anyone else finds no row to check and is
-- refused. The first thing each does is take one advisory lock on the
-- adventure (pg_advisory_xact_lock, held until the statement's
-- transaction ends), so every story write of one adventure is serial in
-- the database: two appends take different places, a reorder cannot read
-- a list while a move or a delete changes it, and no write has to
-- predict which rows another one holds. One lock per adventure, taken
-- first, cannot deadlock with itself.
--
-- What each refuses, and how the client tells it apart from a failure:
-- 23514 (check_violation) means the list a reorder was given is not the
-- story's own any more -- a row deleted, added or moved since the page
-- loaded -- so the Story section reloads and says someone else changed
-- it. Not 40001 (serialization_failure): the request pool treats a
-- class-40 error as a retryable transaction and re-runs it, which under
-- a database function that always raises it never returns, and the
-- gateway answers 504 instead of the refusal. The plot step reorders
-- refuse a bad list with the same 23514 for the same reason.
-- P0002 (no_data_found) means the row named is gone, which a save
-- reports as deleted by someone else. 23503 (foreign_key_violation)
-- means the chapter or adventure named is not the caller's or is gone.
-- 23505 (unique_violation) is the ordinary result of appending an id
-- that is already there, which a retried save uses to update that row
-- instead of adding a second.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playset chapters and scenes
-- tables (#819); the guards below keep it safe to re-run by hand.

BEGIN;

-- Append one scene at the end of its chapter (#839): the position is the
-- chapter's last plus one, read here under the story lock, so two
-- creators adding to one chapter at once take different places and
-- nothing waits on the client's copy. The content arrives as the columns
-- the scene kind maps its fields to (title, opening, stakes, intent, the
-- three outcomes and notes), so this file names no scene field of its
-- own; the links and the passage a hand-written scene does not set keep
-- their defaults. An id that is already there fails with 23505, so a
-- retry after a lost reply updates that scene rather than adding a
-- second.
CREATE OR REPLACE FUNCTION public.append_playset_scene(
  p_playset_id text,
  p_scene_id uuid,
  p_chapter_id uuid,
  p_values jsonb
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  content public.playset_scenes;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_playset_id, 0));

  IF NOT EXISTS (
    SELECT 1
      FROM public.playset_chapters c
     WHERE c.id = p_chapter_id
       AND c.playset_id = p_playset_id
  ) THEN
    RAISE EXCEPTION 'no chapter % in playset %', p_chapter_id, p_playset_id
      USING ERRCODE = '23503';
  END IF;

  content := jsonb_populate_record(
    NULL::public.playset_scenes,
    COALESCE(p_values, '{}'::jsonb)
  );

  INSERT INTO public.playset_scenes (
    id, playset_id, chapter_id, sort_order,
    title, opening, stakes, intent,
    win_outcome, lose_outcome, skip_outcome, notes
  )
  VALUES (
    p_scene_id,
    p_playset_id,
    p_chapter_id,
    (
      SELECT COALESCE(MAX(s.sort_order) + 1, 0)
        FROM public.playset_scenes s
       WHERE s.chapter_id = p_chapter_id
         AND s.playset_id = p_playset_id
    ),
    content.title,
    content.opening,
    content.stakes,
    content.intent,
    content.win_outcome,
    content.lose_outcome,
    content.skip_outcome,
    content.notes
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.append_playset_scene(text, uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_playset_scene(text, uuid, uuid, jsonb) TO authenticated;

-- Move one scene to the end of another chapter (#839): under the story
-- lock, the scene takes that chapter's last place plus one -- read here
-- rather than sent by the browser -- so two scenes moved into one
-- chapter at once take different places. The scene is named with its
-- adventure, so a scene of another adventure is never touched; one that
-- is gone (someone else deleted it) fails with P0002 and nothing is
-- written. Moving a scene to the chapter it already sits in puts it
-- last; callers only ask when the chapter changed.
CREATE OR REPLACE FUNCTION public.move_playset_scene(
  p_playset_id text,
  p_scene_id uuid,
  p_chapter_id uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  moved integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_playset_id, 0));

  IF NOT EXISTS (
    SELECT 1
      FROM public.playset_chapters c
     WHERE c.id = p_chapter_id
       AND c.playset_id = p_playset_id
  ) THEN
    RAISE EXCEPTION 'no chapter % in playset %', p_chapter_id, p_playset_id
      USING ERRCODE = '23503';
  END IF;

  UPDATE public.playset_scenes s
     SET chapter_id = p_chapter_id,
         sort_order = (
           SELECT COALESCE(MAX(o.sort_order) + 1, 0)
             FROM public.playset_scenes o
            WHERE o.chapter_id = p_chapter_id
              AND o.playset_id = p_playset_id
              AND o.id <> p_scene_id
         )
   WHERE s.id = p_scene_id
     AND s.playset_id = p_playset_id;
  GET DIAGNOSTICS moved = ROW_COUNT;
  IF moved = 0 THEN
    RAISE EXCEPTION 'no scene % in playset %', p_scene_id, p_playset_id
      USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.move_playset_scene(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_playset_scene(text, uuid, uuid) TO authenticated;

-- Reorder one chapter's scenes in one statement (#839): every scene the
-- chapter holds must appear exactly once in p_ordered_ids, and each
-- scene's new position is its place in that list (the first id gets 0,
-- the next 1, and so on), so the chapter is renumbered densely. A list
-- that omits a scene, names one that has left the chapter -- moved out,
-- or deleted by someone else -- or repeats one refuses with 23514 before
-- anything moves: the caller's page is stale, and reloading is the only
-- safe answer. An empty chapter renumbers nothing.
CREATE OR REPLACE FUNCTION public.reorder_playset_scenes(
  p_playset_id text,
  p_chapter_id uuid,
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  held_ids uuid[];
  wanted integer;
  held integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_playset_id, 0));

  IF NOT EXISTS (
    SELECT 1
      FROM public.playset_chapters c
     WHERE c.id = p_chapter_id
       AND c.playset_id = p_playset_id
  ) THEN
    RAISE EXCEPTION 'no chapter % in playset %', p_chapter_id, p_playset_id
      USING ERRCODE = '23503';
  END IF;

  SELECT COALESCE(array_agg(s.id), '{}'::uuid[])
    INTO held_ids
    FROM public.playset_scenes s
   WHERE s.chapter_id = p_chapter_id
     AND s.playset_id = p_playset_id;

  wanted := COALESCE(array_length(p_ordered_ids, 1), 0);
  held := COALESCE(array_length(held_ids, 1), 0);

  IF wanted IS DISTINCT FROM held
     OR (SELECT count(DISTINCT id) FROM unnest(p_ordered_ids) AS id)
        IS DISTINCT FROM wanted
     OR EXISTS (
       SELECT 1 FROM unnest(p_ordered_ids) AS id
       WHERE NOT (id = ANY(held_ids))
     )
  THEN
    RAISE EXCEPTION 'the chapter''s scenes changed since the page loaded'
      USING ERRCODE = '23514';
  END IF;

  -- An empty chapter (and so an empty list) has nothing to renumber.
  IF wanted = 0 THEN
    RETURN;
  END IF;

  UPDATE public.playset_scenes s
     SET sort_order = ord.n - 1
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(id, n)
   WHERE s.id = ord.id
     AND s.chapter_id = p_chapter_id
     AND s.playset_id = p_playset_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reorder_playset_scenes(text, uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_playset_scenes(text, uuid, uuid[]) TO authenticated;

-- Delete one scene (#839): under the story lock, so a delete cannot land
-- inside a reorder that has already read its list. The scene is named
-- with its adventure; one that is not there -- deleted by someone else,
-- or not the caller's to see -- fails with P0002 and nothing is written.
CREATE OR REPLACE FUNCTION public.delete_playset_scene(
  p_playset_id text,
  p_scene_id uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  removed integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_playset_id, 0));

  DELETE FROM public.playset_scenes s
   WHERE s.id = p_scene_id
     AND s.playset_id = p_playset_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed = 0 THEN
    RAISE EXCEPTION 'no scene % in playset %', p_scene_id, p_playset_id
      USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_playset_scene(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_playset_scene(text, uuid) TO authenticated;

-- Append one chapter at the end of the story (#884's review, fixed here
-- as #839): the story position comes from the adventure's own chapters,
-- under the story lock, so two creators adding a chapter at once take
-- different places. An id that is already there fails with 23505, so a
-- retried save updates that chapter instead of adding a second.
CREATE OR REPLACE FUNCTION public.append_playset_chapter(
  p_playset_id text,
  p_chapter_id uuid,
  p_title text,
  p_summary text
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_playset_id, 0));

  IF NOT EXISTS (
    SELECT 1
      FROM public.playsets p
     WHERE p.id = p_playset_id
  ) THEN
    RAISE EXCEPTION 'no playset %', p_playset_id
      USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.playset_chapters (
    id, playset_id, sort_order, title, summary
  )
  VALUES (
    p_chapter_id,
    p_playset_id,
    (
      SELECT COALESCE(MAX(c.sort_order) + 1, 0)
        FROM public.playset_chapters c
       WHERE c.playset_id = p_playset_id
    ),
    COALESCE(p_title, ''),
    COALESCE(p_summary, '')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.append_playset_chapter(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_playset_chapter(text, uuid, text, text) TO authenticated;

-- Reorder the adventure's chapters in one statement (#884's review,
-- fixed here as #839), mirroring the scenes' reorder: every chapter the
-- adventure holds must appear exactly once, each takes its place in the
-- list as its story position, and a list that is not the adventure's
-- chapters any more refuses with 23514 before anything moves.
CREATE OR REPLACE FUNCTION public.reorder_playset_chapters(
  p_playset_id text,
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  held_ids uuid[];
  wanted integer;
  held integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_playset_id, 0));

  IF NOT EXISTS (
    SELECT 1
      FROM public.playsets p
     WHERE p.id = p_playset_id
  ) THEN
    RAISE EXCEPTION 'no playset %', p_playset_id
      USING ERRCODE = '23503';
  END IF;

  SELECT COALESCE(array_agg(c.id), '{}'::uuid[])
    INTO held_ids
    FROM public.playset_chapters c
   WHERE c.playset_id = p_playset_id;

  wanted := COALESCE(array_length(p_ordered_ids, 1), 0);
  held := COALESCE(array_length(held_ids, 1), 0);

  IF wanted IS DISTINCT FROM held
     OR (SELECT count(DISTINCT id) FROM unnest(p_ordered_ids) AS id)
        IS DISTINCT FROM wanted
     OR EXISTS (
       SELECT 1 FROM unnest(p_ordered_ids) AS id
       WHERE NOT (id = ANY(held_ids))
     )
  THEN
    RAISE EXCEPTION 'the adventure''s chapters changed since the page loaded'
      USING ERRCODE = '23514';
  END IF;

  -- An adventure with no chapters has nothing to renumber.
  IF wanted = 0 THEN
    RETURN;
  END IF;

  UPDATE public.playset_chapters c
     SET sort_order = ord.n - 1
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(id, n)
   WHERE c.id = ord.id
     AND c.playset_id = p_playset_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reorder_playset_chapters(text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_playset_chapters(text, uuid[]) TO authenticated;

-- Delete one chapter (#884's review, fixed here as #839). Deleting a
-- chapter takes its scenes with it by the cascade, so it is the one
-- chapter-level write that removes rows from many places at once: it
-- takes the story lock like every other write, so a delete cannot land
-- inside the story's reorder and leave it with a hole. A chapter that is
-- not there -- deleted by someone else, or not the caller's to see --
-- fails with P0002 and nothing is written.
CREATE OR REPLACE FUNCTION public.delete_playset_chapter(
  p_playset_id text,
  p_chapter_id uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  removed integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_playset_id, 0));

  DELETE FROM public.playset_chapters c
   WHERE c.id = p_chapter_id
     AND c.playset_id = p_playset_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed = 0 THEN
    RAISE EXCEPTION 'no chapter % in playset %', p_chapter_id, p_playset_id
      USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_playset_chapter(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_playset_chapter(text, uuid) TO authenticated;

COMMIT;
