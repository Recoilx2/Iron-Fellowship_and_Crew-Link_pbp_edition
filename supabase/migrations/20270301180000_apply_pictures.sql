-- The apply's pictures step (#835, spec #708): pictures are
-- uploaded to storage one file per request first (the upload
-- module, #815) and this step, at position 10 -- first, so later
-- steps can reference pictures by key -- adds their
-- playset_pictures records (#813) in the same transaction as
-- every other kind of the one transactional apply (#824),
-- registering itself in private.adventure_apply_steps without
-- re-creating the apply. Each document picture item carries its
-- stored file facts (storage and preview names, digest, type,
-- size, width, height, original file name and package path)
-- plus caption, tags, kind and hidden (default true), and the
-- ids map gains each picture key's record id.
--
-- A picture record must name files already in that adventure's
-- folder (playsets/<adventure id>/), file and preview both: the
-- step runs SECURITY INVOKER, so the storage check reads
-- storage.objects as the caller, whose picture-library read
-- rule (#832) covers their own folder -- a file in another
-- adventure's folder is invisible to them and fails, naming the
-- picture's key and file, and the whole apply rolls back. A
-- picture whose digest the adventure already holds maps its key
-- to the existing record instead of adding a second one (a file
-- listed twice is stored once, and re-dropping a folder adds
-- nothing).
--
-- Grants follow the ticket and #824's steps: SECURITY INVOKER
-- with an empty search path, an explicit caller check spelled
-- out from auth.uid(), execution granted to signed-in users
-- only (the invoker apply calls this step as the caller), and
-- refusals with the builder apply's shape code (23514) and the
-- caller code (42501). Direct calls to the step remain gated by
-- the row rules on playset_pictures: only the adventure's
-- creator can write its picture records.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order against a database that already has the
-- apply's step list (#824), the picture records (#813) and the
-- picture-library bucket rules (#832); the guards below keep it
-- safe to re-run by hand. Applied migrations are never edited.

BEGIN;

INSERT INTO private.adventure_apply_steps (position, kind, function_name) VALUES
  (10, 'pictures', 'apply_document_pictures')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

-- Pictures (#835): one new playset_pictures row per document
-- picture, hidden unless the document says otherwise, naming
-- the file and preview already uploaded into this adventure's
-- folder. Returns the ids map with this kind's keys added. A
-- refusal names pictures, the picture's key and the field.
CREATE OR REPLACE FUNCTION private.apply_document_pictures(pid text, document jsonb, ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_items jsonb := document -> 'pictures';
  v_item jsonb;
  v_tag jsonb;
  v_key text;
  v_storage text;
  v_preview text;
  v_digest text;
  v_mime_type text;
  v_size bigint;
  v_width integer;
  v_height integer;
  v_original_file_name text;
  v_package_path text;
  v_caption text;
  v_tags text[];
  v_kind text;
  v_hidden boolean;
  v_picture_id uuid;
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

  ids := jsonb_set(ids, ARRAY['pictures'], COALESCE(ids -> 'pictures', '{}'::jsonb));
  IF v_items IS NULL OR jsonb_typeof(v_items) = 'null' THEN
    v_items := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'pictures: the document pictures must be an array'
      USING ERRCODE = '23514';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_key := v_item ->> 'key';
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR v_key IS NULL OR btrim(v_key) = '' THEN
      RAISE EXCEPTION 'pictures: key is required on every picture'
        USING ERRCODE = '23514';
    END IF;
    IF ids -> 'pictures' ? v_key THEN
      RAISE EXCEPTION 'pictures "%": key is named twice in the document', v_key
        USING ERRCODE = '23514';
    END IF;

    IF jsonb_typeof(v_item -> 'storageName') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'storageName') = '' THEN
      RAISE EXCEPTION 'pictures "%": file is required', v_key
        USING ERRCODE = '23514';
    END IF;
    v_storage := v_item ->> 'storageName';

    IF v_item -> 'previewName' IS NULL
       OR jsonb_typeof(v_item -> 'previewName') = 'null' THEN
      v_preview := NULL;
    ELSIF jsonb_typeof(v_item -> 'previewName') IS DISTINCT FROM 'string'
       OR btrim(v_item ->> 'previewName') = '' THEN
      RAISE EXCEPTION 'pictures "%": previewName must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_preview := v_item ->> 'previewName';
    END IF;

    IF jsonb_typeof(v_item -> 'digest') IS DISTINCT FROM 'string'
       OR (v_item ->> 'digest') !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'pictures "%": digest must be a SHA-256 hex digest', v_key
        USING ERRCODE = '23514';
    END IF;
    v_digest := v_item ->> 'digest';

    IF v_item -> 'mimeType' IS NULL
       OR jsonb_typeof(v_item -> 'mimeType') = 'null' THEN
      v_mime_type := '';
    ELSIF jsonb_typeof(v_item -> 'mimeType') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'pictures "%": mimeType must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_mime_type := v_item ->> 'mimeType';
    END IF;

    IF v_item -> 'sizeBytes' IS NULL
       OR jsonb_typeof(v_item -> 'sizeBytes') = 'null' THEN
      v_size := 0;
    ELSIF jsonb_typeof(v_item -> 'sizeBytes') IS DISTINCT FROM 'number'
       OR (v_item ->> 'sizeBytes')::numeric <> trunc((v_item ->> 'sizeBytes')::numeric)
       OR (v_item ->> 'sizeBytes')::numeric < 0 THEN
      RAISE EXCEPTION 'pictures "%": sizeBytes must be a whole number', v_key
        USING ERRCODE = '23514';
    ELSE
      v_size := ((v_item ->> 'sizeBytes')::numeric)::bigint;
    END IF;

    IF v_item -> 'width' IS NULL
       OR jsonb_typeof(v_item -> 'width') = 'null' THEN
      v_width := NULL;
    ELSIF jsonb_typeof(v_item -> 'width') IS DISTINCT FROM 'number'
       OR (v_item ->> 'width')::numeric <> trunc((v_item ->> 'width')::numeric)
       OR (v_item ->> 'width')::numeric < 0 THEN
      RAISE EXCEPTION 'pictures "%": width must be a whole number', v_key
        USING ERRCODE = '23514';
    ELSE
      v_width := ((v_item ->> 'width')::numeric)::integer;
    END IF;

    IF v_item -> 'height' IS NULL
       OR jsonb_typeof(v_item -> 'height') = 'null' THEN
      v_height := NULL;
    ELSIF jsonb_typeof(v_item -> 'height') IS DISTINCT FROM 'number'
       OR (v_item ->> 'height')::numeric <> trunc((v_item ->> 'height')::numeric)
       OR (v_item ->> 'height')::numeric < 0 THEN
      RAISE EXCEPTION 'pictures "%": height must be a whole number', v_key
        USING ERRCODE = '23514';
    ELSE
      v_height := ((v_item ->> 'height')::numeric)::integer;
    END IF;

    IF v_item -> 'originalFileName' IS NULL
       OR jsonb_typeof(v_item -> 'originalFileName') = 'null' THEN
      v_original_file_name := '';
    ELSIF jsonb_typeof(v_item -> 'originalFileName') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'pictures "%": originalFileName must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_original_file_name := v_item ->> 'originalFileName';
    END IF;

    IF v_item -> 'packagePath' IS NULL
       OR jsonb_typeof(v_item -> 'packagePath') = 'null' THEN
      v_package_path := '';
    ELSIF jsonb_typeof(v_item -> 'packagePath') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'pictures "%": packagePath must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_package_path := v_item ->> 'packagePath';
    END IF;

    IF v_item -> 'caption' IS NULL
       OR jsonb_typeof(v_item -> 'caption') = 'null' THEN
      v_caption := '';
    ELSIF jsonb_typeof(v_item -> 'caption') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'pictures "%": caption must be text', v_key
        USING ERRCODE = '23514';
    ELSE
      v_caption := v_item ->> 'caption';
    END IF;
    IF char_length(v_caption) > 2000 THEN
      RAISE EXCEPTION 'pictures "%": caption is too long', v_key
        USING ERRCODE = '23514';
    END IF;

    v_tags := '{}'::text[];
    IF v_item -> 'tags' IS NOT NULL AND jsonb_typeof(v_item -> 'tags') <> 'null' THEN
      IF jsonb_typeof(v_item -> 'tags') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'pictures "%": tags must be an array of text', v_key
          USING ERRCODE = '23514';
      END IF;
      FOR v_tag IN SELECT value FROM jsonb_array_elements(v_item -> 'tags') LOOP
        IF jsonb_typeof(v_tag) IS DISTINCT FROM 'string' THEN
          RAISE EXCEPTION 'pictures "%": tags must be an array of text', v_key
            USING ERRCODE = '23514';
        END IF;
        v_tags := v_tags || (v_tag #>> '{}');
      END LOOP;
    END IF;

    IF v_item -> 'kind' IS NULL
       OR jsonb_typeof(v_item -> 'kind') = 'null' THEN
      v_kind := 'other';
    ELSIF jsonb_typeof(v_item -> 'kind') IS DISTINCT FROM 'string'
       OR (v_item ->> 'kind') NOT IN ('map', 'portrait', 'handout', 'lore', 'scene', 'other') THEN
      RAISE EXCEPTION 'pictures "%": kind is not a known picture kind', v_key
        USING ERRCODE = '23514';
    ELSE
      v_kind := v_item ->> 'kind';
    END IF;

    IF v_item -> 'hidden' IS NULL OR jsonb_typeof(v_item -> 'hidden') = 'null' THEN
      v_hidden := true;
    ELSIF jsonb_typeof(v_item -> 'hidden') = 'boolean' THEN
      v_hidden := (v_item ->> 'hidden')::boolean;
    ELSE
      RAISE EXCEPTION 'pictures "%": hidden must be true or false', v_key
        USING ERRCODE = '23514';
    END IF;

    -- The file and its preview must already be in storage,
    -- read as the caller: the picture-library read rule covers
    -- the caller's own adventure folder, so a file in another
    -- adventure's folder is not visible here and fails.
    IF NOT EXISTS (
      SELECT 1 FROM storage.objects AS o
       WHERE o.bucket_id = 'picture-library'
         AND o.name = v_storage
    ) THEN
      RAISE EXCEPTION 'pictures "%": file % is not in this adventure''s picture folder',
        v_key, v_storage
        USING ERRCODE = '23514';
    END IF;
    IF v_preview IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM storage.objects AS o
       WHERE o.bucket_id = 'picture-library'
         AND o.name = v_preview
    ) THEN
      RAISE EXCEPTION 'pictures "%": file % is not in this adventure''s picture folder',
        v_key, v_preview
        USING ERRCODE = '23514';
    END IF;

    -- The record's names sit directly in this adventure's own
    -- folder, as the picture records' own-folder rule requires;
    -- a name reaching another folder's readable file (the
    -- caller creates both adventures) still fails here.
    IF NOT (
      starts_with(v_storage, 'playsets/' || pid || '/')
      AND position('/' IN substring(v_storage FROM char_length('playsets/' || pid || '/') + 1)) = 0
    ) THEN
      RAISE EXCEPTION 'pictures "%": file % is not in this adventure''s picture folder',
        v_key, v_storage
        USING ERRCODE = '23514';
    END IF;
    IF v_preview IS NOT NULL AND NOT (
      starts_with(v_preview, 'playsets/' || pid || '/')
      AND position('/' IN substring(v_preview FROM char_length('playsets/' || pid || '/') + 1)) = 0
    ) THEN
      RAISE EXCEPTION 'pictures "%": file % is not in this adventure''s picture folder',
        v_key, v_preview
        USING ERRCODE = '23514';
    END IF;

    -- A digest this adventure already holds -- from an earlier
    -- drop or an earlier item in this document -- maps the key
    -- to the existing record instead of adding a second one.
    SELECT p.id INTO v_picture_id
      FROM public.playset_pictures AS p
     WHERE p.playset_id = pid
       AND p.digest = v_digest;

    IF v_picture_id IS NULL THEN
      INSERT INTO public.playset_pictures
        (playset_id, storage_name, preview_name, digest,
         original_file_name, package_path, mime_type, size_bytes,
         width, height, caption, tags, kind, shared_with_players)
      VALUES
        (pid, v_storage, v_preview, v_digest,
         v_original_file_name, v_package_path, v_mime_type, v_size,
         v_width, v_height, v_caption, v_tags, v_kind, NOT v_hidden)
      RETURNING id INTO v_picture_id;
    END IF;

    ids := jsonb_set(ids, ARRAY['pictures', v_key], to_jsonb(v_picture_id::text));
  END LOOP;

  RETURN ids;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.apply_document_pictures(text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.apply_document_pictures(text, jsonb, jsonb) TO authenticated;

COMMIT;
