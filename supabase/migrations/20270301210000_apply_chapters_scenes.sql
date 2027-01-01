-- The apply's chapters (position 80) and scenes (position 90)
-- steps (#870, spec #708): in the same transaction as every other
-- kind of the one transactional apply (#824), registering
-- themselves in private.adventure_apply_steps without re-creating
-- the apply. A chapter (#819) carries its title, its Markdown
-- summary and its story order; each scene nested in it, in story
-- order, carries its title, opening, stakes, intent, the three
-- outcomes (win, lose, skip), its GM notes, its links to the NPCs,
-- places, handouts, threats and pictures it involves, and the
-- source passage it was written from.
--
-- Links: each is a key resolved through the ids map the earlier
-- steps (positions 10 to 70, already run) filled, or an existing
-- item of this adventure written { "id": "<uuid>" } -- the way
-- Spec 3 links an existing NPC or a library picture. A link that
-- resolves to nothing fails the whole apply, naming scenes, the
-- scene's key and the field, with nothing written.
--
-- The passage stores a book key and a section key. A passage that
-- leaves out its book names the document's only book; a document
-- carrying no books at all falls back to the adventure's stored
-- books (#834), and a passage leaving out its book then names the
-- adventure's only stored book. The section is not checked here:
-- the package checks did that, against the document's books or,
-- when it has none, the adventure's stored ones (#809). Books
-- apply in the same transaction after scenes, so a document's own
-- books are still keys at this point, never ids.
--
-- The apply counts each kind from the document's top-level list,
-- and scenes nest inside their chapters rather than standing in a
-- list of their own, so its `scenes` count is always 0: each
-- scene's key and new id come back in the ids map instead.
--
-- Grants follow the ticket and #824's steps: SECURITY INVOKER
-- with an empty search path, an explicit caller check spelled out
-- from auth.uid(), execution granted to signed-in users only (the
-- invoker apply calls these steps as the caller), and refusals
-- with the builder apply's shape code (23514) and the caller code
-- (42501). Direct calls to a step remain gated by the row rules on
-- the tables they write: only the adventure's creator can write
-- its chapters and scenes.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order against a database that already has the
-- apply's step list (#824), the steps that write the kinds scenes
-- link to (#835, #836, #869), the chapter and scene tables (#819)
-- and the stored books (#834); the guards below keep it safe to
-- re-run by hand. Applied migrations are never edited.

BEGIN;

INSERT INTO private.adventure_apply_steps (position, kind, function_name) VALUES
  (80, 'chapters', 'apply_document_chapters'),
  (90, 'scenes', 'apply_document_scenes')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

-- Chapters (#870): one new playset_chapters row per document
-- chapter, its title, summary and story order kept, added in the
-- order the document lists them. Returns the ids map with this
-- kind's keys added, so the scenes step can hang each scene off
-- its chapter's new id. A refusal names chapters, the chapter's
-- key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_chapters(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_items jsonb := document -> 'chapters';
  v_item jsonb;
  v_key text;
  v_field text;
  v_chapter_id uuid;
  v_ord integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can apply an adventure document'
      USING ERRCODE = '42501';
  END IF;
  -- The creator check is spelled out here rather than through a
  -- private helper: this step runs as the caller, who is the
  -- adventure's creator whenever the apply admits them.
  IF NOT EXISTS (
    SELECT 1 FROM public.playsets AS p
     WHERE p.id = pid AND p.creator = v_uid
  ) THEN
    RAISE EXCEPTION 'only the adventure creator can apply its document'
      USING ERRCODE = '42501';
  END IF;

  ids := jsonb_set(ids, ARRAY['chapters'], COALESCE(ids -> 'chapters', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'chapters: the document chapters must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'chapters: key is required on every chapter'
        USING ERRCODE = '23514';
    END IF;
    IF ids -> 'chapters' ? v_key THEN
      RAISE EXCEPTION 'chapters "%": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;

    FOR v_field IN SELECT unnest(ARRAY['title', 'summary']) LOOP
      IF v_item -> v_field IS NOT NULL
         AND jsonb_typeof(v_item -> v_field) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'chapters "%": % must be text', v_key, v_field
          USING ERRCODE = '23514';
      END IF;
    END LOOP;

    -- A chapter's scenes are the scenes step's list, nested here in
    -- story order; this step only refuses a list that is not one.
    IF v_item -> 'scenes' IS NOT NULL
       AND jsonb_typeof(v_item -> 'scenes') NOT IN ('array', 'null') THEN
      RAISE EXCEPTION 'chapters "%": scenes must be an array', v_key
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.playset_chapters
      (playset_id, title, summary, sort_order)
    VALUES
      (pid, COALESCE(v_item ->> 'title', ''), COALESCE(v_item ->> 'summary', ''), v_ord)
    RETURNING id INTO v_chapter_id;
    v_ord := v_ord + 1;

    ids := jsonb_set(ids, ARRAY['chapters', v_key], to_jsonb(v_chapter_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

-- Scenes (#870): one new playset_scenes row per scene of every
-- document chapter, hung off its chapter's new id and numbered in
-- story order inside it. Every Markdown field, the three outcomes,
-- the five link lists (each reference a key through the ids map or
-- an existing item of this adventure by id) and the passage's book
-- and section are written. Returns the ids map with this kind's
-- keys added. A refusal names scenes, the scene's key and the
-- field.
CREATE OR REPLACE FUNCTION private.apply_document_scenes(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_chapters jsonb := document -> 'chapters';
  v_books jsonb := document -> 'books';
  v_chapter jsonb;
  v_items jsonb;
  v_item jsonb;
  v_ref jsonb;
  v_passage jsonb;
  v_chapter_key text;
  v_chapter_id uuid;
  v_key text;
  v_field text;
  v_kind text;
  v_scene_id uuid;
  v_target_id uuid;
  v_links uuid[];
  v_npc_ids uuid[];
  v_place_ids uuid[];
  v_handout_ids uuid[];
  v_threat_ids uuid[];
  v_picture_ids uuid[];
  v_passage_book text;
  v_passage_section text;
  v_stored_books integer;
  v_ord integer;
  v_uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can apply an adventure document'
      USING ERRCODE = '42501';
  END IF;
  -- The creator check is spelled out here rather than through a
  -- private helper: this step runs as the caller, who is the
  -- adventure's creator whenever the apply admits them.
  IF NOT EXISTS (
    SELECT 1 FROM public.playsets AS p
     WHERE p.id = pid AND p.creator = v_uid
  ) THEN
    RAISE EXCEPTION 'only the adventure creator can apply its document'
      USING ERRCODE = '42501';
  END IF;

  ids := jsonb_set(ids, ARRAY['scenes'], COALESCE(ids -> 'scenes', '{}'::jsonb));
  IF v_chapters IS NULL OR jsonb_typeof(v_chapters) = 'null' THEN
    v_chapters := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_chapters) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'scenes: the document chapters must be an array'
      USING ERRCODE = '23514';
  END IF;
  -- The document's books are its own list of keys and titles, as
  -- the staging assembles them; a passage falls back to the
  -- adventure's stored books only when it carries none.
  IF v_books IS NULL OR jsonb_typeof(v_books) IS DISTINCT FROM 'array' THEN
    v_books := '[]'::jsonb;
  END IF;

  FOR v_chapter IN SELECT value FROM jsonb_array_elements(v_chapters) LOOP
    v_chapter_key := v_chapter ->> 'key';
    -- The chapters step (position 80, already run) made this
    -- chapter's row and put its new id in the ids map.
    v_chapter_id := (ids -> 'chapters' ->> v_chapter_key)::uuid;
    IF v_chapter_id IS NULL THEN
      RAISE EXCEPTION 'scenes: chapter "%" is not in the document', v_chapter_key
        USING ERRCODE = '23514';
    END IF;

    v_items := v_chapter -> 'scenes';
    IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
      v_items := '[]'::jsonb;
    END IF;
    IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'chapters "%": scenes must be an array', v_chapter_key
        USING ERRCODE = '23514';
    END IF;

    v_ord := 0;
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
      v_key := v_item ->> 'key';
      IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
         OR v_key IS NULL OR btrim(v_key) = '' THEN
        RAISE EXCEPTION 'scenes: key is required on every scene'
          USING ERRCODE = '23514';
      END IF;
      -- Scene keys are unique across the whole document, not just
      -- its chapter: every scene's id lands in the one ids map.
      IF ids -> 'scenes' ? v_key THEN
        RAISE EXCEPTION 'scenes "%": key is named twice in the document', v_key
          USING ERRCODE = '23514';
      END IF;

      FOR v_field IN SELECT unnest(ARRAY['title', 'opening', 'stakes',
                                         'intent', 'notes']) LOOP
        IF v_item -> v_field IS NOT NULL
           AND jsonb_typeof(v_item -> v_field) NOT IN ('string', 'null') THEN
          RAISE EXCEPTION 'scenes "%": % must be text', v_key, v_field
            USING ERRCODE = '23514';
        END IF;
      END LOOP;

      -- What follows each way the scene can turn out.
      IF v_item -> 'outcomes' IS NOT NULL
         AND jsonb_typeof(v_item -> 'outcomes') <> 'null' THEN
        IF jsonb_typeof(v_item -> 'outcomes') IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'scenes "%": outcomes must be an object', v_key
            USING ERRCODE = '23514';
        END IF;
        FOR v_field IN SELECT unnest(ARRAY['win', 'lose', 'skip']) LOOP
          IF v_item -> 'outcomes' -> v_field IS NOT NULL
             AND jsonb_typeof(v_item -> 'outcomes' -> v_field) NOT IN ('string', 'null') THEN
            RAISE EXCEPTION 'scenes "%": outcomes.% must be text', v_key, v_field
              USING ERRCODE = '23514';
          END IF;
        END LOOP;
      END IF;

      -- The scene's links, kept in document order per kind: each a
      -- key the earlier steps' ids map resolved, or an existing
      -- item of this adventure named by { "id" }. One resolving to
      -- nothing fails the whole apply, naming scenes, the key and
      -- the field.
      v_npc_ids := '{}'::uuid[];
      v_place_ids := '{}'::uuid[];
      v_handout_ids := '{}'::uuid[];
      v_threat_ids := '{}'::uuid[];
      v_picture_ids := '{}'::uuid[];
      FOR v_kind IN SELECT unnest(ARRAY['npcs', 'places', 'handouts',
                                        'threats', 'pictures']) LOOP
        v_links := '{}'::uuid[];
        IF v_item -> v_kind IS NOT NULL
           AND jsonb_typeof(v_item -> v_kind) <> 'null' THEN
          IF jsonb_typeof(v_item -> v_kind) IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'scenes "%": % must be an array of references', v_key, v_kind
              USING ERRCODE = '23514';
          END IF;
          FOR v_ref IN SELECT value FROM jsonb_array_elements(v_item -> v_kind) LOOP
            v_target_id := NULL;
            IF jsonb_typeof(v_ref) = 'string' THEN
              v_target_id := (ids -> v_kind ->> (v_ref #>> '{}'))::uuid;
            ELSIF jsonb_typeof(v_ref) = 'object'
                  AND (v_ref ->> 'id') ~* v_uuid_pattern THEN
              v_target_id := (v_ref ->> 'id')::uuid;
            END IF;
            -- The target must be an item of this adventure, whether
            -- the document named it by key or by an existing id: an
            -- id of another adventure does not resolve here.
            IF v_target_id IS NOT NULL AND NOT (
              EXISTS (
                SELECT 1 FROM jsonb_each_text(ids -> v_kind) AS known
                 WHERE known.value = v_target_id::text
              )
              OR (v_kind = 'npcs' AND EXISTS (
                SELECT 1 FROM public.playset_npcs AS t
                 WHERE t.id = v_target_id AND t.playset_id = pid))
              OR (v_kind = 'places' AND EXISTS (
                SELECT 1 FROM public.playset_locations AS t
                 WHERE t.id = v_target_id AND t.playset_id = pid))
              OR (v_kind = 'handouts' AND EXISTS (
                SELECT 1 FROM public.playset_handouts AS t
                 WHERE t.id = v_target_id AND t.playset_id = pid))
              OR (v_kind = 'threats' AND EXISTS (
                SELECT 1 FROM public.playset_threats AS t
                 WHERE t.id = v_target_id AND t.playset_id = pid))
              OR (v_kind = 'pictures' AND EXISTS (
                SELECT 1 FROM public.playset_pictures AS t
                 WHERE t.id = v_target_id AND t.playset_id = pid))
            ) THEN
              v_target_id := NULL;
            END IF;
            IF v_target_id IS NULL THEN
              RAISE EXCEPTION 'scenes "%": % reference % does not resolve in this adventure',
                v_key, v_kind, v_ref
                USING ERRCODE = '23514';
            END IF;
            v_links := v_links || v_target_id;
          END LOOP;
        END IF;
        CASE v_kind
          WHEN 'npcs' THEN v_npc_ids := v_links;
          WHEN 'places' THEN v_place_ids := v_links;
          WHEN 'handouts' THEN v_handout_ids := v_links;
          WHEN 'threats' THEN v_threat_ids := v_links;
          ELSE v_picture_ids := v_links;
        END CASE;
      END LOOP;

      -- The passage: its section kept as the document keys it, and
      -- its book the one the document names, or the only book the
      -- passage could mean -- the document's own only book, or the
      -- adventure's only stored book when the document has none.
      v_passage_book := NULL;
      v_passage_section := NULL;
      IF v_item -> 'passage' IS NOT NULL
         AND jsonb_typeof(v_item -> 'passage') <> 'null' THEN
        v_passage := v_item -> 'passage';
        IF jsonb_typeof(v_passage) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'scenes "%": passage must be an object', v_key
            USING ERRCODE = '23514';
        END IF;
        IF jsonb_typeof(v_passage -> 'section') IS DISTINCT FROM 'string'
           OR btrim(v_passage ->> 'section') = '' THEN
          RAISE EXCEPTION 'scenes "%": passage section must be text', v_key
            USING ERRCODE = '23514';
        END IF;
        v_passage_section := v_passage ->> 'section';

        IF v_passage -> 'book' IS NOT NULL
           AND jsonb_typeof(v_passage -> 'book') <> 'null' THEN
          IF jsonb_typeof(v_passage -> 'book') IS DISTINCT FROM 'string'
             OR btrim(v_passage ->> 'book') = '' THEN
            RAISE EXCEPTION 'scenes "%": passage book must be a book key', v_key
              USING ERRCODE = '23514';
          END IF;
          v_passage_book := v_passage ->> 'book';
        ELSIF jsonb_array_length(v_books) = 1 THEN
          v_passage_book := v_books -> 0 ->> 'key';
        ELSIF jsonb_array_length(v_books) = 0 THEN
          SELECT count(*) INTO v_stored_books
            FROM public.playset_books AS b
           WHERE b.playset_id = pid;
          IF v_stored_books = 1 THEN
            SELECT b.key INTO v_passage_book
              FROM public.playset_books AS b
             WHERE b.playset_id = pid;
          END IF;
        END IF;
        IF v_passage_book IS NULL THEN
          RAISE EXCEPTION 'scenes "%": passage names no book, and the adventure has no single book for its section',
            v_key
            USING ERRCODE = '23514';
        END IF;
        -- The book must be one something here has: one of the
        -- document's own books, which apply after scenes in this
        -- same transaction, or a book already stored in this
        -- adventure. One naming nothing fails the whole apply.
        IF NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(v_books) AS b
           WHERE b ->> 'key' = v_passage_book
        ) AND NOT EXISTS (
          SELECT 1 FROM public.playset_books AS b
           WHERE b.playset_id = pid AND b.key = v_passage_book
        ) THEN
          RAISE EXCEPTION 'scenes "%": passage book "%" does not resolve in this adventure',
            v_key, v_passage_book
            USING ERRCODE = '23514';
        END IF;
      END IF;

      INSERT INTO public.playset_scenes
        (playset_id, chapter_id, sort_order, title, opening, stakes,
         intent, win_outcome, lose_outcome, skip_outcome, notes,
         npc_ids, place_ids, handout_ids, threat_ids, picture_ids,
         passage_book, passage_section)
      VALUES
        (pid, v_chapter_id, v_ord,
         COALESCE(v_item ->> 'title', ''),
         COALESCE(v_item ->> 'opening', ''),
         COALESCE(v_item ->> 'stakes', ''),
         COALESCE(v_item ->> 'intent', ''),
         COALESCE(v_item -> 'outcomes' ->> 'win', ''),
         COALESCE(v_item -> 'outcomes' ->> 'lose', ''),
         COALESCE(v_item -> 'outcomes' ->> 'skip', ''),
         COALESCE(v_item ->> 'notes', ''),
         v_npc_ids, v_place_ids, v_handout_ids, v_threat_ids, v_picture_ids,
         v_passage_book, v_passage_section)
      RETURNING id INTO v_scene_id;
      v_ord := v_ord + 1;

      ids := jsonb_set(ids, ARRAY['scenes', v_key], to_jsonb(v_scene_id::text));
    END LOOP;
  END LOOP;

  RETURN ids;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.apply_document_chapters(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_chapters(text, jsonb, jsonb) TO authenticated;

REVOKE EXECUTE ON FUNCTION private.apply_document_scenes(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_scenes(text, jsonb, jsonb) TO authenticated;

COMMIT;
