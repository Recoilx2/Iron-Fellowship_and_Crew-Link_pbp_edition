-- The apply's step for source books (#837, spec #708), at position
-- 100 in the ordered step list (private.adventure_apply_steps,
-- #824), after scenes: each book in the staged document carries
-- its key, title and its sections (key, heading, level, position,
-- Markdown), with sections that were split across staged parts
-- already joined whole by the assembler (#823).
--
-- A book whose key the adventure already has is replaced: its
-- sections are deleted and the new ones written, keeping the book
-- (and its key), so a scene's passage link -- a book key plus a
-- section key -- resolves again by section key when the heading
-- survives. A new key inserts a fresh book. The book's size_bytes
-- is the total of its sections' Markdown in bytes (UTF-8 octets,
-- the fenced-at-zero size the book table holds, #834); its order
-- is its order in the document.
--
-- The step is SECURITY INVOKER like the apply and its other steps:
-- it checks the caller from auth.uid() (signed-in, and the
-- adventure's creator, spelled out as the apply spells it out),
-- runs under the caller's row rules, and is granted to signed-in
-- users only. Refusals name books, the book's key and the field,
-- with 42501 for the caller and 23514 for the shape, the builder
-- apply function's codes. Every section is checked (and the size
-- totalled) before anything is deleted or written, so a bad shape
-- never leaves a book half-replaced even on a direct call.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order against a database that already has the
-- apply's step list, the staging assembler and the book tables;
-- the guards below keep it safe to re-run by hand. Applied
-- migrations are never edited.

BEGIN;

INSERT INTO private.adventure_apply_steps (position, kind, function_name) VALUES
  (100, 'books', 'apply_document_books')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

-- Source books (#837): one playset_books row per document book --
-- a replaced book keeps its row under its key with its old
-- sections deleted first -- and one playset_book_sections row per
-- section, in the section's own position. Returns the ids map
-- with this kind's keys added (book key to book id). A refusal
-- names books, the book's key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_books(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_items jsonb := document -> 'books';
  v_item jsonb;
  v_book_index integer;
  v_key text;
  v_title text;
  v_sections jsonb;
  v_section jsonb;
  v_section_index integer;
  v_section_key text;
  v_seen jsonb;
  v_size bigint;
  v_book_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can apply books'
      USING ERRCODE = '42501';
  END IF;
  IF pid IS NULL OR btrim(pid) = '' THEN
    RAISE EXCEPTION 'books: an adventure is needed to apply its books'
      USING ERRCODE = '23514';
  END IF;
  -- The creator check is spelled out here rather than through a
  -- private helper: this function runs as the caller, as in the
  -- apply itself (#824).
  IF NOT EXISTS (
    SELECT 1 FROM public.playsets AS p
     WHERE p.id = pid AND p.creator = v_uid
  ) THEN
    RAISE EXCEPTION 'only the adventure creator can apply its books'
      USING ERRCODE = '42501';
  END IF;

  ids := jsonb_set(ids, ARRAY['books'], COALESCE(ids -> 'books', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'books: the document books must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item, v_book_index IN
    SELECT e.elem, (e.ord - 1)::integer
      FROM jsonb_array_elements(v_items) WITH ORDINALITY AS e(elem, ord)
  LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'books: key is required on every book'
        USING ERRCODE = '23514';
    END IF;
    IF NOT (v_key ~ '^[a-z0-9][a-z0-9-]{0,63}$') THEN
      RAISE EXCEPTION 'books "%": key must be lowercase letters, digits and hyphens, starting with a letter or digit, at most 64 characters', v_key
        USING ERRCODE = '23514';
    END IF;
    IF ids -> 'books' ? v_key THEN
      RAISE EXCEPTION 'books "%": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;
    -- A book's title may be left out: the table defaults it to
    -- empty, and only its key names the book.
    IF jsonb_typeof(v_item -> 'title') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'books "%": title must be text', v_key
        USING ERRCODE = '23514';
    END IF;
    v_title := COALESCE(v_item ->> 'title', '');

    v_sections := v_item -> 'sections';
    IF v_sections IS NULL OR jsonb_typeof(v_sections) = 'null' THEN
      v_sections := '[]'::jsonb;
    END IF;
    IF jsonb_typeof(v_sections) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'books "%": sections must be an array', v_key
        USING ERRCODE = '23514';
    END IF;

    -- Check every section and total the book's size before
    -- anything is deleted or written, so replacing a book never
    -- half-replaces it.
    v_seen := '{}'::jsonb;
    v_size := 0;
    FOR v_section IN SELECT value FROM jsonb_array_elements(v_sections) LOOP
      v_section_key := v_section ->> 'key';
      IF jsonb_typeof(v_section) IS DISTINCT FROM 'object'
         OR v_section_key IS NULL OR btrim(v_section_key) = '' THEN
        RAISE EXCEPTION 'books "%": section key is required on every section', v_key
          USING ERRCODE = '23514';
      END IF;
      IF NOT (v_section_key ~ '^[a-z0-9][a-z0-9-]{0,63}$') THEN
        RAISE EXCEPTION 'books "%": section "%": key must be lowercase letters, digits and hyphens, starting with a letter or digit, at most 64 characters',
          v_key, v_section_key
          USING ERRCODE = '23514';
      END IF;
      IF v_seen ? v_section_key THEN
        RAISE EXCEPTION 'books "%": section "%": key is named twice in the book',
          v_key, v_section_key
          USING ERRCODE = '23514';
      END IF;
      v_seen := jsonb_set(v_seen, ARRAY[v_section_key], 'true'::jsonb);
      IF v_section -> 'heading' IS NOT NULL
         AND jsonb_typeof(v_section -> 'heading') NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'books "%": section "%": heading must be text',
          v_key, v_section_key
          USING ERRCODE = '23514';
      END IF;
      IF v_section -> 'level' IS NOT NULL
         AND jsonb_typeof(v_section -> 'level') <> 'null'
         AND (jsonb_typeof(v_section -> 'level') IS DISTINCT FROM 'number'
              OR (v_section ->> 'level')::numeric <> trunc((v_section ->> 'level')::numeric)
              OR (v_section ->> 'level')::numeric < 0
              OR (v_section ->> 'level')::numeric > 6) THEN
        RAISE EXCEPTION 'books "%": section "%": level must be a whole number from 0 to 6',
          v_key, v_section_key
          USING ERRCODE = '23514';
      END IF;
      IF v_section -> 'position' IS NOT NULL
         AND jsonb_typeof(v_section -> 'position') <> 'null'
         AND (jsonb_typeof(v_section -> 'position') IS DISTINCT FROM 'number'
              OR (v_section ->> 'position')::numeric <> trunc((v_section ->> 'position')::numeric)
              OR (v_section ->> 'position')::numeric < 0) THEN
        RAISE EXCEPTION 'books "%": section "%": position must be a whole number from 0 up',
          v_key, v_section_key
          USING ERRCODE = '23514';
      END IF;
      IF v_section -> 'markdown' IS NOT NULL
         AND jsonb_typeof(v_section -> 'markdown') NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'books "%": section "%": markdown must be text',
          v_key, v_section_key
          USING ERRCODE = '23514';
      END IF;
      v_size := v_size + octet_length(
        convert_to(COALESCE(v_section ->> 'markdown', ''), 'UTF8'));
    END LOOP;

    SELECT b.id INTO v_book_id
      FROM public.playset_books AS b
     WHERE b.playset_id = pid AND b.key = v_key;
    IF v_book_id IS NOT NULL THEN
      DELETE FROM public.playset_book_sections
       WHERE book_id = v_book_id;
      UPDATE public.playset_books
         SET title = v_title,
             sort_order = v_book_index,
             size_bytes = v_size
       WHERE id = v_book_id;
    ELSE
      INSERT INTO public.playset_books
        (playset_id, key, title, sort_order, size_bytes)
      VALUES (pid, v_key, v_title, v_book_index, v_size)
      RETURNING id INTO v_book_id;
    END IF;

    FOR v_section, v_section_index IN
      SELECT e.elem, (e.ord - 1)::integer
        FROM jsonb_array_elements(v_sections) WITH ORDINALITY AS e(elem, ord)
    LOOP
      INSERT INTO public.playset_book_sections
        (book_id, key, heading, level, position, markdown)
      VALUES
        (v_book_id,
         v_section ->> 'key',
         COALESCE(v_section ->> 'heading', ''),
         COALESCE(((v_section ->> 'level')::numeric)::integer, 0),
         COALESCE(((v_section ->> 'position')::numeric)::integer, v_section_index),
         COALESCE(v_section ->> 'markdown', ''));
    END LOOP;

    ids := jsonb_set(ids, ARRAY['books', v_key], to_jsonb(v_book_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.apply_document_books(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_books(text, jsonb, jsonb) TO authenticated;

COMMIT;
