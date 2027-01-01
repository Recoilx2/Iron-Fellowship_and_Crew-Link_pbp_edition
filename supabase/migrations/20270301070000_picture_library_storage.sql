-- Picture library files (#832, spec #708): the library's pictures sit
-- in a new private bucket, `picture-library`, stored once per
-- adventure under their digest and never overwritten, so they are safe
-- to share with running campaigns (ADR 0006). Paths are
-- playsets/<adventure id>/<digest>.<ext> and worlds/<world id>/
-- <digest>.<ext>, with previews <digest>-preview.jpg beside them, as
-- the picture records name them (20270301060000_picture_records.sql).
--
-- Every read uses the viewer's own token (ADR 0003: no signed URLs),
-- so these storage rules are the only gate, and each rule works the
-- adventure or world out of the file's path, never from a record: a
-- record naming another adventure's file unlocks nothing. Reading an
-- adventure file: the adventure's creator, a GM of a world whose
-- adventure link names that adventure (private.
-- is_gm_of_world_using_playset, #811), or a member of such a world's
-- campaign only through a revealed record of that world naming the
-- file or its preview. Reading a world file: the world's GMs
-- (private.is_world_gm), or a member of its campaign only through a
-- revealed record of that world naming the file or its preview
-- (private.is_world_viewer). Previews follow their file's rule
-- because a record names both. The adventure link, not the
-- adventure's shared switch, decides a started campaign's access, so
-- making a shared adventure private again leaves its started
-- campaigns reading its files.
--
-- Writing: the creator writes in the adventure's folder and a
-- world's GMs in the world's folder, under names shaped like a
-- digest plus an allowed extension (or its preview name). There is
-- deliberately no update rule, so nobody overwrites a file, the
-- creator and GMs included: uploading again under the same name is
-- refused for everyone. Deleting: the writer may delete only while
-- no world's record names the file (as its file or its preview).
--
-- The bucket is private and limited by the server to 10 MB per file
-- and to PNG, JPEG, WebP and GIF.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order, after the picture records
-- (20270301060000), the world adventure link (20270301020000) and
-- the sharing switch (20270301040000); the guards below keep it safe
-- to re-run by hand. Applied migrations are never edited. Signed
-- out, nothing is readable or writable: no rule names the anon role.

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('picture-library', 'picture-library', false, 10485760, ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Extracts the adventure id from a picture-library path: its second
-- segment, when the first names the playsets folder, or NULL when
-- the path is not shaped like one, so malformed names fail closed
-- instead of erroring.
CREATE OR REPLACE FUNCTION private.picture_library_playset_id(objname text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN split_part(objname, '/', 1) = 'playsets'
      AND split_part(objname, '/', 2) <> ''
    THEN split_part(objname, '/', 2)
    ELSE NULL
  END;
$$;

-- Extracts the world id from a picture-library path, or NULL when
-- the path is not shaped like one, so malformed names fail closed
-- instead of erroring.
CREATE OR REPLACE FUNCTION private.picture_library_world_id(objname text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN split_part(objname, '/', 1) = 'worlds'
      AND split_part(objname, '/', 2) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    THEN split_part(objname, '/', 2)::uuid
    ELSE NULL
  END;
$$;

-- Whether a path sits directly in its folder (exactly two slashes,
-- a file segment below them) under a digest-shaped file name: a
-- SHA-256 hex digest plus an allowed extension, or its preview
-- name. Paths are playsets/<adventure id>/<file> and
-- worlds/<world id>/<file>.
CREATE OR REPLACE FUNCTION private.picture_library_digest_file(objname text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT char_length(objname) - char_length(replace(objname, '/', '')) = 2
    AND split_part(objname, '/', 3)
      ~ '^[0-9a-f]{64}(-preview\.jpg|\.(?:png|jpe?g|webp|gif))$';
$$;

-- Whether the signed-in person may read one stored picture file.
-- The adventure or world comes from the path: adventure files read
-- for the creator and for a GM of a linked world outright, and for a
-- member of a linked world's campaign only through a revealed
-- record of that world naming the file or its preview; world files
-- read for the world's GMs outright, and for a campaign member only
-- through a revealed record of that world naming the file or its
-- preview. Security definer so the record lookup sees every row,
-- as the chat image rules do for sent posts; the empty search path
-- and the (select auth.uid()) subqueries in the helpers follow the
-- database guide. The helpers keep their default execute rights,
-- because policies evaluate them as the signed-in caller.
CREATE OR REPLACE FUNCTION private.can_read_picture_library(objname text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (
    private.picture_library_playset_id(objname) IS NOT NULL
    AND char_length(objname) - char_length(replace(objname, '/', '')) = 2
    AND (
      private.is_playset_creator(private.picture_library_playset_id(objname))
      OR private.is_gm_of_world_using_playset(private.picture_library_playset_id(objname))
      OR EXISTS (
        SELECT 1
        FROM public.world_pictures AS wp
        JOIN public.worlds AS w ON w.id = wp.world_id
        WHERE w.playset_id = private.picture_library_playset_id(objname)
          AND wp.shared_with_players
          AND (wp.storage_name = objname OR wp.preview_name = objname)
          AND private.is_world_viewer(wp.world_id)
      )
    )
  )
  OR (
    private.picture_library_world_id(objname) IS NOT NULL
    AND char_length(objname) - char_length(replace(objname, '/', '')) = 2
    AND (
      private.is_world_gm(private.picture_library_world_id(objname))
      OR EXISTS (
        SELECT 1
        FROM public.world_pictures AS wp
        WHERE wp.world_id = private.picture_library_world_id(objname)
          AND wp.shared_with_players
          AND (wp.storage_name = objname OR wp.preview_name = objname)
          AND private.is_world_viewer(wp.world_id)
      )
    )
  );
$$;

-- Whether the signed-in person may write one stored picture file:
-- the adventure's creator in the adventure's folder, a world's GMs
-- in the world's folder, under a digest-shaped name (see
-- private.picture_library_digest_file).
CREATE OR REPLACE FUNCTION private.picture_library_can_insert(objname text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (
    private.picture_library_digest_file(objname)
    AND (
      (
        private.picture_library_playset_id(objname) IS NOT NULL
        AND private.is_playset_creator(private.picture_library_playset_id(objname))
      )
      OR (
        private.picture_library_world_id(objname) IS NOT NULL
        AND private.is_world_gm(private.picture_library_world_id(objname))
      )
    )
  );
$$;

-- Whether the signed-in person may delete one stored picture file:
-- the writer for its folder (the adventure's creator, or a world's
-- GMs), and only while no world's record names the file or its
-- preview.
CREATE OR REPLACE FUNCTION private.picture_library_can_delete(objname text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (
    char_length(objname) - char_length(replace(objname, '/', '')) = 2
    AND (
      (
        private.picture_library_playset_id(objname) IS NOT NULL
        AND private.is_playset_creator(private.picture_library_playset_id(objname))
      )
      OR (
        private.picture_library_world_id(objname) IS NOT NULL
        AND private.is_world_gm(private.picture_library_world_id(objname))
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.world_pictures AS wp
      WHERE wp.storage_name = objname OR wp.preview_name = objname
    )
  );
$$;

-- Reads follow the path rule above: creator, linked-world GMs and
-- revealed-record members for adventure files; world GMs and
-- revealed-record members for world files.
DROP POLICY IF EXISTS "picture_library_select" ON storage.objects;
CREATE POLICY "picture_library_select" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'picture-library'
    AND private.can_read_picture_library(name)
  );

-- Writes: the creator in the adventure folder, a world's GMs in the
-- world's folder, under digest-shaped names only.
DROP POLICY IF EXISTS "picture_library_insert" ON storage.objects;
CREATE POLICY "picture_library_insert" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'picture-library'
    AND private.picture_library_can_insert(name)
  );

-- No update policy is created, on purpose: a stored picture is
-- never overwritten, by the creator or GMs included. Uploading
-- again under the same name is refused for everyone.

-- Deletes: the writer of the folder, only while no world's record
-- names the file or its preview.
DROP POLICY IF EXISTS "picture_library_delete" ON storage.objects;
CREATE POLICY "picture_library_delete" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'picture-library'
    AND private.picture_library_can_delete(name)
  );

GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;

COMMIT;
