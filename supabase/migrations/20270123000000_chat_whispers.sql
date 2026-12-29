-- Chat whispers in the database (#433, part of spec #252).
--
-- A post may now carry a whisper recipient list: a whisper is a post in a
-- shared channel that only its author, its recipients and the campaign's
-- GMs can read. Everyone else in the channel sees nothing of it, not even
-- that it exists. An empty list is an ordinary post, readable exactly as
-- before, so existing rows keep their meaning untouched.
--
-- One helper decides whether a person can read a post:
-- private.can_read_post_as(post, person) requires reading the channel,
-- narrows GM-only posts to GMs, and narrows a whisper to its author, its
-- recipients and the campaign's GMs. Like the campaign helpers it takes an
-- explicit person, so the email candidates (#435) and later rules can
-- read a post for somebody else through the same rule. The post read rule runs
-- through it, and the stored-image read check -- which restated the post
-- rule for a post's image files -- now calls it too, so a whisper's
-- images read exactly when the whisper reads. Chat search needs no new
-- code: it is SECURITY INVOKER over the post read rule, so it follows
-- this narrowing on its own.
--
-- Writes narrow the same way. A whisper's recipients must each be able
-- to read the channel it lands in -- a member outside a private channel,
-- or somebody outside the campaign, is refused. The edit trigger pins
-- the recipient list beside the speaker columns, so recipients never
-- change after posting; a soft delete clears the words but keeps the
-- list, so a deleted whisper stays a marker only its readers see.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against an empty database; the guards below keep it safe to re-run by
-- hand. It sorts after every migration on the branch and only replaces
-- rules and trigger functions, which it never edits in place. It runs
-- after the explicit-person helpers (20261128000000), the active-character
-- insert rule (20261121000000) and the image-hardening edit trigger
-- (20261117000000), whose clauses it restates.

BEGIN;

ALTER TABLE public.chat_posts
  ADD COLUMN IF NOT EXISTS whisper_recipient_ids uuid[] NOT NULL DEFAULT '{}';

-- Whether one explicit person may read one post: they can read its
-- channel, a GM-only post is for GMs, and a whisper is for its author,
-- its recipients and the campaign's GMs. Security definer so the post
-- lookup sees the row even for a reader the choice would refuse -- the
-- refusal is the helper's own answer, never a hidden row -- following
-- the campaign helpers' shape: explicit person, pinned empty search
-- path, and no grant to any app role.
CREATE OR REPLACE FUNCTION private.can_read_post_as(pid uuid, uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_posts AS p
    JOIN public.chat_channels AS ch ON ch.id = p.channel_id
    WHERE p.id = pid
      AND private.can_read_channel_as(p.channel_id, uid)
      AND (NOT p.gms_only OR private.is_campaign_gm_as(ch.campaign_id, uid))
      AND (
        cardinality(p.whisper_recipient_ids) = 0
        OR p.author_id = uid
        OR uid = ANY (p.whisper_recipient_ids)
        OR private.is_campaign_gm_as(ch.campaign_id, uid)
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.can_read_post(pid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.can_read_post_as(pid, (select auth.uid()));
$$;

-- Members read a post exactly when the helper allows it: channel
-- readers for ordinary posts, GMs alone for GM-only posts, and author,
-- recipients and GMs alone for a whisper.
DROP POLICY IF EXISTS "chat_posts_select_visible" ON public.chat_posts;
CREATE POLICY "chat_posts_select_visible" ON public.chat_posts
  FOR SELECT TO authenticated USING (
    private.can_read_post(chat_posts.id)
  );

-- Members post into their campaign's open channels as themselves, as
-- their active character in that campaign, or -- GMs alone -- as an NPC
-- from the campaign's world. Only GMs may mark a post GM-only. A whisper
-- adds one more clause: every named recipient must be able to read the
-- channel, tested for each recipient as that person, never as the
-- author. This restates the active-character insert rule with the
-- recipient clause added.
DROP POLICY IF EXISTS "chat_posts_insert_visible" ON public.chat_posts;
CREATE POLICY "chat_posts_insert_visible" ON public.chat_posts
  FOR INSERT TO authenticated WITH CHECK (
    author_id = (select auth.uid())
    AND private.can_read_channel(chat_posts.channel_id)
    AND EXISTS (
      SELECT 1 FROM public.chat_channels ch
      WHERE ch.id = chat_posts.channel_id
        AND private.is_campaign_member(ch.campaign_id)
        AND NOT ch.archived
    )
    AND (
      speaker_character_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.characters c
        JOIN public.chat_channels ch ON ch.id = chat_posts.channel_id
        WHERE c.id = chat_posts.speaker_character_id
          AND c.owner_id = (select auth.uid())
          AND c.campaign_id = ch.campaign_id
          AND c.is_active
      )
    )
    AND (
      speaker_npc_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.world_npcs npc
        JOIN public.chat_channels ch ON ch.id = chat_posts.channel_id
        JOIN public.campaigns camp ON camp.id = ch.campaign_id
        WHERE npc.id = chat_posts.speaker_npc_id
          AND camp.world_id IS NOT NULL
          AND npc.world_id = camp.world_id
          AND private.is_campaign_gm(ch.campaign_id)
      )
    )
    AND (
      NOT chat_posts.gms_only
      OR EXISTS (
        SELECT 1 FROM public.chat_channels ch
        WHERE ch.id = chat_posts.channel_id
          AND private.is_campaign_gm(ch.campaign_id)
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(chat_posts.whisper_recipient_ids) AS whisper_recipient(recipient_id)
      WHERE NOT private.can_read_channel_as(chat_posts.channel_id, whisper_recipient.recipient_id)
    )
  );

-- The edit rules from the image-hardening migration, with the whisper
-- recipient list pinned beside the speaker columns: only the author may
-- edit the text, only the author or a GM may soft-delete, a delete
-- clears the text, images and roll but keeps the recipient list, and
-- recipients never change after posting on any path.
CREATE OR REPLACE FUNCTION private.enforce_chat_post_edits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  editor uuid;
  camp uuid;
  editor_is_gm boolean;
BEGIN
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted posts stay deleted';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.channel_id IS DISTINCT FROM OLD.channel_id
    OR NEW.author_id IS DISTINCT FROM OLD.author_id
    OR NEW.speaker_character_id IS DISTINCT FROM OLD.speaker_character_id
    OR NEW.speaker_npc_id IS DISTINCT FROM OLD.speaker_npc_id
    OR NEW.whisper_recipient_ids IS DISTINCT FROM OLD.whisper_recipient_ids
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'only a post''s text and delete marker may change';
  END IF;
  editor := (select auth.uid());
  SELECT ch.campaign_id INTO camp
  FROM public.chat_channels AS ch
  WHERE ch.id = OLD.channel_id;
  editor_is_gm := private.is_campaign_gm(camp);
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    IF NEW.deleted_at IS NULL THEN
      RAISE EXCEPTION 'deleted posts stay deleted';
    END IF;
    IF OLD.author_id IS DISTINCT FROM editor AND NOT editor_is_gm THEN
      RAISE EXCEPTION 'only the author or a GM may delete a post';
    END IF;
    NEW.deleted_at := now();
    NEW.text := '';
    NEW.image_paths := '{}';
    NEW.roll := NULL;
    NEW.edited_at := OLD.edited_at;
    RETURN NEW;
  END IF;
  IF OLD.author_id IS DISTINCT FROM editor THEN
    RAISE EXCEPTION 'only the author may edit a post';
  END IF;
  IF NEW.image_paths IS DISTINCT FROM OLD.image_paths THEN
    RAISE EXCEPTION 'only a post''s text and delete marker may change';
  END IF;
  NEW.deleted_at := OLD.deleted_at;
  NEW.text := trim(NEW.text);
  IF char_length(NEW.text) = 0
    AND NEW.roll IS NULL
    AND cardinality(NEW.image_paths) = 0 THEN
    RAISE EXCEPTION 'post text is required';
  END IF;
  IF NEW.text IS NOT DISTINCT FROM OLD.text THEN
    NEW.edited_at := OLD.edited_at;
  ELSE
    NEW.edited_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chat_posts_enforce_edits ON public.chat_posts;
CREATE TRIGGER chat_posts_enforce_edits
  BEFORE UPDATE ON public.chat_posts
  FOR EACH ROW EXECUTE FUNCTION private.enforce_chat_post_edits();

-- Whether the signed-in person may read one stored image. Attached
-- files follow their post through the same can-read-post helper the
-- post read rule uses, so a whisper's images are readable only by its
-- author, recipients and GMs. A file with no post row yet (an upload
-- waiting for its post) -- or with a path no post claims -- is visible
-- only to the member who uploaded it. Security definer so the post
-- lookup sees every row even for readers the post rules would refuse;
-- the empty search path and the (select auth.uid()) subquery follow the
-- database performance guide.
CREATE OR REPLACE FUNCTION private.can_read_chat_image(objname text, objowner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_posts AS p
    JOIN public.chat_channels AS ch ON ch.id = p.channel_id
    WHERE p.id = private.chat_image_post(objname)
      AND ch.campaign_id = private.chat_image_campaign(objname)
      AND objname = ANY (p.image_paths)
      AND private.can_read_post_as(p.id, (select auth.uid()))
  )
  OR (
    objowner = (select auth.uid())
    AND private.chat_image_campaign(objname) IS NOT NULL
    AND private.chat_image_post(objname) IS NOT NULL
    AND private.is_campaign_member(private.chat_image_campaign(objname))
    AND NOT EXISTS (
      SELECT 1 FROM public.chat_posts AS q
      WHERE q.id = private.chat_image_post(objname)
    )
  );
$$;

GRANT SELECT, INSERT ON public.chat_posts TO authenticated;
GRANT UPDATE ON public.chat_posts TO authenticated;

COMMIT;
