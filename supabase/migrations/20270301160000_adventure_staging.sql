-- Adventure document staging (#823, spec #708): a prepared adventure
-- document is staged in parts under one request cap, and the one
-- transactional apply later names the staging instead of carrying the
-- content. One row is one part of one staging: the part's number, what
-- it holds (the header, one chunk of a book section, or a batch of
-- items) and its content as JSON.
--
-- Parts are staged by the browser (`splitPreparedDocument`, whose
-- layout this file's assembler follows): the header first (the
-- adventure and each book's key and title), then each book's sections
-- -- a section bigger than the request cap split across consecutive
-- parts -- then the items in batches. `staged_document` reassembles
-- the parts into the prepared document, joining split sections.
--
-- Access (decision #358): creator-only, exactly like the adventure's
-- other content, through the playsets' creator helper. Every function
-- below runs with the caller's own access (SECURITY INVOKER) under
-- these row rules, so another signed-in user sees no parts, can insert
-- none and discards nothing; signed out, nothing is readable or
-- writable and no grant names the anon role. Starting a staging
-- refuses anyone but the adventure's creator outright (42501), as a
-- missing adventure or staging id is refused as a bad shape (23514).
-- Deleting an adventure deletes its stagings by cascade.
--
-- Starting a staging first deletes that adventure's stagings older
-- than a day, so abandoned stagings do not accumulate.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- in filename order against a database that already has the playsets
-- table and its creator helper; the guards below keep it safe to
-- re-run by hand. Applied migrations are never edited.

BEGIN;

CREATE TABLE IF NOT EXISTS public.playset_stagings (
  staging_id uuid NOT NULL,
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  part_number integer NOT NULL CHECK (part_number >= 0),
  kind text NOT NULL CHECK (kind IN ('header', 'book-section', 'items')),
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (staging_id, part_number)
);

CREATE INDEX IF NOT EXISTS playset_stagings_by_playset
  ON public.playset_stagings (playset_id, created_at);

ALTER TABLE public.playset_stagings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_stagings_select_creator" ON public.playset_stagings;
CREATE POLICY "playset_stagings_select_creator" ON public.playset_stagings
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_stagings_insert_creator" ON public.playset_stagings;
CREATE POLICY "playset_stagings_insert_creator" ON public.playset_stagings
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_stagings_delete_creator" ON public.playset_stagings;
CREATE POLICY "playset_stagings_delete_creator" ON public.playset_stagings
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, DELETE ON public.playset_stagings TO authenticated;

-- Starts a staging for one adventure: deletes that adventure's
-- stagings older than a day, then returns a fresh staging id. Runs
-- with the caller's own access; only the adventure's creator may
-- start one.
CREATE OR REPLACE FUNCTION public.begin_adventure_staging(p_playset_id text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_staging_id uuid := gen_random_uuid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can stage an adventure document'
      USING ERRCODE = '42501';
  END IF;
  IF p_playset_id IS NULL OR p_playset_id = '' THEN
    RAISE EXCEPTION 'an adventure is needed to start a staging'
      USING ERRCODE = '23514';
  END IF;
  -- The creator check is spelled out here rather than through
  -- private.is_playset_creator: this function runs as the caller, who
  -- has no usage on the private schema (the row rules above may use
  -- it, as every playset table's rules do).
  IF NOT EXISTS (
    SELECT 1 FROM public.playsets AS p
     WHERE p.id = p_playset_id AND p.creator = v_uid
  ) THEN
    RAISE EXCEPTION 'only the adventure creator can stage its document'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.playset_stagings
   WHERE staging_id IN (
     SELECT staging_id FROM public.playset_stagings
      WHERE playset_id = p_playset_id
        AND created_at < now() - interval '1 day'
   );

  RETURN v_staging_id;
END;
$$;

-- Discards one staging in one call. Runs with the caller's own
-- access: another user's staging is invisible to the delete, so the
-- call quietly deletes nothing and the staging survives.
CREATE OR REPLACE FUNCTION public.discard_adventure_staging(p_staging_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can discard a staging'
      USING ERRCODE = '42501';
  END IF;
  IF p_staging_id IS NULL THEN
    RAISE EXCEPTION 'a staging is needed to discard one'
      USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.playset_stagings
   WHERE staging_id = p_staging_id;
END;
$$;

-- Reassembles one staging's parts into the prepared document,
-- joining split sections from their chunks in part order. Runs with
-- the caller's own access, so only the staging's creator gets
-- anything back; an unknown or other user's staging has no header
-- part to its caller and assembles to null. A staging the writer
-- failed partway through keeps its written parts (the next begin
-- for the adventure clears it once it is a day old); the writer
-- returns a staging id only once every part is in, so the apply
-- never names a partial one.
CREATE OR REPLACE FUNCTION public.staged_document(p_staging_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_header jsonb;
  v_books jsonb := '[]'::jsonb;
  v_book_meta jsonb;
  v_book_sections jsonb;
  v_pictures jsonb;
  v_places jsonb;
  v_npcs jsonb;
  v_lore jsonb;
  v_tables jsonb;
  v_handouts jsonb;
  v_threats jsonb;
  v_chapters jsonb;
  v_document jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can read a staging'
      USING ERRCODE = '42501';
  END IF;
  IF p_staging_id IS NULL THEN
    RAISE EXCEPTION 'a staging is needed to assemble it'
      USING ERRCODE = '23514';
  END IF;

  SELECT part.content INTO v_header
    FROM public.playset_stagings AS part
   WHERE part.staging_id = p_staging_id
     AND part.kind = 'header'
   ORDER BY part.part_number
   LIMIT 1;
  IF v_header IS NULL THEN
    RETURN NULL;
  END IF;

  FOR v_book_meta IN
    SELECT value FROM jsonb_array_elements(
             COALESCE(v_header -> 'books', '[]'::jsonb)
           )
  LOOP
    SELECT COALESCE(jsonb_agg(section_doc ORDER BY section_position), '[]'::jsonb)
      INTO v_book_sections
      FROM (
        SELECT min((part.content -> 'section' ->> 'position')::integer) AS section_position,
               jsonb_build_object(
                 'key', part.content -> 'section' ->> 'key',
                 'heading', max(part.content -> 'section' ->> 'heading'),
                 'level', max((part.content -> 'section' ->> 'level')::integer),
                 'position', min((part.content -> 'section' ->> 'position')::integer),
                 'markdown', string_agg(part.content ->> 'chunk', '' ORDER BY part.part_number)
               ) AS section_doc
          FROM public.playset_stagings AS part
         WHERE part.staging_id = p_staging_id
           AND part.kind = 'book-section'
           AND part.content ->> 'bookKey' = v_book_meta ->> 'key'
         GROUP BY part.content -> 'section' ->> 'key'
      ) AS book_sections;
    v_books := v_books || jsonb_build_array(jsonb_build_object(
      'key', v_book_meta ->> 'key',
      'title', v_book_meta ->> 'title',
      'sections', v_book_sections
    ));
  END LOOP;

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_pictures
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'pictures', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_places
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'places', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_npcs
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'npcs', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_lore
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'lore', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_tables
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'tables', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_handouts
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'handouts', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_threats
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'threats', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  SELECT COALESCE(jsonb_agg(elem ORDER BY part_number, elem_ord), '[]'::jsonb)
    INTO v_chapters
    FROM public.playset_stagings AS part,
         LATERAL jsonb_array_elements(
           COALESCE(part.content -> 'chapters', '[]'::jsonb)
         ) WITH ORDINALITY AS e(elem, elem_ord)
   WHERE part.staging_id = p_staging_id AND part.kind = 'items';

  v_document := jsonb_build_object(
    'formatVersion', (v_header ->> 'formatVersion')::integer,
    'generator', v_header -> 'generator',
    'adventure', v_header -> 'adventure',
    'books', v_books,
    'pictures', v_pictures,
    'places', v_places,
    'npcs', v_npcs,
    'lore', v_lore,
    'tables', v_tables,
    'handouts', v_handouts,
    'threats', v_threats,
    'chapters', v_chapters
  );
  IF v_header -> 'generator' IS NULL THEN
    v_document := v_document - 'generator';
  END IF;
  RETURN v_document;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.begin_adventure_staging(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_adventure_staging(text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.discard_adventure_staging(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.discard_adventure_staging(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.staged_document(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staged_document(uuid) TO authenticated;

COMMIT;
