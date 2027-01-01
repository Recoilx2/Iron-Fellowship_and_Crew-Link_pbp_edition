-- The apply's handouts (position 60) and threats (position 70)
-- steps (#869, spec #708): in the same transaction as every other
-- kind of the one transactional apply (#824), registering
-- themselves in private.adventure_apply_steps without
-- re-creating the apply. Handouts (#816) carry a title, Markdown
-- text, one picture -- a picture key resolved through the
-- pictures step's ids map (#835, position 10, already run), or an
-- existing picture by { "id" } -- and hidden (default true); a
-- handout with neither text nor picture fails. Threats (#817)
-- carry a name, a rank (dangerous by default), what players see
-- (description), menace ticks (0 to 40), a list of pictures
-- resolved the same way, hidden (default true), and their
-- GM-only details row (goal, whenFull, notes).
--
-- Grants follow the ticket and #824's steps: SECURITY INVOKER
-- with an empty search path, an explicit caller check spelled
-- out from auth.uid(), execution granted to signed-in users
-- only (the invoker apply calls these steps as the caller), and
-- refusals with the builder apply's shape code (23514) and the
-- caller code (42501), naming the kind, the item's key and the
-- field -- a handout naming a picture key that does not exist
-- fails naming handouts, its key and picture, with nothing
-- written. Direct calls to a step remain gated by the row rules
-- on the tables they write: only the adventure's creator can
-- write its handouts and threats.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order against a database that already has the
-- apply's step list (#824), the pictures step (#835) and the
-- handout and threat tables (#816, #817); the guards below keep
-- it safe to re-run by hand. Applied migrations are never edited.

BEGIN;

INSERT INTO private.adventure_apply_steps (position, kind, function_name) VALUES
  (60, 'handouts', 'apply_document_handouts'),
  (70, 'threats', 'apply_document_threats')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

-- Handouts (#869): one new playset_handouts row per document
-- handout, hidden unless the document says otherwise, its picture
-- pointing at the new or existing picture record it names.
-- Returns the ids map with this kind's keys added. A refusal
-- names handouts, the handout's key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_handouts(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_items jsonb := document -> 'handouts';
  v_item jsonb;
  v_ref jsonb;
  v_key text;
  v_title text;
  v_text text;
  v_picture_id uuid;
  v_hidden boolean;
  v_handout_id uuid;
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

  ids := jsonb_set(ids, ARRAY['handouts'], COALESCE(ids -> 'handouts', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'handouts: the document handouts must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'handouts: key is required on every handout'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_item -> 'title') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'title') = '' THEN
      RAISE EXCEPTION 'handouts "%": title must be text', v_key
        USING ERRCODE = '23514';
    END IF;
    v_title := v_item ->> 'title';
    IF ids -> 'handouts' ? v_key THEN
      RAISE EXCEPTION 'handouts "%": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;

    IF v_item -> 'text' IS NULL OR jsonb_typeof(v_item -> 'text') = 'null' THEN
      v_text := '';
    ELSIF jsonb_typeof(v_item -> 'text') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'handouts "%": text must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_text := v_item ->> 'text';
    END IF;

    IF v_item -> 'hidden' IS NULL OR jsonb_typeof(v_item -> 'hidden') = 'null' THEN
      v_hidden := true;
    ELSIF jsonb_typeof(v_item -> 'hidden') = 'boolean' THEN
      v_hidden := (v_item ->> 'hidden')::boolean;
    ELSE
      RAISE EXCEPTION 'handouts "%": hidden must be true or false', v_key
        USING ERRCODE = '23514';
    END IF;

    -- The handout's picture: a picture key through the ids map
    -- the pictures step (position 10, already run) built, or an
    -- existing picture record of this adventure by { "id" }. One
    -- resolving to nothing fails the whole apply, naming
    -- handouts, the key and picture.
    v_picture_id := NULL;
    v_ref := v_item -> 'picture';
    IF v_ref IS NOT NULL AND jsonb_typeof(v_ref) <> 'null' THEN
      IF jsonb_typeof(v_ref) = 'string' THEN
        IF (ids -> 'pictures' ->> (v_ref #>> '{}')) IS NOT NULL THEN
          SELECT p.id INTO v_picture_id
            FROM public.playset_pictures AS p
           WHERE p.id = (ids -> 'pictures' ->> (v_ref #>> '{}'))::uuid
             AND p.playset_id = pid;
        END IF;
      ELSIF jsonb_typeof(v_ref) = 'object'
            AND (v_ref ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT p.id INTO v_picture_id
          FROM public.playset_pictures AS p
         WHERE p.id = (v_ref ->> 'id')::uuid AND p.playset_id = pid;
      END IF;
      IF v_picture_id IS NULL THEN
        RAISE EXCEPTION 'handouts "%": picture reference % does not resolve in this adventure',
          v_key, v_ref
          USING ERRCODE = '23514';
      END IF;
    END IF;

    IF char_length(trim(v_text)) = 0 AND v_picture_id IS NULL THEN
      RAISE EXCEPTION 'handouts "%": text or picture is required', v_key
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.playset_handouts
      (playset_id, title, text, picture_id, shared_with_players, sort_order)
    VALUES
      (pid, v_title, v_text, v_picture_id, NOT v_hidden, v_ord)
    RETURNING id INTO v_handout_id;
    v_ord := v_ord + 1;

    ids := jsonb_set(ids, ARRAY['handouts', v_key], to_jsonb(v_handout_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

-- Threats (#869): one new playset_threats row per document
-- threat, hidden unless the document says otherwise, with its
-- picture ids resolved like a handout's picture, and one
-- playset_threat_gm_details row holding goal, whenFull and
-- notes. Returns the ids map with this kind's keys added. A
-- refusal names threats, the threat's key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_threats(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_items jsonb := document -> 'threats';
  v_item jsonb;
  v_ref jsonb;
  v_key text;
  v_name text;
  v_rank text;
  v_description text;
  v_goal text;
  v_when_full text;
  v_notes text;
  v_menace integer;
  v_picture_ids uuid[];
  v_picture_id uuid;
  v_hidden boolean;
  v_threat_id uuid;
  v_ord integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'only a signed-in user can apply an adventure document'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.playsets AS p
     WHERE p.id = pid AND p.creator = v_uid
  ) THEN
    RAISE EXCEPTION 'only the adventure creator can apply its document'
      USING ERRCODE = '42501';
  END IF;

  ids := jsonb_set(ids, ARRAY['threats'], COALESCE(ids -> 'threats', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'threats: the document threats must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'threats: key is required on every threat'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_item -> 'name') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'name') = '' THEN
      RAISE EXCEPTION 'threats "%": name must be text', v_key
        USING ERRCODE = '23514';
    END IF;
    v_name := v_item ->> 'name';
    IF ids -> 'threats' ? v_key THEN
      RAISE EXCEPTION 'threats "%": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;

    IF v_item -> 'rank' IS NULL OR jsonb_typeof(v_item -> 'rank') = 'null' THEN
      v_rank := 'dangerous';
    ELSIF jsonb_typeof(v_item -> 'rank') IS DISTINCT FROM 'string'
       OR (v_item ->> 'rank') NOT IN ('troublesome', 'dangerous', 'formidable', 'extreme', 'epic') THEN
      RAISE EXCEPTION 'threats "%": rank is not a known rank', v_key
        USING ERRCODE = '23514';
    ELSE
      v_rank := v_item ->> 'rank';
    END IF;

    IF v_item -> 'description' IS NULL OR jsonb_typeof(v_item -> 'description') = 'null' THEN
      v_description := '';
    ELSIF jsonb_typeof(v_item -> 'description') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'threats "%": description must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_description := v_item ->> 'description';
    END IF;

    IF v_item -> 'goal' IS NULL OR jsonb_typeof(v_item -> 'goal') = 'null' THEN
      v_goal := '';
    ELSIF jsonb_typeof(v_item -> 'goal') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'threats "%": goal must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_goal := v_item ->> 'goal';
    END IF;

    IF v_item -> 'whenFull' IS NULL OR jsonb_typeof(v_item -> 'whenFull') = 'null' THEN
      v_when_full := '';
    ELSIF jsonb_typeof(v_item -> 'whenFull') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'threats "%": whenFull must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_when_full := v_item ->> 'whenFull';
    END IF;

    IF v_item -> 'notes' IS NULL OR jsonb_typeof(v_item -> 'notes') = 'null' THEN
      v_notes := '';
    ELSIF jsonb_typeof(v_item -> 'notes') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'threats "%": notes must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_notes := v_item ->> 'notes';
    END IF;

    IF v_item -> 'menaceTicks' IS NULL OR jsonb_typeof(v_item -> 'menaceTicks') = 'null' THEN
      v_menace := 0;
    ELSIF jsonb_typeof(v_item -> 'menaceTicks') IS DISTINCT FROM 'number'
       OR (v_item ->> 'menaceTicks')::numeric <> trunc((v_item ->> 'menaceTicks')::numeric)
       OR (v_item ->> 'menaceTicks')::numeric < 0
       OR (v_item ->> 'menaceTicks')::numeric > 40 THEN
      RAISE EXCEPTION 'threats "%": menaceTicks must be a whole number from 0 to 40', v_key
        USING ERRCODE = '23514';
    ELSE
      v_menace := ((v_item ->> 'menaceTicks')::numeric)::integer;
    END IF;

    IF v_item -> 'hidden' IS NULL OR jsonb_typeof(v_item -> 'hidden') = 'null' THEN
      v_hidden := true;
    ELSIF jsonb_typeof(v_item -> 'hidden') = 'boolean' THEN
      v_hidden := (v_item ->> 'hidden')::boolean;
    ELSE
      RAISE EXCEPTION 'threats "%": hidden must be true or false', v_key
        USING ERRCODE = '23514';
    END IF;

    -- The threat's pictures: each reference resolves like a
    -- handout's picture, by key through the ids map or by
    -- { "id" } to an existing picture record of this adventure.
    v_picture_ids := '{}'::uuid[];
    IF v_item -> 'pictures' IS NOT NULL AND jsonb_typeof(v_item -> 'pictures') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'pictures') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'threats "%": pictures must be an array of references', v_key
          USING ERRCODE = '23514';
      END IF;
      FOR v_ref IN SELECT value FROM jsonb_array_elements(v_item -> 'pictures') LOOP
        v_picture_id := NULL;
        IF jsonb_typeof(v_ref) = 'string' THEN
          IF (ids -> 'pictures' ->> (v_ref #>> '{}')) IS NOT NULL THEN
            SELECT p.id INTO v_picture_id
              FROM public.playset_pictures AS p
             WHERE p.id = (ids -> 'pictures' ->> (v_ref #>> '{}'))::uuid
               AND p.playset_id = pid;
          END IF;
        ELSIF jsonb_typeof(v_ref) = 'object'
              AND (v_ref ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          SELECT p.id INTO v_picture_id
            FROM public.playset_pictures AS p
           WHERE p.id = (v_ref ->> 'id')::uuid AND p.playset_id = pid;
        END IF;
        IF v_picture_id IS NULL THEN
          RAISE EXCEPTION 'threats "%": pictures reference % does not resolve in this adventure',
            v_key, v_ref
            USING ERRCODE = '23514';
        END IF;
        v_picture_ids := v_picture_ids || v_picture_id;
      END LOOP;
    END IF;

    INSERT INTO public.playset_threats
      (playset_id, name, rank, menace_ticks, description, picture_ids,
       shared_with_players, sort_order)
    VALUES
      (pid, v_name, v_rank, v_menace, v_description, v_picture_ids,
       NOT v_hidden, v_ord)
    RETURNING id INTO v_threat_id;
    v_ord := v_ord + 1;

    INSERT INTO public.playset_threat_gm_details
      (threat_id, goal, when_full, notes)
    VALUES
      (v_threat_id, v_goal, v_when_full, v_notes);

    ids := jsonb_set(ids, ARRAY['threats', v_key], to_jsonb(v_threat_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.apply_document_handouts(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_handouts(text, jsonb, jsonb) TO authenticated;

REVOKE EXECUTE ON FUNCTION private.apply_document_threats(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_threats(text, jsonb, jsonb) TO authenticated;

COMMIT;
