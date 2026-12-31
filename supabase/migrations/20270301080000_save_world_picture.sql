-- Saving one world picture (#814, spec #708): a campaign's GMs add
-- their own pictures and edit captions, tags and kinds during play,
-- through one checked save function. World picture records unlock
-- their files (20270301060000_picture_records.sql gives world
-- records no client insert or update rule at all), so no client
-- writes them directly: this owner-run function is the write path.
--
-- save_world_picture(p_world_id, p_picture) carries the picture in
-- the stored field names under a caller-chosen id, so a retry with
-- the same id updates the one record instead of adding a copy. It
-- inserts a record for a file in the folder of the world's own
-- adventure (playsets/<the world's playset_id>/, from #811's link)
-- or of the world itself (worlds/<world id>/), or updates an
-- existing record's caption, tags and kind. It checks the caller is
-- one of the world's GMs (private.is_world_gm, from auth.uid()) and
-- that every file and preview sits directly in one of those two
-- folders. It never changes an existing record's file, preview,
-- digest, file facts or hidden flag -- Reveal and Hide own
-- visibility -- and a new record starts hidden. A refusal (42501
-- for the caller, 23514 for the shape) writes nothing.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order, after the picture records and the world
-- playset link; the CREATE OR REPLACE form keeps it safe to re-run
-- by hand. Applied migrations are never edited.

BEGIN;

-- Whether a picture file name sits directly in one of the two
-- allowed folders: the world's own worlds/<world id>/ folder or
-- its own adventure's playsets/<playset id>/ folder. Private with
-- no grants, like the other helpers: it runs only inside
-- save_world_picture's definer context.
CREATE FUNCTION private.world_picture_name_allowed(p_name text, p_world_id uuid, p_playset_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    (
      starts_with(p_name, 'worlds/' || p_world_id::text || '/')
      AND substring(p_name FROM char_length('worlds/' || p_world_id::text || '/') + 1) NOT LIKE '%/%'
      AND char_length(substring(p_name FROM char_length('worlds/' || p_world_id::text || '/') + 1)) > 0
    )
    OR (
      p_playset_id IS NOT NULL
      AND starts_with(p_name, 'playsets/' || p_playset_id || '/')
      AND substring(p_name FROM char_length('playsets/' || p_playset_id || '/') + 1) NOT LIKE '%/%'
      AND char_length(substring(p_name FROM char_length('playsets/' || p_playset_id || '/') + 1)) > 0
    );
$$;

REVOKE EXECUTE ON FUNCTION private.world_picture_name_allowed(text, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_world_picture(
  p_world_id uuid,
  p_picture jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  v_playset_id text;
  v_picture_id uuid;
  v_storage_name text;
  v_preview_name text;
  v_preview_present boolean;
  v_digest text;
  v_original_file_name text;
  v_package_path text;
  v_mime_type text;
  v_size_bytes bigint;
  v_width integer;
  v_height integer;
  v_caption text;
  v_tags text[];
  v_kind text;
  v_shared_present boolean := false;
  v_shared boolean;
  v_existing record;
BEGIN
  -- Only a signed-in world GM saves: the caller check from
  -- auth.uid(), as the other world functions do. A missing world
  -- has no GMs, so it is refused the same way. The world row is
  -- locked, so two saves of this world at once cannot both pass
  -- the id and digest checks below.
  IF caller IS NULL THEN
    RAISE EXCEPTION 'only a world GM can save a world picture'
      USING ERRCODE = '42501';
  END IF;

  SELECT w.playset_id INTO v_playset_id
    FROM public.worlds AS w
   WHERE w.id = p_world_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only a world GM can save a world picture'
      USING ERRCODE = '42501';
  END IF;
  IF NOT private.is_world_gm(p_world_id) THEN
    RAISE EXCEPTION 'only a world GM can save a world picture'
      USING ERRCODE = '42501';
  END IF;

  -- The picture object and its caller-chosen id.
  IF p_picture IS NULL OR jsonb_typeof(p_picture) <> 'object' THEN
    RAISE EXCEPTION 'a world picture object is required'
      USING ERRCODE = '23514';
  END IF;
  IF p_picture ->> 'id' IS NULL
     OR p_picture ->> 'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'a world picture id must be a uuid'
      USING ERRCODE = '23514';
  END IF;
  v_picture_id := (p_picture ->> 'id')::uuid;

  -- The file facts. A JSON null counts as absent, except for the
  -- preview name, whose presence (even as null) is recorded so an
  -- update naming a different preview is refused below.
  v_storage_name := p_picture ->> 'storage_name';
  IF v_storage_name IS NULL OR v_storage_name = '' THEN
    RAISE EXCEPTION 'a world picture needs a storage name for its file'
      USING ERRCODE = '23514';
  END IF;
  v_preview_present := p_picture ? 'preview_name';
  v_preview_name := p_picture ->> 'preview_name';
  v_digest := p_picture ->> 'digest';
  IF v_digest IS NULL OR v_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'a world picture digest must be a SHA-256 hex digest'
      USING ERRCODE = '23514';
  END IF;
  v_original_file_name := p_picture ->> 'original_file_name';
  v_package_path := p_picture ->> 'package_path';
  v_mime_type := p_picture ->> 'mime_type';
  IF p_picture ->> 'size_bytes' IS NOT NULL THEN
    IF jsonb_typeof(p_picture -> 'size_bytes') <> 'number' THEN
      RAISE EXCEPTION 'a world picture size must be a number'
        USING ERRCODE = '23514';
    END IF;
    v_size_bytes := ((p_picture ->> 'size_bytes')::numeric)::bigint;
    IF v_size_bytes < 0 THEN
      RAISE EXCEPTION 'a world picture size must not be negative'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF p_picture ->> 'width' IS NOT NULL THEN
    IF jsonb_typeof(p_picture -> 'width') <> 'number' THEN
      RAISE EXCEPTION 'a world picture width must be a number'
        USING ERRCODE = '23514';
    END IF;
    v_width := ((p_picture ->> 'width')::numeric)::integer;
  END IF;
  IF p_picture ->> 'height' IS NOT NULL THEN
    IF jsonb_typeof(p_picture -> 'height') <> 'number' THEN
      RAISE EXCEPTION 'a world picture height must be a number'
        USING ERRCODE = '23514';
    END IF;
    v_height := ((p_picture ->> 'height')::numeric)::integer;
  END IF;

  -- Every file (and preview) sits directly in one of the two
  -- allowed folders: the world's own worlds/<world id>/ folder or
  -- its own adventure's playsets/<playset id>/ folder. A subpath
  -- under either folder is refused too.
  IF NOT private.world_picture_name_allowed(v_storage_name, p_world_id, v_playset_id) THEN
    RAISE EXCEPTION 'a world picture file must sit in the world folder or its own adventure folder'
      USING ERRCODE = '23514';
  END IF;
  IF v_preview_name IS NOT NULL
     AND NOT private.world_picture_name_allowed(v_preview_name, p_world_id, v_playset_id) THEN
    RAISE EXCEPTION 'a world picture preview must sit in the world folder or its own adventure folder'
      USING ERRCODE = '23514';
  END IF;

  -- Caption, tags and kind: the fields an update may change.
  v_caption := p_picture ->> 'caption';
  IF v_caption IS NOT NULL AND char_length(v_caption) > 2000 THEN
    RAISE EXCEPTION 'a world picture caption is at most 2000 characters'
      USING ERRCODE = '23514';
  END IF;
  IF p_picture ->> 'tags' IS NOT NULL THEN
    IF jsonb_typeof(p_picture -> 'tags') <> 'array'
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p_picture -> 'tags') AS elem
          WHERE jsonb_typeof(elem) <> 'string'
       ) THEN
      RAISE EXCEPTION 'a world picture tags must be a list of words'
        USING ERRCODE = '23514';
    END IF;
    SELECT array_agg(elem.value ORDER BY elem.ordinality)
      INTO v_tags
      FROM jsonb_array_elements_text(p_picture -> 'tags')
           WITH ORDINALITY AS elem(value, ordinality);
    v_tags := coalesce(v_tags, '{}'::text[]);
  END IF;
  v_kind := p_picture ->> 'kind';
  IF v_kind IS NOT NULL AND v_kind NOT IN ('map', 'portrait', 'handout', 'lore', 'scene', 'other') THEN
    RAISE EXCEPTION 'a world picture kind must be map, portrait, handout, lore, scene or other'
      USING ERRCODE = '23514';
  END IF;

  -- The hidden flag, named either way a caller may send it. Reveal
  -- and Hide own it; this save only ever checks it.
  IF jsonb_typeof(p_picture -> 'sharedWithPlayers') = 'boolean' THEN
    v_shared_present := true;
    v_shared := (p_picture ->> 'sharedWithPlayers')::boolean;
  ELSIF jsonb_typeof(p_picture -> 'shared_with_players') = 'boolean' THEN
    v_shared_present := true;
    v_shared := (p_picture ->> 'shared_with_players')::boolean;
  END IF;

  -- An existing record under this id, in this world or another.
  SELECT * INTO v_existing
    FROM public.world_pictures AS pic
   WHERE pic.id = v_picture_id
     FOR UPDATE;
  IF FOUND AND v_existing.world_id IS DISTINCT FROM p_world_id THEN
    RAISE EXCEPTION 'that world picture id belongs to another world'
      USING ERRCODE = '23514';
  END IF;

  IF FOUND THEN
    -- An update changes only caption, tags and kind. A save that
    -- names a different file, preview, digest, file fact or hidden
    -- flag for the record keeps its old values and is refused:
    -- the record keeps its file.
    IF v_storage_name IS DISTINCT FROM v_existing.storage_name
       OR v_digest IS DISTINCT FROM v_existing.digest
       OR (v_preview_present AND v_preview_name IS DISTINCT FROM v_existing.preview_name)
       OR (v_original_file_name IS NOT NULL AND v_original_file_name IS DISTINCT FROM v_existing.original_file_name)
       OR (v_package_path IS NOT NULL AND v_package_path IS DISTINCT FROM v_existing.package_path)
       OR (v_mime_type IS NOT NULL AND v_mime_type IS DISTINCT FROM v_existing.mime_type)
       OR (v_size_bytes IS NOT NULL AND v_size_bytes IS DISTINCT FROM v_existing.size_bytes)
       OR (v_width IS NOT NULL AND v_width IS DISTINCT FROM v_existing.width)
       OR (v_height IS NOT NULL AND v_height IS DISTINCT FROM v_existing.height)
       OR (v_shared_present AND v_shared IS DISTINCT FROM v_existing.shared_with_players) THEN
      RAISE EXCEPTION 'a world picture keeps its file, preview, digest and hidden flag; only its caption, tags and kind can change'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.world_pictures
       SET caption = coalesce(v_caption, v_existing.caption),
           tags = coalesce(v_tags, v_existing.tags),
           kind = coalesce(v_kind, v_existing.kind)
     WHERE id = v_picture_id AND world_id = p_world_id;
    RETURN v_picture_id;
  END IF;

  -- A new record: one row per digest in a world, refused by name
  -- here rather than by the table's unique rule.
  IF EXISTS (
    SELECT 1 FROM public.world_pictures AS pic
     WHERE pic.world_id = p_world_id AND pic.digest = v_digest
  ) THEN
    RAISE EXCEPTION 'that digest already has a world picture in this world'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.world_pictures (
    id, world_id, storage_name, preview_name, digest,
    original_file_name, package_path, mime_type, size_bytes,
    width, height, caption, tags, kind, shared_with_players
  )
  VALUES (
    v_picture_id, p_world_id, v_storage_name, v_preview_name, v_digest,
    coalesce(v_original_file_name, ''), coalesce(v_package_path, ''),
    coalesce(v_mime_type, ''), coalesce(v_size_bytes, 0),
    v_width, v_height, coalesce(v_caption, ''), coalesce(v_tags, '{}'),
    coalesce(v_kind, 'other'), false
  );

  RETURN v_picture_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_world_picture(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_world_picture(uuid, jsonb) TO authenticated;

COMMIT;
