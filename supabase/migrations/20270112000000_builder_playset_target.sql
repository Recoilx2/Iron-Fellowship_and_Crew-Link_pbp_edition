-- The builder gains a playset target (ticket #487, spec #250; decision
-- #359: one builder with a target, a ruleset or a playset): builder
-- conversations name exactly one target, and the per-user builder
-- settings may name a playset as well as a ruleset (at most one; see
-- below).
--
-- A conversation names exactly one target -- a ruleset or a playset,
-- never both and never neither -- checked below. Only the target's
-- creator, as owner, reads or writes its conversations and their
-- messages: for a playset that is the playset's creator, checked with
-- the playsets' own creator helper, as a ruleset conversation is
-- checked against its ruleset's creator. Deleting the playset removes
-- its conversations by cascade, as deleting the ruleset removes its
-- own.
--
-- A settings row keeps one row per user (decision #307); the target
-- columns record which target that user's model pick was saved for.
-- At most one target may be named. Rows saved before targets existed
-- name neither and read as a pick for any target, so the ruleset
-- builder's existing picks keep working unchanged. Deleting the
-- named target clears the naming (ON DELETE SET NULL below) rather
-- than deleting the user's only settings row: the pick falls back
-- to naming no target, as a pre-target pick did. Any signed-in user
-- may name any target in their own row, so a cascade here would let
-- a third party deleting their playset destroy another user's pick.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the builder and playsets
-- tables; the guards below keep it safe to re-run by hand.

BEGIN;

ALTER TABLE public.builder_conversations
  ADD COLUMN IF NOT EXISTS playset_id text NULL
    REFERENCES public.playsets (id) ON DELETE CASCADE;

ALTER TABLE public.builder_conversations
  ALTER COLUMN ruleset_id DROP NOT NULL;

ALTER TABLE public.builder_conversations
  DROP CONSTRAINT IF EXISTS builder_conversations_exactly_one_target;
ALTER TABLE public.builder_conversations
  ADD CONSTRAINT builder_conversations_exactly_one_target CHECK (
    (ruleset_id IS NULL) <> (playset_id IS NULL)
  );

CREATE INDEX IF NOT EXISTS builder_conversations_by_playset_owner
  ON public.builder_conversations (playset_id, owner_id);

ALTER TABLE public.builder_settings
  ADD COLUMN IF NOT EXISTS ruleset_id text NULL
    REFERENCES public.rulesets (id) ON DELETE SET NULL;
ALTER TABLE public.builder_settings
  ADD COLUMN IF NOT EXISTS playset_id text NULL
    REFERENCES public.playsets (id) ON DELETE SET NULL;

ALTER TABLE public.builder_settings
  DROP CONSTRAINT IF EXISTS builder_settings_at_most_one_target;
ALTER TABLE public.builder_settings
  ADD CONSTRAINT builder_settings_at_most_one_target CHECK (
    NOT (ruleset_id IS NOT NULL AND playset_id IS NOT NULL)
  );

-- Whether the signed-in person owns this conversation: they started
-- it and they are still the creator of its target -- its ruleset, or
-- its playset for a playset conversation. Messages read through this
-- check, so the messages table never names an owner of its own. A
-- conversation naming neither target (refused by the check above)
-- owns nobody, fail-closed.
CREATE OR REPLACE FUNCTION private.is_builder_conversation_owner(cid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.builder_conversations AS c
    WHERE c.id = cid
      AND c.owner_id = (select auth.uid())
      AND (
        (c.ruleset_id IS NOT NULL AND private.is_ruleset_creator(c.ruleset_id))
        OR (c.playset_id IS NOT NULL AND private.is_playset_creator(c.playset_id))
      )
  );
$$;

-- The target's creator, as owner, reads and writes their
-- conversations; everyone else reads and writes nothing. The checks
-- name the row's own columns (plus the creator lookup on another
-- table), never re-querying this table, so update-then-select keeps
-- working (#69).
DROP POLICY IF EXISTS "builder_conversations_select_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_select_owner" ON public.builder_conversations
  FOR SELECT TO authenticated USING (
    owner_id = (select auth.uid())
    AND (
      (ruleset_id IS NOT NULL AND private.is_ruleset_creator(ruleset_id))
      OR (playset_id IS NOT NULL AND private.is_playset_creator(playset_id))
    )
  );

DROP POLICY IF EXISTS "builder_conversations_insert_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_insert_owner" ON public.builder_conversations
  FOR INSERT TO authenticated WITH CHECK (
    owner_id = (select auth.uid())
    AND (
      (ruleset_id IS NOT NULL AND private.is_ruleset_creator(ruleset_id))
      OR (playset_id IS NOT NULL AND private.is_playset_creator(playset_id))
    )
  );

DROP POLICY IF EXISTS "builder_conversations_update_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_update_owner" ON public.builder_conversations
  FOR UPDATE TO authenticated
  USING (
    owner_id = (select auth.uid())
    AND (
      (ruleset_id IS NOT NULL AND private.is_ruleset_creator(ruleset_id))
      OR (playset_id IS NOT NULL AND private.is_playset_creator(playset_id))
    )
  )
  WITH CHECK (
    owner_id = (select auth.uid())
    AND (
      (ruleset_id IS NOT NULL AND private.is_ruleset_creator(ruleset_id))
      OR (playset_id IS NOT NULL AND private.is_playset_creator(playset_id))
    )
  );

DROP POLICY IF EXISTS "builder_conversations_delete_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_delete_owner" ON public.builder_conversations
  FOR DELETE TO authenticated USING (
    owner_id = (select auth.uid())
    AND (
      (ruleset_id IS NOT NULL AND private.is_ruleset_creator(ruleset_id))
      OR (playset_id IS NOT NULL AND private.is_playset_creator(playset_id))
    )
  );

COMMIT;
