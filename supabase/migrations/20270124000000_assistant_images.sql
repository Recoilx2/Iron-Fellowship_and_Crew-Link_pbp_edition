-- GM assistant images: the pictures a GM drops into the assistant
-- conversation (#413, part of spec #251). They store in a private bucket,
-- one folder per owning GM and conversation:
-- assistant-images/<uid>/<conversationId>/<filename>. Nothing about them is
-- shared: another member of the campaign -- a player, or a co-GM of the
-- same campaign -- reads nothing, exactly as assistant conversations and
-- messages are the owning GM's alone. The rules follow the builder's
-- documents and images (#377): the first path segment is the uploader's id
-- and decides access, with the conversation folder adding the second check
-- that the conversation in the path is one the caller still owns.
--
-- Messages carry their attachments as image_paths (#413), the shape posts
-- already use (#28): the interface uploads at attach time so sending is
-- instant, and removing an image before sending deletes its upload. A
-- message may be images only, so the text rule now refuses only messages
-- with neither text nor images; the rule is a table constraint, so it holds
-- on every later write too -- nothing can blank an existing message's text
-- unless images stand in its place.
--
-- The bucket's cap and accepted types are the chat image limits
-- (spec #9, #118): PNG, JPEG, GIF and WebP, sized by the one deployment
-- setting CHAT_IMAGE_MAX_MB (default 10 MB) that
-- src/api-calls/chat/chatImageLimits.ts reads in the browser. Referencing
-- the psql variable keeps one setting behind both.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against an empty database; the guards below keep it safe to re-run by
-- hand. It runs after the assistant conversations migration
-- (private.is_assistant_conversation_owner), whose ownership rules it
-- reuses for stored bytes.
--
-- The psql variable CHAT_IMAGE_MAX_MB arrives from supabase/migrate/apply.sh
-- (deployment config, default 10).

BEGIN;

ALTER TABLE public.assistant_messages
  ADD COLUMN IF NOT EXISTS image_paths text[] NOT NULL DEFAULT '{}';

-- Messages need text, images, or both: the old rule refused blank text
-- outright, which an image-only message needs.
ALTER TABLE public.assistant_messages
  DROP CONSTRAINT IF EXISTS assistant_messages_content_required;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'assistant_messages_text_or_images'
  ) THEN
    ALTER TABLE public.assistant_messages
      ADD CONSTRAINT assistant_messages_text_or_images CHECK (
        char_length(trim(content)) > 0 OR cardinality(image_paths) > 0
      );
  END IF;
END $$;

-- Extracts the conversation id from an assistant-images path, or NULL when
-- the path is not shaped like one, so malformed names fail closed instead
-- of erroring.
CREATE OR REPLACE FUNCTION private.assistant_image_conversation(path text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN split_part(path, '/', 2) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    THEN split_part(path, '/', 2)::uuid
    ELSE NULL
  END;
$$;

-- The chat image types and the deployment's size cap, shared with the
-- browser's own limits. When this file runs by hand without the psql
-- variable apply.sh passes, fall back to the same default the example env
-- file ships.
\if :{?CHAT_IMAGE_MAX_MB}
\else
\set CHAT_IMAGE_MAX_MB 10
\endif
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('assistant-images', 'assistant-images', false, (:'CHAT_IMAGE_MAX_MB')::int * 1048576, ARRAY['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The owning GM reads their conversation's images; a co-GM, a player and an
-- outsider read nothing. Both checks are required: the uploader folder
-- names them, and the conversation in the path is still theirs to read (so
-- losing GM status or deleting the conversation takes the images with it).
DROP POLICY IF EXISTS "assistant_images_select_own" ON storage.objects;
CREATE POLICY "assistant_images_select_own" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'assistant-images'
    AND split_part(name, '/', 1) = (select auth.uid())::text
    AND private.is_assistant_conversation_owner(private.assistant_image_conversation(name))
  );

-- The GM uploads into their own folder of a conversation they own; the
-- uploader becomes the file's owner, and nobody else can write in the
-- folder at all.
DROP POLICY IF EXISTS "assistant_images_insert_own" ON storage.objects;
CREATE POLICY "assistant_images_insert_own" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'assistant-images'
    AND split_part(name, '/', 1) = (select auth.uid())::text
    AND private.is_assistant_conversation_owner(private.assistant_image_conversation(name))
  );

DROP POLICY IF EXISTS "assistant_images_update_own" ON storage.objects;
CREATE POLICY "assistant_images_update_own" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'assistant-images'
    AND split_part(name, '/', 1) = (select auth.uid())::text
    AND private.is_assistant_conversation_owner(private.assistant_image_conversation(name))
  )
  WITH CHECK (
    bucket_id = 'assistant-images'
    AND split_part(name, '/', 1) = (select auth.uid())::text
    AND private.is_assistant_conversation_owner(private.assistant_image_conversation(name))
  );

-- Removing an image before it is sent discards its upload; a used image is
-- never edited, so nobody but the GM discards anything in their folder. The
-- conversation check is deliberately absent here: an image whose
-- conversation was deleted is still the GM's to clean up, and without this
-- it could never be reached again.
DROP POLICY IF EXISTS "assistant_images_delete_own" ON storage.objects;
CREATE POLICY "assistant_images_delete_own" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'assistant-images'
    AND split_part(name, '/', 1) = (select auth.uid())::text
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;

COMMIT;
