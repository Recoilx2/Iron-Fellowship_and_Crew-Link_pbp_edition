-- Builder conversations: conversations, messages and per-user settings for
-- the ruleset builder (#315, part of spec #248; decisions #307, #330).
--
-- Mirrors the GM assistant data layer (20261121000004_assistant_conversations,
-- 20261121000007_assistant_proposal_state), keyed by ruleset instead of
-- campaign: a builder conversation belongs to one ruleset and to the owner
-- who started it, and the owner must be that ruleset's creator. Only the
-- ruleset's creator, as owner, reads or writes these rows; another
-- signed-in user reads none of it and cannot create a conversation for
-- that ruleset. Deleting a conversation removes its messages, and
-- deleting the ruleset removes its conversations, through the cascades
-- below.
--
-- A builder message may carry a proposal (the structured change the reply
-- proposes, stored as jsonb without this migration reading inside it).
-- Its state is:
--   proposal_state      NULL (no proposal), 'pending' (awaiting the
--                       creator), 'applied' or 'dismissed' (the creator's
--                       outcome), or 'invalid' (the server saved a
--                       proposal it had already checked and refused, #330)
--   proposal            NULL exactly when proposal_state is NULL, and
--                       only an assistant reply may carry one.
-- The state rule governs updates (#330): a state can only move from
-- 'pending' to 'applied' or 'dismissed', so an applied proposal never
-- goes back to pending (Undo leaves its card applied). An insert may
-- land only as 'pending' or, from the server, 'invalid'; 'applied' and
-- 'dismissed' are outcomes a later move records, not inserts.
--
-- The settings row is per user (decision #307): one row holding that
-- user's model pick for builder requests, readable and writable only by
-- that user.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against an empty database; the guards below keep it safe to re-run by
-- hand. It runs after the rulesets catalogue migration, whose creator
-- column it reads, and reuses the shared updated_at trigger function.

BEGIN;

CREATE TABLE IF NOT EXISTS public.builder_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ruleset_id text NOT NULL REFERENCES public.rulesets (id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New conversation',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS builder_conversations_by_ruleset_owner
  ON public.builder_conversations (ruleset_id, owner_id);

CREATE TABLE IF NOT EXISTS public.builder_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.builder_conversations (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL DEFAULT '',
  stopped_partway boolean NOT NULL DEFAULT false,
  proposal jsonb NULL,
  proposal_state text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT builder_messages_content_required CHECK (char_length(trim(content)) > 0),
  CONSTRAINT builder_messages_proposal_state_valid CHECK (
    (proposal IS NULL AND proposal_state IS NULL)
    OR (
      proposal IS NOT NULL
      AND proposal_state IN ('pending', 'applied', 'dismissed', 'invalid')
      AND role = 'assistant'
    )
  )
);

CREATE INDEX IF NOT EXISTS builder_messages_by_conversation
  ON public.builder_messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS public.builder_settings (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  model text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id)
);

ALTER TABLE public.builder_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.builder_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.builder_settings ENABLE ROW LEVEL SECURITY;

-- Whether the signed-in person created this ruleset: a user row naming
-- them as creator, as the rulesets write policies require. Built-in and
-- mounted rows are not user rows, so nobody qualifies for them.
CREATE OR REPLACE FUNCTION private.is_ruleset_creator(rid text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.rulesets AS r
    WHERE r.id = rid
      AND r.source = 'user'
      AND r.creator = (select auth.uid())
  );
$$;

-- Whether the signed-in person owns this conversation: they started it
-- and they are still the creator of its ruleset. Messages read through
-- this check, so the messages table never names an owner of its own.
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
      AND private.is_ruleset_creator(c.ruleset_id)
  );
$$;

-- The ruleset's creator, as owner, reads and writes their conversations;
-- everyone else reads and writes nothing. The checks name the row's own
-- columns (plus the creator lookup on another table), never re-querying
-- this table, so update-then-select keeps working (#69).
DROP POLICY IF EXISTS "builder_conversations_select_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_select_owner" ON public.builder_conversations
  FOR SELECT TO authenticated USING (
    owner_id = (select auth.uid())
    AND private.is_ruleset_creator(ruleset_id)
  );

DROP POLICY IF EXISTS "builder_conversations_insert_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_insert_owner" ON public.builder_conversations
  FOR INSERT TO authenticated WITH CHECK (
    owner_id = (select auth.uid())
    AND private.is_ruleset_creator(ruleset_id)
  );

DROP POLICY IF EXISTS "builder_conversations_update_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_update_owner" ON public.builder_conversations
  FOR UPDATE TO authenticated
  USING (
    owner_id = (select auth.uid())
    AND private.is_ruleset_creator(ruleset_id)
  )
  WITH CHECK (
    owner_id = (select auth.uid())
    AND private.is_ruleset_creator(ruleset_id)
  );

DROP POLICY IF EXISTS "builder_conversations_delete_owner" ON public.builder_conversations;
CREATE POLICY "builder_conversations_delete_owner" ON public.builder_conversations
  FOR DELETE TO authenticated USING (
    owner_id = (select auth.uid())
    AND private.is_ruleset_creator(ruleset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.builder_conversations TO authenticated;

-- Messages follow their conversation: the creator-owner reads and writes
-- them, and nobody else sees a row. There is no separate owner column;
-- the conversation's owner is the message's owner.
DROP POLICY IF EXISTS "builder_messages_select_owner" ON public.builder_messages;
CREATE POLICY "builder_messages_select_owner" ON public.builder_messages
  FOR SELECT TO authenticated USING (
    private.is_builder_conversation_owner(conversation_id)
  );

DROP POLICY IF EXISTS "builder_messages_insert_owner" ON public.builder_messages;
CREATE POLICY "builder_messages_insert_owner" ON public.builder_messages
  FOR INSERT TO authenticated WITH CHECK (
    private.is_builder_conversation_owner(conversation_id)
  );

DROP POLICY IF EXISTS "builder_messages_update_owner" ON public.builder_messages;
CREATE POLICY "builder_messages_update_owner" ON public.builder_messages
  FOR UPDATE TO authenticated
  USING (private.is_builder_conversation_owner(conversation_id))
  WITH CHECK (private.is_builder_conversation_owner(conversation_id));

DROP POLICY IF EXISTS "builder_messages_delete_owner" ON public.builder_messages;
CREATE POLICY "builder_messages_delete_owner" ON public.builder_messages
  FOR DELETE TO authenticated USING (
    private.is_builder_conversation_owner(conversation_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.builder_messages TO authenticated;

-- One settings row per user: each user reads and writes only their own
-- row, holding their builder model pick.
DROP POLICY IF EXISTS "builder_settings_select_owner" ON public.builder_settings;
CREATE POLICY "builder_settings_select_owner" ON public.builder_settings
  FOR SELECT TO authenticated USING (
    user_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "builder_settings_insert_owner" ON public.builder_settings;
CREATE POLICY "builder_settings_insert_owner" ON public.builder_settings
  FOR INSERT TO authenticated WITH CHECK (
    user_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "builder_settings_update_owner" ON public.builder_settings;
CREATE POLICY "builder_settings_update_owner" ON public.builder_settings
  FOR UPDATE TO authenticated
  USING (
    user_id = (select auth.uid())
  )
  WITH CHECK (
    user_id = (select auth.uid())
  );

DROP POLICY IF EXISTS "builder_settings_delete_owner" ON public.builder_settings;
CREATE POLICY "builder_settings_delete_owner" ON public.builder_settings
  FOR DELETE TO authenticated USING (
    user_id = (select auth.uid())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.builder_settings TO authenticated;

-- Proposal state lifecycle (decision #330): an insert may land only as
-- 'pending' or 'invalid' (the server saves a checked-and-refused
-- proposal as invalid), and an update may only move a state from
-- 'pending' to 'applied' or 'dismissed'. Any other move -- applied back
-- to pending included -- is refused, whoever asks; an update that leaves
-- the state alone (streaming text, the stopped-partway flag) is untouched.
CREATE OR REPLACE FUNCTION private.builder_proposal_state_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.proposal_state IS NOT NULL
       AND NEW.proposal_state NOT IN ('pending', 'invalid') THEN
      RAISE EXCEPTION 'A builder proposal is inserted as pending or invalid, not %', NEW.proposal_state
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.proposal_state IS DISTINCT FROM OLD.proposal_state
     AND NOT (
       OLD.proposal_state = 'pending'
       AND NEW.proposal_state IN ('applied', 'dismissed')
     ) THEN
    RAISE EXCEPTION 'A builder proposal state can only move from pending to applied or dismissed (got % to %)',
      OLD.proposal_state, NEW.proposal_state
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS builder_messages_proposal_state_transition ON public.builder_messages;
CREATE TRIGGER builder_messages_proposal_state_transition
  BEFORE INSERT OR UPDATE OF proposal_state ON public.builder_messages
  FOR EACH ROW EXECUTE FUNCTION private.builder_proposal_state_transition();

DROP TRIGGER IF EXISTS builder_conversations_updated_at ON public.builder_conversations;
CREATE TRIGGER builder_conversations_updated_at
  BEFORE UPDATE ON public.builder_conversations
  FOR EACH ROW EXECUTE FUNCTION public.handle_campaign_updated_at();

DROP TRIGGER IF EXISTS builder_messages_updated_at ON public.builder_messages;
CREATE TRIGGER builder_messages_updated_at
  BEFORE UPDATE ON public.builder_messages
  FOR EACH ROW EXECUTE FUNCTION public.handle_campaign_updated_at();

DROP TRIGGER IF EXISTS builder_settings_updated_at ON public.builder_settings;
CREATE TRIGGER builder_settings_updated_at
  BEFORE UPDATE ON public.builder_settings
  FOR EACH ROW EXECUTE FUNCTION public.handle_campaign_updated_at();

COMMIT;
