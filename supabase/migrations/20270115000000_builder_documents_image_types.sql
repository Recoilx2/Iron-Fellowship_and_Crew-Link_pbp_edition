-- Builder document images: the builder for a playset also uploads PNG,
-- JPEG and WebP images alongside its Markdown, text and text-PDF
-- documents (#377, spec #250; one builder with a target, decision #359).
-- The images store in the same private builder-documents bucket as the
-- documents, under the uploader's playset folder
-- (builder-documents/<uid>/playset-<playsetId>/<filename>), so the
-- bucket's uploader-only policies from the documents migration cover
-- them unchanged; no table records builder documents, so this migration
-- records no target.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against an empty database; the upsert below keeps it safe to re-run by
-- hand. It sorts after every migration on the branch.

BEGIN;

-- The bucket keeps its 10 MB cap and its text type (stored documents are
-- text), and gains the three image types a playset upload may carry.
-- The list is pinned here whether or not the documents migration pinned
-- one: exactly these four types, nothing else.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'builder-documents',
  'builder-documents',
  false,
  10485760,
  ARRAY['text/plain', 'image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['text/plain', 'image/png', 'image/jpeg', 'image/webp'];

COMMIT;
