-- The apply's places and NPCs steps (#836, spec #708): the two
-- existing kinds with the most references, added to the ordered
-- step list (#824) at the positions the start copy already uses --
-- places 20, NPCs 30 -- without re-creating the apply. Each step
-- reads the prepared document's own list, resolves what it names,
-- and returns the ids map with this kind's keys added.
--
-- Reuse, not a copy: a place and an NPC are written by the shared
-- item write Spec 1 built (#725), through the one creator-only
-- wrapper around both the shared shape check and the shared write
-- -- the hand save (#771) -- so a hand save, the builder's apply
-- and this apply write one item one way and cannot drift. The
-- steps themselves run with the caller's own access (the apply is
-- SECURITY INVOKER, #824), and the shared check and write carry no
-- grants, so the wrapper is how an invoker step reaches them: it
-- re-checks the creator from auth.uid() itself. Items are added,
-- never merged: each place and NPC gets a fresh id, and `hidden`
-- (default true, as the format says) sets its sharing flag.
--
-- A place: its name, its GM details (descriptor, trouble,
-- features), its public and GM-only notes from the prepared note
-- content, and the app values the document alone carries (its
-- location type, icon, custom fields and character bonds). Beyond
-- the shared write it gets its picture list and hex-map background
-- -- each reference a picture key (resolved through the ids map the
-- pictures step at position 10 filled) or `{ "id" }` naming a
-- picture record of this adventure -- each picture's stored file
-- name beside its id, and the hex map's rows, columns, hex size,
-- fit, stroke colour and shown flag. Every place's id is made
-- before anything is written, so a place's parent and a cell's
-- places can name one another by key whatever order the document
-- lists them in; a place can never end up inside itself. Hex map
-- cells are a list naming places by key in the document; the step
-- stores them as the app's rows-of-columns shape with the new
-- place ids, each cell keeping its type and its background colour,
-- and leaves a place with no hex map with no map at all.
--
-- An NPC: its name, rank, voice, pronouns, species and callsign,
-- its GM details (the document's `wants` stored as the goal, plus
-- role, descriptor, disposition, activity, first look and revealed
-- aspect), both notes, its app values (icon, character
-- connections, bonds and bond progress), its picture list the same
-- way, and `lastSeenAt` resolved to a place of this adventure by
-- key through the places step's ids or by `{ "id" }`.
--
-- References that resolve to nothing fail the whole apply, naming
-- the kind, the item's key and the field (23514); a caller who is
-- not the adventure's creator is refused with 42501, the builder's
-- apply codes. Nothing is written by a refused document: the apply
-- is one transaction.
--
-- Grants follow the ticket and #824's steps: SECURITY INVOKER with
-- an empty search path, an explicit caller check spelled out from
-- auth.uid(), execution granted to signed-in users only (the
-- invoker apply calls these steps as the caller), and no other
-- function created here. Direct calls to a step remain gated by
-- the row rules on the tables they write: only the adventure's
-- creator can write its places, NPCs, notes and pictures.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order against a database that already has the
-- apply's step list (#824), the places, NPCs, notes and picture
-- references (#363, #364, #820) and the shared item write (#725,
-- #771); the guards below keep it safe to re-run by hand. Applied
-- migrations are never edited.

BEGIN;

INSERT INTO private.adventure_apply_steps (position, kind, function_name) VALUES
  (20, 'places', 'apply_document_places'),
  (30, 'npcs', 'apply_document_npcs')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

-- Places (#836): one new place per document place, with its GM
-- details, both notes and sharing flag through the shared item
-- write, then its app values, pictures, hex-map background and hex
-- map. Returns the ids map with this kind's keys added. A refusal
-- names places, the place's key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_places(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_items jsonb := document -> 'places';
  v_item jsonb;
  v_ref jsonb;
  v_cell jsonb;
  v_hex jsonb;
  v_app jsonb;
  v_key text;
  v_field text;
  v_parent_key text;
  v_place_id uuid;
  v_parent_id uuid;
  v_target_id uuid;
  v_hidden boolean;
  v_picture_id uuid;
  v_storage_name text;
  v_picture_ids uuid[];
  v_picture_filenames text[];
  v_background_id uuid;
  v_background_filename text;
  v_row_num integer;
  v_col_num integer;
  v_rows integer;
  v_cols integer;
  v_hex_size integer;
  v_fit text;
  v_stroke text;
  v_shown boolean;
  v_type text;
  v_color text;
  v_location_ids jsonb;
  v_cell_value jsonb;
  v_map jsonb;
  v_item_doc jsonb;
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

  ids := jsonb_set(ids, ARRAY['places'], COALESCE(ids -> 'places', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'places: the document places must be an array'
      USING ERRCODE = '23514';
  END IF;

  -- Every place's id is made before anything is written, so a
  -- place's parent and a cell's places can name one another by key
  -- whatever order the document lists them in.
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'places: key is required on every place'
        USING ERRCODE = '23514';
    END IF;
    IF ids -> 'places' ? v_key THEN
      RAISE EXCEPTION 'places "%": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;
    ids := jsonb_set(ids, ARRAY['places', v_key],
      to_jsonb(gen_random_uuid()::text));
  END LOOP;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    v_place_id := (ids -> 'places' ->> v_key)::uuid;

    IF v_item -> 'name' IS NULL
       OR jsonb_typeof(v_item -> 'name') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'name') = '' THEN
      RAISE EXCEPTION 'places "%": name must be text', v_key
        USING ERRCODE = '23514';
    END IF;

    IF v_item -> 'hidden' IS NULL OR jsonb_typeof(v_item -> 'hidden') = 'null' THEN
      v_hidden := true;
    ELSIF jsonb_typeof(v_item -> 'hidden') = 'boolean' THEN
      v_hidden := (v_item ->> 'hidden')::boolean;
    ELSE
      RAISE EXCEPTION 'places "%": hidden must be true or false', v_key
        USING ERRCODE = '23514';
    END IF;

    -- The GM details and the note contents are text where carried;
    -- the shared check refuses anything else it cannot write.
    FOR v_field IN SELECT unnest(ARRAY['descriptor', 'trouble', 'features',
                                       'publicNoteContent', 'gmNoteContent']) LOOP
      IF v_item -> v_field IS NOT NULL
         AND jsonb_typeof(v_item -> v_field) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'places "%": % must be text', v_key, v_field
          USING ERRCODE = '23514';
      END IF;
    END LOOP;

    v_app := v_item -> 'app';
    IF v_app IS NOT NULL AND jsonb_typeof(v_app) = 'null' THEN
      v_app := NULL;
    END IF;
    IF v_app IS NOT NULL AND jsonb_typeof(v_app) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'places "%": app must be an object', v_key
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_app -> 'type') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'places "%": app type must be text', v_key
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_app -> 'icon') NOT IN ('object', 'null') THEN
      RAISE EXCEPTION 'places "%": app icon must be an object', v_key
        USING ERRCODE = '23514';
    END IF;
    FOR v_field IN SELECT unnest(ARRAY['fields', 'gmFields', 'characterBonds']) LOOP
      IF v_app -> v_field IS NOT NULL
         AND jsonb_typeof(v_app -> v_field) NOT IN ('object', 'null') THEN
        RAISE EXCEPTION 'places "%": app % must be an object', v_key, v_field
          USING ERRCODE = '23514';
      END IF;
    END LOOP;

    -- The place's pictures and its hex map's background: each
    -- reference a picture key (the ids map the pictures step
    -- filled) or `{ "id" }` naming a picture record of this
    -- adventure. Each picture's stored file name is kept beside its
    -- id, as the app keeps both.
    v_picture_ids := '{}'::uuid[];
    v_picture_filenames := '{}'::text[];
    IF v_item -> 'pictures' IS NOT NULL AND jsonb_typeof(v_item -> 'pictures') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'pictures') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'places "%": pictures must be an array of references', v_key
          USING ERRCODE = '23514';
      END IF;
      FOR v_ref IN SELECT value FROM jsonb_array_elements(v_item -> 'pictures') LOOP
        v_picture_id := NULL;
        IF jsonb_typeof(v_ref) = 'string' THEN
          v_picture_id := (ids -> 'pictures' ->> (v_ref #>> '{}'))::uuid;
        ELSIF jsonb_typeof(v_ref) = 'object'
              AND (v_ref ->> 'id') ~* v_uuid_pattern THEN
          v_picture_id := (v_ref ->> 'id')::uuid;
        END IF;
        v_storage_name := NULL;
        IF v_picture_id IS NOT NULL THEN
          SELECT pic.storage_name INTO v_storage_name
            FROM public.playset_pictures AS pic
           WHERE pic.id = v_picture_id AND pic.playset_id = pid;
        END IF;
        IF v_storage_name IS NULL THEN
          RAISE EXCEPTION 'places "%": pictures reference % does not resolve in this adventure',
            v_key, v_ref
            USING ERRCODE = '23514';
        END IF;
        v_picture_ids := v_picture_ids || v_picture_id;
        v_picture_filenames := v_picture_filenames || v_storage_name;
      END LOOP;
    END IF;

    -- The hex map: its size, fit, stroke colour, shown flag,
    -- background and cells, or nothing at all when the document
    -- carries none.
    v_background_id := NULL;
    v_background_filename := NULL;
    v_rows := NULL;
    v_cols := NULL;
    v_hex_size := NULL;
    v_fit := NULL;
    v_stroke := NULL;
    v_shown := NULL;
    v_map := NULL;
    v_hex := v_item -> 'hexMap';
    IF v_hex IS NOT NULL AND jsonb_typeof(v_hex) <> 'null' THEN
      IF jsonb_typeof(v_hex) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'places "%": hexMap must be an object', v_key
          USING ERRCODE = '23514';
      END IF;
      FOR v_field IN SELECT unnest(ARRAY['rows', 'cols', 'hexSize']) LOOP
        IF v_hex -> v_field IS NOT NULL AND jsonb_typeof(v_hex -> v_field) <> 'null' THEN
          IF jsonb_typeof(v_hex -> v_field) IS DISTINCT FROM 'number'
             OR (v_hex ->> v_field)::numeric <> trunc((v_hex ->> v_field)::numeric)
             OR (v_hex ->> v_field)::numeric < 1 THEN
            RAISE EXCEPTION 'places "%": hexMap.% must be a positive whole number',
              v_key, v_field
              USING ERRCODE = '23514';
          END IF;
        END IF;
      END LOOP;
      v_rows := ((v_hex ->> 'rows')::numeric)::integer;
      v_cols := ((v_hex ->> 'cols')::numeric)::integer;
      v_hex_size := ((v_hex ->> 'hexSize')::numeric)::integer;

      IF v_hex -> 'backgroundFit' IS NOT NULL AND jsonb_typeof(v_hex -> 'backgroundFit') <> 'null' THEN
        IF jsonb_typeof(v_hex -> 'backgroundFit') IS DISTINCT FROM 'string'
           OR (v_hex ->> 'backgroundFit') NOT IN ('contain', 'cover') THEN
          RAISE EXCEPTION 'places "%": hexMap.backgroundFit must be contain or cover', v_key
            USING ERRCODE = '23514';
        END IF;
        v_fit := v_hex ->> 'backgroundFit';
      END IF;
      IF v_hex -> 'strokeColor' IS NOT NULL AND jsonb_typeof(v_hex -> 'strokeColor') <> 'null' THEN
        IF jsonb_typeof(v_hex -> 'strokeColor') IS DISTINCT FROM 'string'
           OR (v_hex ->> 'strokeColor') NOT IN ('light', 'dark') THEN
          RAISE EXCEPTION 'places "%": hexMap.strokeColor must be light or dark', v_key
            USING ERRCODE = '23514';
        END IF;
        v_stroke := v_hex ->> 'strokeColor';
      END IF;
      IF v_hex -> 'shown' IS NOT NULL AND jsonb_typeof(v_hex -> 'shown') <> 'null' THEN
        IF jsonb_typeof(v_hex -> 'shown') IS DISTINCT FROM 'boolean' THEN
          RAISE EXCEPTION 'places "%": hexMap.shown must be true or false', v_key
            USING ERRCODE = '23514';
        END IF;
        v_shown := (v_hex ->> 'shown')::boolean;
      END IF;

      IF v_hex -> 'background' IS NOT NULL AND jsonb_typeof(v_hex -> 'background') <> 'null' THEN
        v_ref := v_hex -> 'background';
        v_picture_id := NULL;
        IF jsonb_typeof(v_ref) = 'string' THEN
          v_picture_id := (ids -> 'pictures' ->> (v_ref #>> '{}'))::uuid;
        ELSIF jsonb_typeof(v_ref) = 'object'
              AND (v_ref ->> 'id') ~* v_uuid_pattern THEN
          v_picture_id := (v_ref ->> 'id')::uuid;
        END IF;
        IF v_picture_id IS NOT NULL THEN
          SELECT pic.storage_name INTO v_background_filename
            FROM public.playset_pictures AS pic
           WHERE pic.id = v_picture_id AND pic.playset_id = pid;
        END IF;
        IF v_background_filename IS NULL THEN
          RAISE EXCEPTION 'places "%": hexMap.background reference % does not resolve in this adventure',
            v_key, v_ref
            USING ERRCODE = '23514';
        END IF;
        v_background_id := v_picture_id;
      END IF;

      -- The cells: the document's list becomes the app's stored
      -- rows of columns, each cell keeping its type and colour, its
      -- places named by key and stored as the new place ids.
      v_map := '{}'::jsonb;
      IF v_hex -> 'cells' IS NOT NULL AND jsonb_typeof(v_hex -> 'cells') <> 'null' THEN
        IF jsonb_typeof(v_hex -> 'cells') IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'places "%": hexMap.cells must be an array', v_key
            USING ERRCODE = '23514';
        END IF;
        FOR v_cell IN SELECT value FROM jsonb_array_elements(v_hex -> 'cells') LOOP
          IF jsonb_typeof(v_cell) IS DISTINCT FROM 'object'
             OR jsonb_typeof(v_cell -> 'row') IS DISTINCT FROM 'number'
             OR jsonb_typeof(v_cell -> 'col') IS DISTINCT FROM 'number'
             OR (v_cell ->> 'row')::numeric <> trunc((v_cell ->> 'row')::numeric)
             OR (v_cell ->> 'col')::numeric <> trunc((v_cell ->> 'col')::numeric)
             OR (v_cell ->> 'row')::numeric < 0
             OR (v_cell ->> 'col')::numeric < 0 THEN
            RAISE EXCEPTION 'places "%": hexMap.cells each need a whole-number row and col', v_key
              USING ERRCODE = '23514';
          END IF;
          v_row_num := ((v_cell ->> 'row')::numeric)::integer;
          v_col_num := ((v_cell ->> 'col')::numeric)::integer;
          IF v_cell -> 'type' IS NOT NULL AND jsonb_typeof(v_cell -> 'type') <> 'null' THEN
            IF jsonb_typeof(v_cell -> 'type') IS DISTINCT FROM 'string' THEN
              RAISE EXCEPTION 'places "%": hexMap.cells type must be text', v_key
                USING ERRCODE = '23514';
            END IF;
            v_type := v_cell ->> 'type';
          ELSE
            v_type := NULL;
          END IF;
          IF v_cell -> 'color' IS NOT NULL AND jsonb_typeof(v_cell -> 'color') <> 'null' THEN
            IF jsonb_typeof(v_cell -> 'color') IS DISTINCT FROM 'string' THEN
              RAISE EXCEPTION 'places "%": hexMap.cells color must be text', v_key
                USING ERRCODE = '23514';
            END IF;
            v_color := v_cell ->> 'color';
          ELSE
            v_color := NULL;
          END IF;

          v_location_ids := '[]'::jsonb;
          IF v_cell -> 'places' IS NOT NULL AND jsonb_typeof(v_cell -> 'places') <> 'null' THEN
            IF jsonb_typeof(v_cell -> 'places') IS DISTINCT FROM 'array' THEN
              RAISE EXCEPTION 'places "%": hexMap.cells places must be an array of references', v_key
                USING ERRCODE = '23514';
            END IF;
            FOR v_ref IN SELECT value FROM jsonb_array_elements(v_cell -> 'places') LOOP
              v_target_id := NULL;
              IF jsonb_typeof(v_ref) = 'string' THEN
                v_target_id := (ids -> 'places' ->> (v_ref #>> '{}'))::uuid;
                IF v_target_id IS NULL THEN
                  RAISE EXCEPTION 'places "%": hexMap.cells names the place "%", which is not in the document',
                    v_key, v_ref #>> '{}'
                    USING ERRCODE = '23514';
                END IF;
              ELSIF jsonb_typeof(v_ref) = 'object'
                    AND (v_ref ->> 'id') ~* v_uuid_pattern THEN
                v_target_id := (v_ref ->> 'id')::uuid;
                IF NOT EXISTS (
                  SELECT 1 FROM jsonb_each_text(ids -> 'places') AS known
                   WHERE known.value = v_target_id::text
                ) AND NOT EXISTS (
                  SELECT 1 FROM public.playset_locations AS l
                   WHERE l.id = v_target_id AND l.playset_id = pid
                ) THEN
                  RAISE EXCEPTION 'places "%": hexMap.cells places reference % does not resolve in this adventure',
                    v_key, v_ref
                    USING ERRCODE = '23514';
                END IF;
              ELSE
                RAISE EXCEPTION 'places "%": hexMap.cells places must each be a place key or an id', v_key
                  USING ERRCODE = '23514';
              END IF;
              v_location_ids := v_location_ids || to_jsonb(v_target_id::text);
            END LOOP;
          END IF;

          v_cell_value := jsonb_strip_nulls(jsonb_build_object(
            'type', v_type,
            'background', CASE WHEN v_color IS NOT NULL
              THEN jsonb_build_object('color', v_color) END,
            'locationIds', CASE WHEN jsonb_array_length(v_location_ids) > 0
              THEN v_location_ids END));
          -- jsonb_set fills the last path step only where every step
          -- before it exists, so the row is made before its cell.
          IF NOT (v_map ? (v_row_num::text)) THEN
            v_map := jsonb_set(v_map, ARRAY[v_row_num::text], '{}'::jsonb);
          END IF;
          v_map := jsonb_set(v_map, ARRAY[v_row_num::text, v_col_num::text],
            v_cell_value);
        END LOOP;
      END IF;
    END IF;

    -- The place itself, its GM details, both notes and its sharing
    -- flag through the shared item write (Spec 1, #725), reached
    -- through the hand save (#771) because the shared check and
    -- write carry no grants and this step runs as the caller.
    v_item_doc := jsonb_build_object(
      'id', v_place_id::text,
      'kind', 'location',
      'name', v_item ->> 'name',
      'sharedWithPlayers', NOT v_hidden,
      'gmDetails', jsonb_strip_nulls(jsonb_build_object(
        'fields', CASE WHEN jsonb_typeof(v_app -> 'gmFields') = 'object'
          THEN v_app -> 'gmFields' END,
        'descriptor', NULLIF(v_item ->> 'descriptor', ''),
        'trouble', NULLIF(v_item ->> 'trouble', ''),
        'locationFeatures', NULLIF(v_item ->> 'features', ''))),
      'notes', jsonb_strip_nulls(jsonb_build_object(
        'publicContent', v_item -> 'publicNoteContent',
        'gmOnlyContent', v_item -> 'gmNoteContent')));

    PERFORM public.save_playset_item(pid::uuid, v_item_doc);

    -- The values the shared write leaves to a place: its app
    -- columns, its pictures and its hex map.
    UPDATE public.playset_locations AS l
       SET type = v_app ->> 'type',
           icon = CASE WHEN jsonb_typeof(v_app -> 'icon') = 'object'
             THEN v_app -> 'icon' END,
           fields = CASE WHEN jsonb_typeof(v_app -> 'fields') = 'object'
             THEN v_app -> 'fields' END,
           character_bonds = CASE WHEN jsonb_typeof(v_app -> 'characterBonds') = 'object'
             THEN v_app -> 'characterBonds' ELSE '{}'::jsonb END,
           picture_ids = v_picture_ids,
           image_filenames = v_picture_filenames,
           map = v_map,
           map_rows = v_rows,
           map_cols = v_cols,
           map_hex_size = v_hex_size,
           map_background_picture_id = v_background_id,
           map_background_image_filename = v_background_filename,
           map_background_image_fit = v_fit,
           map_stroke_color = v_stroke,
           show_map = v_shown
     WHERE l.id = v_place_id AND l.playset_id = pid;
  END LOOP;

  -- Parents resolve once every place exists, so a place can name one
  -- the document lists after it and no place is inserted before its
  -- own parent: a place key in the document, or `{ "id" }` naming a
  -- place of this adventure -- never the place itself.
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    v_place_id := (ids -> 'places' ->> v_key)::uuid;
    IF v_item -> 'parent' IS NULL OR jsonb_typeof(v_item -> 'parent') = 'null' THEN
      CONTINUE;
    END IF;

    v_parent_id := NULL;
    v_parent_key := NULL;
    IF jsonb_typeof(v_item -> 'parent') = 'string' THEN
      v_parent_key := v_item ->> 'parent';
      v_parent_id := (ids -> 'places' ->> v_parent_key)::uuid;
      IF v_parent_id IS NULL THEN
        RAISE EXCEPTION 'places "%": parent names the place "%", which is not in the document',
          v_key, v_parent_key
          USING ERRCODE = '23514';
      END IF;
    ELSIF jsonb_typeof(v_item -> 'parent') = 'object'
          AND (v_item -> 'parent' ->> 'id') ~* v_uuid_pattern THEN
      v_parent_id := (v_item -> 'parent' ->> 'id')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM jsonb_each_text(ids -> 'places') AS known
         WHERE known.value = v_parent_id::text
      ) AND NOT EXISTS (
        SELECT 1 FROM public.playset_locations AS l
         WHERE l.id = v_parent_id AND l.playset_id = pid
      ) THEN
        RAISE EXCEPTION 'places "%": parent does not resolve in this adventure', v_key
          USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'places "%": parent must be a place key or an id', v_key
        USING ERRCODE = '23514';
    END IF;
    IF v_parent_id = v_place_id THEN
      RAISE EXCEPTION 'places "%": a place cannot sit inside itself', v_key
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.playset_locations AS l
       SET parent_location_id = v_parent_id
     WHERE l.id = v_place_id AND l.playset_id = pid;
  END LOOP;

  RETURN ids;
END;
$$;

-- NPCs (#836): one new NPC per document NPC, with its rank, voice,
-- GM details, both notes and sharing flag through the shared item
-- write, then its pronouns, species, callsign, last-seen place, app
-- values and pictures. Returns the ids map with this kind's keys
-- added. A refusal names npcs, the NPC's key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_npcs(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_items jsonb := document -> 'npcs';
  v_item jsonb;
  v_ref jsonb;
  v_app jsonb;
  v_key text;
  v_field text;
  v_npc_id uuid;
  v_place_id uuid;
  v_hidden boolean;
  v_picture_id uuid;
  v_storage_name text;
  v_picture_ids uuid[];
  v_picture_filenames text[];
  v_item_doc jsonb;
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

  ids := jsonb_set(ids, ARRAY['npcs'], COALESCE(ids -> 'npcs', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'npcs: the document npcs must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'npcs: key is required on every npc'
        USING ERRCODE = '23514';
    END IF;
    IF ids -> 'npcs' ? v_key THEN
      RAISE EXCEPTION 'npcs "%": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;

    IF v_item -> 'name' IS NULL
       OR jsonb_typeof(v_item -> 'name') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'name') = '' THEN
      RAISE EXCEPTION 'npcs "%": name must be text', v_key
        USING ERRCODE = '23514';
    END IF;

    IF v_item -> 'hidden' IS NULL OR jsonb_typeof(v_item -> 'hidden') = 'null' THEN
      v_hidden := true;
    ELSIF jsonb_typeof(v_item -> 'hidden') = 'boolean' THEN
      v_hidden := (v_item ->> 'hidden')::boolean;
    ELSE
      RAISE EXCEPTION 'npcs "%": hidden must be true or false', v_key
        USING ERRCODE = '23514';
    END IF;

    -- Every text field the document carries for an NPC is text
    -- where it appears; the shared check refuses a rank it does not
    -- know.
    FOR v_field IN SELECT unnest(ARRAY['rank', 'voice', 'pronouns', 'species',
                                       'callsign', 'role', 'wants', 'descriptor',
                                       'disposition', 'activity', 'firstLook',
                                       'revealedAspect', 'publicNoteContent',
                                       'gmNoteContent']) LOOP
      IF v_item -> v_field IS NOT NULL
         AND jsonb_typeof(v_item -> v_field) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'npcs "%": % must be text', v_key, v_field
          USING ERRCODE = '23514';
      END IF;
    END LOOP;

    v_app := v_item -> 'app';
    IF v_app IS NOT NULL AND jsonb_typeof(v_app) = 'null' THEN
      v_app := NULL;
    END IF;
    IF v_app IS NOT NULL AND jsonb_typeof(v_app) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'npcs "%": app must be an object', v_key
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(v_app -> 'icon') NOT IN ('object', 'null') THEN
      RAISE EXCEPTION 'npcs "%": app icon must be an object', v_key
        USING ERRCODE = '23514';
    END IF;
    FOR v_field IN SELECT unnest(ARRAY['characterConnections', 'characterBonds',
                                       'characterBondProgress']) LOOP
      IF v_app -> v_field IS NOT NULL
         AND jsonb_typeof(v_app -> v_field) NOT IN ('object', 'null') THEN
        RAISE EXCEPTION 'npcs "%": app % must be an object', v_key, v_field
          USING ERRCODE = '23514';
      END IF;
    END LOOP;

    -- The place the NPC was last seen at: a place key, resolved
    -- through the places step's ids the apply has already filled,
    -- or `{ "id" }` naming a place of this adventure.
    v_place_id := NULL;
    IF v_item -> 'lastSeenAt' IS NOT NULL AND jsonb_typeof(v_item -> 'lastSeenAt') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'lastSeenAt') = 'string' THEN
        v_place_id := (ids -> 'places' ->> (v_item ->> 'lastSeenAt'))::uuid;
        IF v_place_id IS NULL THEN
          RAISE EXCEPTION 'npcs "%": lastSeenAt names the place "%", which is not in the document',
            v_key, v_item ->> 'lastSeenAt'
            USING ERRCODE = '23514';
        END IF;
      ELSIF jsonb_typeof(v_item -> 'lastSeenAt') = 'object'
            AND (v_item -> 'lastSeenAt' ->> 'id') ~* v_uuid_pattern THEN
        v_place_id := (v_item -> 'lastSeenAt' ->> 'id')::uuid;
        IF NOT EXISTS (
          SELECT 1 FROM jsonb_each_text(ids -> 'places') AS known
           WHERE known.value = v_place_id::text
        ) AND NOT EXISTS (
          SELECT 1 FROM public.playset_locations AS l
           WHERE l.id = v_place_id AND l.playset_id = pid
        ) THEN
          RAISE EXCEPTION 'npcs "%": lastSeenAt does not resolve in this adventure', v_key
            USING ERRCODE = '23514';
        END IF;
      ELSE
        RAISE EXCEPTION 'npcs "%": lastSeenAt must be a place key or an id', v_key
          USING ERRCODE = '23514';
      END IF;
    END IF;

    -- The NPC's pictures: keys the pictures step mapped to ids, or
    -- `{ "id" }` naming a picture record of this adventure, each
    -- keeping its stored file name beside its id.
    v_picture_ids := '{}'::uuid[];
    v_picture_filenames := '{}'::text[];
    IF v_item -> 'pictures' IS NOT NULL AND jsonb_typeof(v_item -> 'pictures') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'pictures') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'npcs "%": pictures must be an array of references', v_key
          USING ERRCODE = '23514';
      END IF;
      FOR v_ref IN SELECT value FROM jsonb_array_elements(v_item -> 'pictures') LOOP
        v_picture_id := NULL;
        IF jsonb_typeof(v_ref) = 'string' THEN
          v_picture_id := (ids -> 'pictures' ->> (v_ref #>> '{}'))::uuid;
        ELSIF jsonb_typeof(v_ref) = 'object'
              AND (v_ref ->> 'id') ~* v_uuid_pattern THEN
          v_picture_id := (v_ref ->> 'id')::uuid;
        END IF;
        v_storage_name := NULL;
        IF v_picture_id IS NOT NULL THEN
          SELECT pic.storage_name INTO v_storage_name
            FROM public.playset_pictures AS pic
           WHERE pic.id = v_picture_id AND pic.playset_id = pid;
        END IF;
        IF v_storage_name IS NULL THEN
          RAISE EXCEPTION 'npcs "%": pictures reference % does not resolve in this adventure',
            v_key, v_ref
            USING ERRCODE = '23514';
        END IF;
        v_picture_ids := v_picture_ids || v_picture_id;
        v_picture_filenames := v_picture_filenames || v_storage_name;
      END LOOP;
    END IF;

    v_npc_id := gen_random_uuid();

    -- The NPC itself, its GM details, both notes, its rank, voice
    -- and sharing flag through the shared item write (Spec 1,
    -- #725), reached through the hand save (#771) because the
    -- shared check and write carry no grants and this step runs as
    -- the caller. The document's `wants` is the GM details' goal.
    v_item_doc := jsonb_build_object(
      'id', v_npc_id::text,
      'kind', 'npc',
      'name', v_item ->> 'name',
      'rank', CASE WHEN jsonb_typeof(v_item -> 'rank') = 'string'
        THEN v_item ->> 'rank' END,
      'voice', NULLIF(v_item ->> 'voice', ''),
      'sharedWithPlayers', NOT v_hidden,
      'gmDetails', jsonb_strip_nulls(jsonb_build_object(
        'goal', NULLIF(v_item ->> 'wants', ''),
        'role', NULLIF(v_item ->> 'role', ''),
        'descriptor', NULLIF(v_item ->> 'descriptor', ''),
        'disposition', NULLIF(v_item ->> 'disposition', ''),
        'activity', NULLIF(v_item ->> 'activity', ''),
        'firstLook', NULLIF(v_item ->> 'firstLook', ''),
        'revealedAspect', NULLIF(v_item ->> 'revealedAspect', ''))),
      'notes', jsonb_strip_nulls(jsonb_build_object(
        'publicContent', v_item -> 'publicNoteContent',
        'gmOnlyContent', v_item -> 'gmNoteContent')));

    PERFORM public.save_playset_item(pid::uuid, v_item_doc);

    -- The values the shared write leaves to an NPC: its app
    -- columns, the place it was last seen at, and its pictures.
    UPDATE public.playset_npcs AS n
       SET pronouns = NULLIF(v_item ->> 'pronouns', ''),
           species = NULLIF(v_item ->> 'species', ''),
           callsign = NULLIF(v_item ->> 'callsign', ''),
           last_location_id = v_place_id::text,
           icon = CASE WHEN jsonb_typeof(v_app -> 'icon') = 'object'
             THEN v_app -> 'icon' END,
           character_connections = CASE WHEN jsonb_typeof(v_app -> 'characterConnections') = 'object'
             THEN v_app -> 'characterConnections' ELSE '{}'::jsonb END,
           character_bonds = CASE WHEN jsonb_typeof(v_app -> 'characterBonds') = 'object'
             THEN v_app -> 'characterBonds' ELSE '{}'::jsonb END,
           character_bond_progress = CASE WHEN jsonb_typeof(v_app -> 'characterBondProgress') = 'object'
             THEN v_app -> 'characterBondProgress' ELSE '{}'::jsonb END,
           picture_ids = v_picture_ids,
           image_filenames = v_picture_filenames
     WHERE n.id = v_npc_id AND n.playset_id = pid;

    ids := jsonb_set(ids, ARRAY['npcs', v_key], to_jsonb(v_npc_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.apply_document_places(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_places(text, jsonb, jsonb) TO authenticated;

REVOKE EXECUTE ON FUNCTION private.apply_document_npcs(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_npcs(text, jsonb, jsonb) TO authenticated;

COMMIT;
