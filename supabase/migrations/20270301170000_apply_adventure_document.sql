-- One transactional apply writes a staged adventure document
-- (#824, spec #708): the first kinds of the one apply path package
-- import and Spec 3's "Break it down" will share. The apply reads
-- the assembled staging (#823) and does everything in one
-- transaction, deleting its staging when it commits, so a failure
-- anywhere rolls the whole document back and leaves the staging
-- for the browser to discard with one call.
--
-- `apply_adventure_document(adventure id, staging id)` runs with
-- the caller's own access, so only the adventure's creator passes:
-- the creator check is spelled out from auth.uid() (the caller has
-- no reach into the private schema, as #823's functions spell it
-- out), and row rules gate every write below. Header fields
-- present in the document overwrite the adventure's: name,
-- description, introduction, the suggested ruleset (already
-- resolved to an id by the browser), the content filter and
-- "uses setting truths". Then one step per kind runs from the
-- ordered step list (private.adventure_apply_steps), in the same
-- order as the start function's copy steps (#799): pictures 10,
-- places 20, NPCs 30, lore 40, random tables 50, handouts 60,
-- threats 70, chapters 80, scenes 90, books last. This ticket adds
-- the lore and random-table steps; each later kind adds one step
-- function and one list row in its own migration, without
-- re-creating the apply. The apply calls each listed function by
-- its stored name through EXECUTE format(...) with the adventure
-- id, the document and the ids map so far as parameters, never by
-- concatenating values, and each step returns the updated map.
--
-- Items are added, never merged: each gets a fresh id, and the
-- document's `hidden` (lore) or `gmOnly` (tables), defaulting to
-- true where the document leaves them out, sets the row's sharing
-- flag. References resolve to the document's own items through
-- the ids map by key, or, written { "id": "<uuid>" }, to an
-- existing item of the same kind in the same adventure; one that
-- resolves to nothing fails the whole apply. A lore entry's
-- picture references resolve to those pictures' stored filenames
-- (the entry's image_filenames), by key through the document's
-- own picture facts or through the ids map once the pictures step
-- lands (#835), or by { "id" } to an existing picture record of
-- this adventure. Any refusal names the kind, the item's key and
-- the field, with SQLSTATE 23514 (the builder apply's shape code);
-- a caller who is not the creator is refused with 42501.
--
-- Random-table rows are checked with the builder apply's rule:
-- the ranges must cover the die (a d100 when the table sets no
-- die) exactly once, as `checkRanges` checks them in TypeScript
-- (#366). Lore notes are written from the prepared note content
-- (public and GM-only), each with its note row, in the same
-- transaction, as the shared item write writes them (#725).
--
-- Grants follow the ticket: the apply and its step functions are
-- SECURITY INVOKER, granted to signed-in users only, because the
-- invoker apply calls the private steps as the caller. Granting
-- the steps' execution is not enough on its own -- the caller also
-- needs usage on the private schema and read access to the step
-- list to walk it, so this file grants usage on the schema and
-- SELECT on the list (and nothing writable) to signed-in users.
-- The list holds only kind names and positions, which the code
-- already shows. Direct calls to a step remain gated by the row
-- rules on the tables they write: only the adventure's creator
-- can write its lore entries, notes and random tables.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order against a database that already has the
-- playsets, staging, lore, random-table and picture-record
-- tables; the guards below keep it safe to re-run by hand. Applied
-- migrations are never edited.

BEGIN;

CREATE TABLE IF NOT EXISTS private.adventure_apply_steps (
  position integer PRIMARY KEY,
  kind text NOT NULL UNIQUE,
  function_name text NOT NULL UNIQUE
);

INSERT INTO private.adventure_apply_steps (position, kind, function_name) VALUES
  (40, 'lore', 'apply_document_lore'),
  (50, 'tables', 'apply_document_tables')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

REVOKE ALL ON TABLE private.adventure_apply_steps FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT SELECT ON TABLE private.adventure_apply_steps TO authenticated;

-- Lore entries (#824): one new playset_lore row per document entry,
-- with its tags, icon and picture filenames, hidden unless the
-- document says otherwise, and its public and GM-only notes with
-- their prepared contents. Returns the ids map with this kind's
-- keys added. A refusal names lore, the entry's key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_lore(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_items jsonb := document -> 'lore';
  v_item jsonb;
  v_ref jsonb;
  v_key text;
  v_name text;
  v_hidden boolean;
  v_tags text[];
  v_tag jsonb;
  v_icon jsonb;
  v_filenames text[];
  v_picture_id uuid;
  v_filename text;
  v_lore_id uuid;
  v_note_id uuid;
  v_gm_only boolean;
  v_content text;
BEGIN
  ids := jsonb_set(ids, ARRAY['lore'], COALESCE(ids -> 'lore', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'lore: the document lore must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'lore: key is required on every entry'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_item -> 'name') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'name') = '' THEN
      RAISE EXCEPTION 'lore "%s": name must be text', v_key
        USING ERRCODE = '23514';
    END IF;
    v_name := v_item ->> 'name';
    IF ids -> 'lore' ? v_key THEN
      RAISE EXCEPTION 'lore "%s": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;

    IF v_item -> 'hidden' IS NULL OR jsonb_typeof(v_item -> 'hidden') = 'null' THEN
      v_hidden := true;
    ELSIF jsonb_typeof(v_item -> 'hidden') = 'boolean' THEN
      v_hidden := (v_item ->> 'hidden')::boolean;
    ELSE
      RAISE EXCEPTION 'lore "%s": hidden must be true or false', v_key
        USING ERRCODE = '23514';
    END IF;

    v_tags := '{}'::text[];
    IF v_item -> 'tags' IS NOT NULL AND jsonb_typeof(v_item -> 'tags') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'tags') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'lore "%s": tags must be an array of text', v_key
          USING ERRCODE = '23514';
      END IF;
      FOR v_tag IN SELECT value FROM jsonb_array_elements(v_item -> 'tags') LOOP
        IF jsonb_typeof(v_tag) IS DISTINCT FROM 'string' THEN
          RAISE EXCEPTION 'lore "%s": tags must be an array of text', v_key
            USING ERRCODE = '23514';
        END IF;
        v_tags := v_tags || (v_tag #>> '{}');
      END LOOP;
    END IF;

    v_icon := v_item -> 'app' -> 'icon';
    IF v_icon IS NOT NULL AND jsonb_typeof(v_icon) NOT IN ('object', 'null') THEN
      RAISE EXCEPTION 'lore "%s": app icon must be an object', v_key
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_item -> 'publicNoteContent') NOT IN ('string', 'null')
       AND v_item -> 'publicNoteContent' IS NOT NULL THEN
      RAISE EXCEPTION 'lore "%s": publicNoteContent must be text', v_key
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_item -> 'gmNoteContent') NOT IN ('string', 'null')
       AND v_item -> 'gmNoteContent' IS NOT NULL THEN
      RAISE EXCEPTION 'lore "%s": gmNoteContent must be text', v_key
        USING ERRCODE = '23514';
    END IF;

    -- The entry's pictures: each reference resolves to a picture's
    -- stored filename in this adventure, by key through the ids
    -- map or the document's own picture facts, or by { "id" } to
    -- an existing picture record here. One resolving to nothing
    -- fails the whole apply, naming lore, the key and pictures.
    v_filenames := '{}'::text[];
    IF v_item -> 'pictures' IS NOT NULL AND jsonb_typeof(v_item -> 'pictures') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'pictures') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'lore "%s": pictures must be an array of references', v_key
          USING ERRCODE = '23514';
      END IF;
      FOR v_ref IN SELECT value FROM jsonb_array_elements(v_item -> 'pictures') LOOP
        v_filename := NULL;
        IF jsonb_typeof(v_ref) = 'string' THEN
          IF (ids -> 'pictures' ->> (v_ref #>> '{}')) IS NOT NULL THEN
            v_picture_id := (ids -> 'pictures' ->> (v_ref #>> '{}'))::uuid;
            SELECT p.storage_name INTO v_filename
              FROM public.playset_pictures AS p
             WHERE p.id = v_picture_id AND p.playset_id = pid;
          END IF;
          IF v_filename IS NULL THEN
            SELECT pic ->> 'storageName' INTO v_filename
              FROM jsonb_array_elements(COALESCE(document -> 'pictures', '[]'::jsonb)) AS pic
             WHERE pic ->> 'key' = (v_ref #>> '{}');
          END IF;
        ELSIF jsonb_typeof(v_ref) = 'object'
              AND (v_ref ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          SELECT p.storage_name INTO v_filename
            FROM public.playset_pictures AS p
           WHERE p.id = (v_ref ->> 'id')::uuid AND p.playset_id = pid;
        END IF;
        -- A document picture's facts are the creator's own staging,
        -- but its storage name still names a file in this
        -- adventure's own folder or the reference does not resolve
        -- (the picture records' own-folder rule, applied here).
        IF v_filename IS NOT NULL AND NOT (
          starts_with(v_filename, 'playsets/' || pid || '/')
          AND position('/' IN substring(v_filename FROM char_length('playsets/' || pid || '/') + 1)) = 0
        ) THEN
          v_filename := NULL;
        END IF;
        IF v_filename IS NULL THEN
          RAISE EXCEPTION 'lore "%s": pictures reference % does not resolve in this adventure',
            v_key, v_ref
            USING ERRCODE = '23514';
        END IF;
        v_filenames := v_filenames || v_filename;
      END LOOP;
    END IF;

    INSERT INTO public.playset_lore
      (playset_id, name, image_filenames, icon, shared_with_players, tags)
    VALUES
      (pid, v_name, v_filenames, v_icon, NOT v_hidden, v_tags)
    RETURNING id INTO v_lore_id;

    FOR v_gm_only IN SELECT unnest(ARRAY[false, true]) LOOP
      -- The note id is generated here, as the browser's note
      -- creation does, so the insert needs no RETURNING: the notes
      -- table's select rule reads playset_notes itself, which
      -- cannot see the row this statement has just inserted, and a
      -- RETURNING check against it refuses the insert.
      v_note_id := gen_random_uuid();
      INSERT INTO public.playset_notes
        (id, playset_id, lore_id, gm_only)
      VALUES (v_note_id, pid, v_lore_id, v_gm_only);
      v_content := CASE WHEN v_gm_only
        THEN v_item ->> 'gmNoteContent'
        ELSE v_item ->> 'publicNoteContent' END;
      INSERT INTO public.playset_note_contents (note_id, content)
      VALUES (v_note_id, v_content);
    END LOOP;

    ids := jsonb_set(ids, ARRAY['lore', v_key], to_jsonb(v_lore_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

-- Random tables (#824): one new playset_random_tables row per
-- document table, GM-only unless the document says otherwise. The
-- rows must cover the die (the table's die, or a d100) exactly
-- once, as the builder's check requires. Returns the ids map with
-- this kind's keys added. A refusal names tables, the key and the
-- field.
CREATE OR REPLACE FUNCTION private.apply_document_tables(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_items jsonb := document -> 'tables';
  v_item jsonb;
  v_row jsonb;
  v_key text;
  v_die integer;
  v_die_size integer;
  v_gm_only boolean;
  v_expected integer;
  v_table_id uuid;
  v_low integer;
  v_high integer;
  v_range text;
BEGIN
  ids := jsonb_set(ids, ARRAY['tables'], COALESCE(ids -> 'tables', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'tables: the document tables must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'tables: key is required on every table'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_item -> 'name') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'name') = '' THEN
      RAISE EXCEPTION 'tables "%s": name must be text', v_key
        USING ERRCODE = '23514';
    END IF;
    IF ids -> 'tables' ? v_key THEN
      RAISE EXCEPTION 'tables "%s": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;

    IF v_item -> 'die' IS NULL OR jsonb_typeof(v_item -> 'die') = 'null' THEN
      v_die := 100;
      v_die_size := NULL;
    ELSIF jsonb_typeof(v_item -> 'die') IS DISTINCT FROM 'number'
       OR (v_item ->> 'die')::numeric <> trunc((v_item ->> 'die')::numeric)
       OR (v_item ->> 'die')::numeric < 1 THEN
      RAISE EXCEPTION 'tables "%s": die % is not a positive whole number',
        v_key, v_item -> 'die'
        USING ERRCODE = '23514';
    ELSE
      v_die := ((v_item ->> 'die')::numeric)::integer;
      v_die_size := v_die;
    END IF;

    IF v_item -> 'gmOnly' IS NULL OR jsonb_typeof(v_item -> 'gmOnly') = 'null' THEN
      v_gm_only := true;
    ELSIF jsonb_typeof(v_item -> 'gmOnly') = 'boolean' THEN
      v_gm_only := (v_item ->> 'gmOnly')::boolean;
    ELSE
      RAISE EXCEPTION 'tables "%s": gmOnly must be true or false', v_key
        USING ERRCODE = '23514';
    END IF;

    IF jsonb_typeof(v_item -> 'rows') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'tables "%s": rows must be an array', v_key
        USING ERRCODE = '23514';
    END IF;
    FOR v_row IN SELECT value FROM jsonb_array_elements(v_item -> 'rows') LOOP
      IF jsonb_typeof(v_row) IS DISTINCT FROM 'object'
         OR jsonb_typeof(v_row -> 'low') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_row -> 'high') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_row -> 'result') IS DISTINCT FROM 'string'
         OR (v_row ->> 'low')::numeric <> trunc((v_row ->> 'low')::numeric)
         OR (v_row ->> 'high')::numeric <> trunc((v_row ->> 'high')::numeric) THEN
        RAISE EXCEPTION 'tables "%s": rows must each carry a low, a high and result text', v_key
          USING ERRCODE = '23514';
      END IF;
      v_low := ((v_row ->> 'low')::numeric)::integer;
      v_high := ((v_row ->> 'high')::numeric)::integer;
      v_range := CASE WHEN v_low = v_high
        THEN v_low::text ELSE v_low::text || '-' || v_high::text END;
      IF v_low > v_high THEN
        RAISE EXCEPTION 'tables "%s": rows range % starts after it ends', v_key, v_range
          USING ERRCODE = '23514';
      END IF;
      IF v_low < 1 THEN
        RAISE EXCEPTION 'tables "%s": rows range % starts before 1', v_key, v_range
          USING ERRCODE = '23514';
      END IF;
      IF v_high > v_die THEN
        RAISE EXCEPTION 'tables "%s": rows range % runs past the die size %',
          v_key, v_range, v_die
          USING ERRCODE = '23514';
      END IF;
    END LOOP;
    v_expected := 1;
    FOR v_row IN
      SELECT value FROM jsonb_array_elements(v_item -> 'rows') AS value
       ORDER BY (value ->> 'low')::integer, (value ->> 'high')::integer
    LOOP
      v_low := ((v_row ->> 'low')::numeric)::integer;
      v_high := ((v_row ->> 'high')::numeric)::integer;
      v_range := CASE WHEN v_low = v_high
        THEN v_low::text ELSE v_low::text || '-' || v_high::text END;
      IF v_low > v_expected THEN
        RAISE EXCEPTION 'tables "%s": rows gap in ranges: no row covers %',
          v_key,
          CASE WHEN v_expected = v_low - 1
            THEN v_expected::text
            ELSE v_expected::text || '-' || (v_low - 1)::text END
          USING ERRCODE = '23514';
      END IF;
      IF v_low < v_expected THEN
        RAISE EXCEPTION 'tables "%s": rows overlap in ranges: range % overlaps the ranges before it',
          v_key, v_range
          USING ERRCODE = '23514';
      END IF;
      v_expected := v_high + 1;
    END LOOP;
    IF v_expected <= v_die THEN
      RAISE EXCEPTION 'tables "%s": rows gap in ranges: no row covers %',
        v_key,
        CASE WHEN v_expected = v_die
          THEN v_expected::text
          ELSE v_expected::text || '-' || v_die::text END
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.playset_random_tables
      (playset_id, name, shared_with_players, die_size, rows)
    VALUES
      (pid, v_item ->> 'name', NOT v_gm_only, v_die_size, v_item -> 'rows')
    RETURNING id INTO v_table_id;
    ids := jsonb_set(ids, ARRAY['tables', v_key], to_jsonb(v_table_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

-- The one transactional apply: the creator-only caller check, the
-- header overwrite, one step per listed kind in position order,
-- then the staging's deletion -- all in the caller's transaction,
-- so any refusal leaves the adventure and the staging as they
-- were. Returns the counts per kind and the map from each kind's
-- keys to the new ids.
CREATE OR REPLACE FUNCTION public.apply_adventure_document(p_playset_id text, p_staging_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_document jsonb;
  v_header jsonb;
  v_ids jsonb := '{}'::jsonb;
  v_counts jsonb := '{}'::jsonb;
  step record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can apply an adventure document'
      USING ERRCODE = '42501';
  END IF;
  IF p_playset_id IS NULL OR p_playset_id = '' THEN
    RAISE EXCEPTION 'an adventure is needed to apply its document'
      USING ERRCODE = '23514';
  END IF;
  IF p_staging_id IS NULL THEN
    RAISE EXCEPTION 'a staging is needed to apply its document'
      USING ERRCODE = '23514';
  END IF;
  -- The creator check is spelled out here rather than through
  -- private.is_playset_creator: this function runs as the caller,
  -- who reaches the private schema only for the listed steps.
  IF NOT EXISTS (
    SELECT 1 FROM public.playsets AS p
     WHERE p.id = p_playset_id AND p.creator = v_uid
  ) THEN
    RAISE EXCEPTION 'only the adventure creator can apply its document'
      USING ERRCODE = '42501';
  END IF;
  PERFORM p.id FROM public.playsets AS p WHERE p.id = p_playset_id FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1 FROM public.playset_stagings AS part
     WHERE part.staging_id = p_staging_id AND part.playset_id = p_playset_id
  ) THEN
    RAISE EXCEPTION 'adventure: staging does not belong to this adventure'
      USING ERRCODE = '23514';
  END IF;

  v_document := public.staged_document(p_staging_id);
  IF v_document IS NULL THEN
    RAISE EXCEPTION 'adventure: the staged document is missing'
      USING ERRCODE = '23514';
  END IF;

  v_header := v_document -> 'adventure';
  IF jsonb_typeof(v_header) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'adventure: header is required'
      USING ERRCODE = '23514';
  END IF;
  IF v_header -> 'name' IS NOT NULL
     AND jsonb_typeof(v_header -> 'name') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'adventure: name must be text'
      USING ERRCODE = '23514';
  END IF;
  IF v_header -> 'name' IS NOT NULL AND btrim(v_header ->> 'name') = '' THEN
    RAISE EXCEPTION 'adventure: name must not be blank'
      USING ERRCODE = '23514';
  END IF;
  IF v_header -> 'description' IS NOT NULL
     AND jsonb_typeof(v_header -> 'description') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'adventure: description must be text'
      USING ERRCODE = '23514';
  END IF;
  IF v_header -> 'introduction' IS NOT NULL
     AND jsonb_typeof(v_header -> 'introduction') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'adventure: introduction must be text'
      USING ERRCODE = '23514';
  END IF;
  IF v_header -> 'suggestedRuleset' IS NOT NULL
     AND jsonb_typeof(v_header -> 'suggestedRuleset') NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'adventure: suggestedRuleset must be an object'
      USING ERRCODE = '23514';
  END IF;
  IF jsonb_typeof(v_header -> 'suggestedRuleset') = 'object'
     AND (v_header -> 'suggestedRuleset' ->> 'id') IS NULL THEN
    RAISE EXCEPTION 'adventure: suggestedRuleset id is required'
      USING ERRCODE = '23514';
  END IF;
  IF (v_header -> 'suggestedRuleset' ->> 'id') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.rulesets AS r
        WHERE r.id = (v_header -> 'suggestedRuleset' ->> 'id')
     ) THEN
    RAISE EXCEPTION 'adventure: suggestedRuleset id % is not a ruleset here',
      v_header -> 'suggestedRuleset' ->> 'id'
      USING ERRCODE = '23514';
  END IF;
  IF v_header -> 'contentFilter' IS NOT NULL
     AND jsonb_typeof(v_header -> 'contentFilter') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'adventure: contentFilter must be an object'
      USING ERRCODE = '23514';
  END IF;
  IF v_header -> 'useSettingTruths' IS NOT NULL
     AND jsonb_typeof(v_header -> 'useSettingTruths') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'adventure: useSettingTruths must be true or false'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.playsets
     SET name = CASE WHEN v_header -> 'name' IS NOT NULL
               THEN v_header ->> 'name' ELSE name END,
         description = CASE WHEN v_header -> 'description' IS NOT NULL
               THEN v_header ->> 'description' ELSE description END,
         introduction = CASE WHEN v_header -> 'introduction' IS NOT NULL
               THEN v_header ->> 'introduction' ELSE introduction END,
         suggested_ruleset_id = CASE WHEN jsonb_typeof(v_header -> 'suggestedRuleset') = 'object'
               THEN v_header -> 'suggestedRuleset' ->> 'id'
               ELSE suggested_ruleset_id END,
         content_filter = CASE WHEN v_header -> 'contentFilter' IS NOT NULL
               THEN v_header -> 'contentFilter' ELSE content_filter END,
         use_setting_truths = CASE WHEN v_header -> 'useSettingTruths' IS NOT NULL
               THEN (v_header ->> 'useSettingTruths')::boolean
               ELSE use_setting_truths END
   WHERE id = p_playset_id;

  FOR step IN SELECT s.kind, s.function_name FROM private.adventure_apply_steps s
               ORDER BY s.position LOOP
    EXECUTE format('SELECT private.%I($1, $2, $3)', step.function_name)
      INTO v_ids
      USING p_playset_id, v_document, v_ids;
    v_counts := jsonb_set(v_counts, ARRAY[step.kind],
      to_jsonb(jsonb_array_length(COALESCE(v_document -> step.kind, '[]'::jsonb))));
  END LOOP;

  DELETE FROM public.playset_stagings
   WHERE staging_id = p_staging_id;

  RETURN jsonb_build_object('counts', v_counts, 'ids', v_ids);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_adventure_document(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_adventure_document(text, uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION private.apply_document_lore(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_lore(text, jsonb, jsonb) TO authenticated;

REVOKE EXECUTE ON FUNCTION private.apply_document_tables(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_tables(text, jsonb, jsonb) TO authenticated;

COMMIT;
