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
-- position: an append takes the chapter's last place plus one, a move
-- goes to the end of its target chapter, and a reorder renumbers one
-- chapter densely only when the list it is given is still that
-- chapter's own. Content is written by the caller's own UPDATE (no
-- position, no chapter): a save that finds no row refuses rather than
-- re-creating it. A delete goes through a function too, only so that it
-- holds the same lock every other write of its kind holds.
--
-- All seven run as the signed-in caller (security invoker, the
-- default), so row-level security still decides who may write -- the
-- adventure's creator (private.is_playset_creator), exactly as the
-- chapter and scene tables' policies say -- and anyone else finds no row
-- to lock and is refused. Every write takes the lock of the row whose
-- order it reads before it reads it: a scene write locks the chapter it
-- writes into (a move locks the chapter it leaves too, and two are
-- always locked in id order), and a chapter write locks the adventure.
-- Two appends or moves into one chapter at once therefore queue behind
-- each other and take different places, and a reorder waits for an
-- append, a move or a delete rather than colliding with it.
--
-- What each refuses, and how the client tells it apart from a
-- failure: 40001 (serialization_failure) means the list a reorder was
-- given is not the chapter's scenes any more -- one deleted, added or
-- moved since the page loaded -- so the Story section reloads and says
-- someone else changed it. P0002 (no_data_found) means the scene being
-- moved is gone, which a save reports as a scene deleted by someone
-- else. 23503 (foreign_key_violation) means the chapter named is not in
-- that adventure, or is gone. 23505 (unique_violation) is the ordinary
-- result of appending an id that is already there, which a retried save
-- uses to update that scene instead of adding a second.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playset chapters and scenes
-- tables (#819); the guards below keep it safe to re-run by hand.

BEGIN;

-- Append one scene at the end of its chapter (#839): the position is
-- the chapter's last plus one, read inside the same call after the
-- chapter row is locked, so two creators adding to one chapter at once
-- take different places and nothing waits on the client's copy. The
-- content arrives as the columns the scene kind maps its fields to
-- (title, opening, stakes, intent, the three outcomes and notes), so
-- this file names no scene field of its own; the links and the passage
-- a hand-written scene does not set keep their defaults. An id that is
-- already there fails with 23505, so a retry after a lost reply updates
-- that scene rather than adding a second.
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
  PERFORM 1
    FROM public.playset_chapters c
   WHERE c.id = p_chapter_id
     AND c.playset_id = p_playset_id
     FOR UPDATE;
  IF NOT FOUND THEN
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

-- Move one scene to the end of another chapter (#839): the chapter it
-- leaves and the chapter it enters are both locked first, in id order
-- so two moves of one pair cannot deadlock, and only then does the
-- scene take that chapter's last place plus one -- read here rather
-- than sent by the browser, so two scenes moved into one chapter at
-- once take different places. Locking the chapter it leaves is what
-- keeps a move out of a chapter from landing inside that chapter's
-- reorder, which would otherwise leave a hole or a duplicate. The
-- scene is named with its adventure, so a scene of another adventure is
-- never touched; one that is gone (someone else deleted it) fails with
-- P0002 and nothing is written. Moving a scene to the chapter it
-- already sits in puts it last; callers only ask when the chapter
-- changed.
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
  from_chapter uuid;
  moved integer;
  attempts integer := 0;
BEGIN
  -- The chapter lock is the only lock this takes, and chapters are
  -- locked in id order, so two moves of one pair cannot deadlock and a
  -- move never waits on a scene row another writer holds. The chapter
  -- the scene leaves is read first, then both chapters are locked, and
  -- the write names that chapter: a move that landed in between leaves
  -- the write with nothing to do, so it looks again rather than
  -- assuming which chapter it owns. A second look can take a chapter
  -- lock after one is already held, so two moves that keep overtaking
  -- each other can deadlock: the database detects it and aborts one,
  -- and nothing is left half-written.
  LOOP
    attempts := attempts + 1;
    SELECT s.chapter_id
      INTO from_chapter
      FROM public.playset_scenes s
     WHERE s.id = p_scene_id
       AND s.playset_id = p_playset_id;
    IF from_chapter IS NULL THEN
      RAISE EXCEPTION 'no scene % in playset %', p_scene_id, p_playset_id
        USING ERRCODE = 'P0002';
    END IF;

    PERFORM 1
      FROM public.playset_chapters c
     WHERE c.playset_id = p_playset_id
       AND c.id IN (from_chapter, p_chapter_id)
     ORDER BY c.id
       FOR UPDATE;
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
       AND s.playset_id = p_playset_id
       AND s.chapter_id = from_chapter;
    GET DIAGNOSTICS moved = ROW_COUNT;
    IF moved > 0 THEN
      RETURN;
    END IF;

    -- Someone else moved the scene between the read and the write: the
    -- chapter that read gave us may not be the one it is leaving, so
    -- look again. Three looks is far more than a hand-edited story
    -- needs; past that, say the story changed rather than write blind.
    IF attempts >= 3 THEN
      RAISE EXCEPTION 'the story changed while the scene moved'
        USING ERRCODE = '40001';
    END IF;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.move_playset_scene(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_playset_scene(text, uuid, uuid) TO authenticated;

-- Reorder one chapter's scenes in one statement (#839): every scene the
-- chapter holds must appear exactly once in p_ordered_ids, and each
-- scene's new position is its place in that list (the first id gets 0,
-- the next 1, and so on), so the chapter is renumbered densely. A list
-- that omits a scene, names one that has left the chapter -- moved out,
-- or deleted by someone else -- or repeats one refuses with 40001
-- before anything moves: the caller's page is stale, and reloading is
-- the only safe answer. The chapter row is locked first, so an append,
-- a move or a delete touching it cannot land between the check and the
-- write.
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
  PERFORM 1
    FROM public.playset_chapters c
   WHERE c.id = p_chapter_id
     AND c.playset_id = p_playset_id
     FOR UPDATE;
  IF NOT FOUND THEN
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
      USING ERRCODE = '40001';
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

-- Append one chapter at the end of the story (#884's review, fixed here
-- as #839): the story position comes from the adventure's own chapters,
-- so two creators adding a chapter at once take different places. An id
-- that is already there fails with 23505, so a retried save updates that
-- chapter instead of adding a second.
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
  PERFORM 1
    FROM public.playsets p
   WHERE p.id = p_playset_id
     FOR UPDATE;
  IF NOT FOUND THEN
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
-- chapters any more refuses with 40001 before anything moves.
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
  PERFORM 1
    FROM public.playsets p
   WHERE p.id = p_playset_id
     FOR UPDATE;
  IF NOT FOUND THEN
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
      USING ERRCODE = '40001';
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

-- Delete one scene (#839), locking its chapter first so a delete cannot
-- land between that chapter's reorder reading its scenes and writing
-- their places: without the lock, a delete there would leave a hole in
-- a renumber that had already passed its check. The scene is named with
-- its adventure; one that is not there -- deleted by someone else, or
-- not the caller's to see -- fails with P0002 and nothing is written.
CREATE OR REPLACE FUNCTION public.delete_playset_scene(
  p_playset_id text,
  p_scene_id uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  chapter uuid;
  removed integer;
  attempts integer := 0;
BEGIN
  -- The chapter it deletes from is locked first, as every other scene
  -- write locks it, and the delete names that chapter: a scene moved in
  -- between leaves the delete with nothing to do, so it looks again
  -- rather than deleting under a chapter it does not hold.
  LOOP
    attempts := attempts + 1;
    SELECT s.chapter_id
      INTO chapter
      FROM public.playset_scenes s
     WHERE s.id = p_scene_id
       AND s.playset_id = p_playset_id;
    IF chapter IS NULL THEN
      RAISE EXCEPTION 'no scene % in playset %', p_scene_id, p_playset_id
        USING ERRCODE = 'P0002';
    END IF;

    PERFORM 1
      FROM public.playset_chapters c
     WHERE c.id = chapter
       AND c.playset_id = p_playset_id
       FOR UPDATE;

    DELETE FROM public.playset_scenes s
     WHERE s.id = p_scene_id
       AND s.playset_id = p_playset_id
       AND s.chapter_id = chapter;
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF removed > 0 THEN
      RETURN;
    END IF;

    IF attempts >= 3 THEN
      RAISE EXCEPTION 'the story changed while the scene was deleted'
        USING ERRCODE = '40001';
    END IF;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_playset_scene(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_playset_scene(text, uuid) TO authenticated;

-- Delete one chapter (#884's review, fixed here as #839). Deleting a
-- chapter takes its scenes with it by the cascade, so it is the one
-- chapter-level write that removes rows from many places at once: it
-- holds the adventure's row lock, which every chapter write holds, so a
-- delete cannot land inside the story's reorder and leave it with a
-- hole. Chapter rows and their scenes then go by the cascade, as
-- before. A chapter that is not there -- deleted by someone else, or
-- not the caller's to see -- fails with P0002 and nothing is written.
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
  PERFORM 1
    FROM public.playsets p
   WHERE p.id = p_playset_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no playset %', p_playset_id
      USING ERRCODE = '23503';
  END IF;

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
