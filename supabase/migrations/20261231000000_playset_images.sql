-- A playset's images (ticket #485, spec #250): location, NPC and lore
-- images and map backgrounds live in a private storage bucket, one
-- folder per playset item: playset-images/<playset id>/<item id>/
-- <filename>. This mirrors the world-images bucket, with the playset's
-- creator in place of the world's GMs (decision #358): only the creator
-- reads or writes a playset's objects, and signed-out callers get
-- nothing -- no policy names anon. Images are served as uploaded, so
-- the site shrinks large images in the browser before upload (see
-- src/api-calls/storage/shrinkImage.ts).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets table and the
-- private.is_playset_creator helper; the guards below keep it safe to
-- re-run by hand.

BEGIN;

INSERT INTO storage.buckets (id, name, public)
VALUES ('playset-images', 'playset-images', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- Extracts the playset id from a playset-images path: its first segment.
CREATE OR REPLACE FUNCTION private.playset_image_playset(path text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT split_part(path, '/', 1);
$$;

DROP POLICY IF EXISTS "playset_images_select_creator" ON storage.objects;
CREATE POLICY "playset_images_select_creator" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'playset-images'
    AND private.is_playset_creator(private.playset_image_playset(name))
  );

DROP POLICY IF EXISTS "playset_images_insert_creator" ON storage.objects;
CREATE POLICY "playset_images_insert_creator" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'playset-images'
    AND private.is_playset_creator(private.playset_image_playset(name))
  );

DROP POLICY IF EXISTS "playset_images_update_creator" ON storage.objects;
CREATE POLICY "playset_images_update_creator" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'playset-images'
    AND private.is_playset_creator(private.playset_image_playset(name))
  )
  WITH CHECK (
    bucket_id = 'playset-images'
    AND private.is_playset_creator(private.playset_image_playset(name))
  );

DROP POLICY IF EXISTS "playset_images_delete_creator" ON storage.objects;
CREATE POLICY "playset_images_delete_creator" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'playset-images'
    AND private.is_playset_creator(private.playset_image_playset(name))
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;

COMMIT;
