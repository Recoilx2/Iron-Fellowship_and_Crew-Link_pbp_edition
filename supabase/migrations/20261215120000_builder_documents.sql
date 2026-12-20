-- Builder documents: the files a GM uploads while setting up a ruleset
-- (#324, part of spec #248; storage shape decided in #308). The browser
-- turns each upload into text -- Markdown and plain text as they are,
-- PDFs through the extraction the PDF ticket adds -- and stores the text
-- in this private bucket, one folder per uploader and ruleset:
-- builder-documents/<uid>/<rulesetId>/<filename>. The builder page only
-- opens for a ruleset's creator, and the rules below let a document read
-- and write exactly when its path sits in its uploader's own folder, so
-- another user cannot read a document even with its path. The ruleset
-- folder only groups a ruleset's documents; the uploader folder decides
-- access.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against an empty database; the guards below keep it safe to re-run by
-- hand. It sorts after the rulesets migrations on the branch.

BEGIN;

-- The 10 MB cap is the deployment this ticket ships; the client cap in
-- src/api-calls/rulesets/builderDocuments.ts matches it, and the bucket
-- backstops it on the server. Stored documents are text, so that is the
-- one mime type the bucket accepts.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('builder-documents', 'builder-documents', false, 10485760, ARRAY['text/plain'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760, allowed_mime_types = ARRAY['text/plain'];

-- Access stays in the caller's own folder: the first path segment is the
-- owner id, and policies compare it to the caller's uid. Nobody outside
-- that folder reads, overwrites or deletes the file.
DROP POLICY IF EXISTS "builder_documents_select_own" ON storage.objects;
CREATE POLICY "builder_documents_select_own" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'builder-documents'
    AND split_part(name, '/', 1) = (select auth.uid())::text
  );

DROP POLICY IF EXISTS "builder_documents_insert_own" ON storage.objects;
CREATE POLICY "builder_documents_insert_own" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'builder-documents'
    AND split_part(name, '/', 1) = (select auth.uid())::text
  );

DROP POLICY IF EXISTS "builder_documents_update_own" ON storage.objects;
CREATE POLICY "builder_documents_update_own" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'builder-documents'
    AND split_part(name, '/', 1) = (select auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'builder-documents'
    AND split_part(name, '/', 1) = (select auth.uid())::text
  );

DROP POLICY IF EXISTS "builder_documents_delete_own" ON storage.objects;
CREATE POLICY "builder_documents_delete_own" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'builder-documents'
    AND split_part(name, '/', 1) = (select auth.uid())::text
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;

COMMIT;
