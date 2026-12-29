-- GM assistant proposals (ticket #407, part of spec #251): the items the
-- assistant proposes with its propose_campaign_item tool, kept on the
-- reply that carried them. A reply may hold several proposals, so they
-- live in their own table keyed to the reply's message rather than in
-- columns on assistant_messages (which carries at most one outline
-- proposal, #148).
--
-- Each row is one proposal: its kind ("npc" to start; later kinds
-- #408 adds need no migration of their own), the checked payload as
-- jsonb (for an invalid proposal, what the refused call carried), its
-- state and the problem an invalid or failed proposal names. The state
-- set is the full one later tickets use: pending (awaiting the GM),
-- invalid (the server's check refused it), applied and dismissed (the
-- GM's outcome from the card), sent and failed (the auto-apply
-- pipeline #412 drives), plus the applied-automatically flag that flag
-- sets when the browser applied the proposal without a click.
--
-- Only the owning GM reads or writes these rows, through the same
-- conversation-owner check the messages use: the helper below walks
-- proposal -> message -> conversation and reuses
-- private.is_assistant_conversation_owner, so a co-GM, a player and an
-- outsider read and write nothing, and losing GM status cuts access
-- off at once. Deleting a conversation removes its messages and, through
-- the cascade, their proposals.
--
-- Rows broadcast on the campaign-gm:<campaignId>:assistant topic like
-- the other assistant tables, so the conversation thread's proposal
-- listener stays in step; the broadcast helper is re-defined here with
-- the new table's branch (applied migrations are never edited). The
-- re-definition copies the current body from
-- 20261229000000_world_plot_steps_broadcast.sql — every branch it
-- carries, world_plot_steps included — with the assistant_proposals
-- branch added, so no existing table's broadcasts change.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- in filename order; its CREATE / DROP guards keep it safe to re-run by
-- hand. It runs after the assistant conversations and messages
-- (#128) whose owner check it reuses, and after the shared broadcast
-- helpers (#205) it extends: filename order is the run order.

BEGIN;

CREATE TABLE IF NOT EXISTS public.assistant_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.assistant_messages (id) ON DELETE CASCADE,
  kind text NOT NULL,
  proposal jsonb NOT NULL,
  state text NOT NULL,
  problem text NULL,
  applied_automatically boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assistant_proposals_state_valid CHECK (
    state IN ('pending', 'invalid', 'applied', 'dismissed', 'sent', 'failed')
  )
);

CREATE INDEX IF NOT EXISTS assistant_proposals_by_message
  ON public.assistant_proposals (message_id);

ALTER TABLE public.assistant_proposals ENABLE ROW LEVEL SECURITY;

-- Whether the signed-in person owns the conversation this proposal's
-- reply belongs to: the same check the messages use, walked one join
-- further. SECURITY DEFINER with an empty search_path, like the
-- conversation-owner check it delegates to.
CREATE OR REPLACE FUNCTION private.is_assistant_message_owner(mid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assistant_messages AS m
    WHERE m.id = mid
      AND private.is_assistant_conversation_owner(m.conversation_id)
  );
$$;

-- Proposals follow their reply: the owning GM reads and writes them,
-- and nobody else sees a row. There is no separate owner column; the
-- reply's conversation owner is the proposal's owner.
DROP POLICY IF EXISTS "assistant_proposals_select_owner" ON public.assistant_proposals;
CREATE POLICY "assistant_proposals_select_owner" ON public.assistant_proposals
  FOR SELECT TO authenticated USING (
    private.is_assistant_message_owner(message_id)
  );

DROP POLICY IF EXISTS "assistant_proposals_insert_owner" ON public.assistant_proposals;
CREATE POLICY "assistant_proposals_insert_owner" ON public.assistant_proposals
  FOR INSERT TO authenticated WITH CHECK (
    private.is_assistant_message_owner(message_id)
  );

DROP POLICY IF EXISTS "assistant_proposals_update_owner" ON public.assistant_proposals;
CREATE POLICY "assistant_proposals_update_owner" ON public.assistant_proposals
  FOR UPDATE TO authenticated
  USING (private.is_assistant_message_owner(message_id))
  WITH CHECK (private.is_assistant_message_owner(message_id));

DROP POLICY IF EXISTS "assistant_proposals_delete_owner" ON public.assistant_proposals;
CREATE POLICY "assistant_proposals_delete_owner" ON public.assistant_proposals
  FOR DELETE TO authenticated USING (
    private.is_assistant_message_owner(message_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_proposals TO authenticated;

DROP TRIGGER IF EXISTS assistant_proposals_updated_at ON public.assistant_proposals;
CREATE TRIGGER assistant_proposals_updated_at
  BEFORE UPDATE ON public.assistant_proposals
  FOR EACH ROW EXECUTE FUNCTION public.handle_campaign_updated_at();

ALTER TABLE public.assistant_proposals REPLICA IDENTITY FULL;

-- The shared GM-only broadcast helper, re-defined with the proposals
-- table's branch: a proposal's campaign is its reply's conversation's
-- campaign, and its rows publish on the same campaign-gm:*:assistant
-- topic the messages use, keyed by their own id.
CREATE OR REPLACE FUNCTION private.broadcast_gm_only_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cid uuid;
  wid uuid;
  family text := 'assistant';
  key_name text := 'id';
  key_value jsonb;
  row_data jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    row_data := to_jsonb(OLD);
  ELSE
    row_data := to_jsonb(NEW);
  END IF;
  key_value := row_data -> key_name;

  IF TG_TABLE_NAME IN ('assistant_conversations', 'assistant_outline_versions') THEN
    cid := (row_data ->> 'campaign_id')::uuid;
    key_name := 'id';
    key_value := row_data -> 'id';
  ELSIF TG_TABLE_NAME = 'assistant_messages' THEN
    SELECT campaign_id INTO cid FROM public.assistant_conversations
    WHERE id = (row_data ->> 'conversation_id')::uuid;
    key_name := 'id';
    key_value := row_data -> 'id';
  ELSIF TG_TABLE_NAME = 'assistant_proposals' THEN
    SELECT c.campaign_id INTO cid
    FROM public.assistant_messages AS m
    JOIN public.assistant_conversations AS c ON c.id = m.conversation_id
    WHERE m.id = (row_data ->> 'message_id')::uuid;
    key_name := 'id';
    key_value := row_data -> 'id';
  ELSIF TG_TABLE_NAME = 'world_location_gm_details' THEN
    SELECT world_id INTO wid FROM public.world_locations
    WHERE id = (row_data ->> 'location_id')::uuid;
    key_name := 'location_id';
    key_value := row_data -> 'location_id';
    family := 'world';
  ELSIF TG_TABLE_NAME = 'world_npc_gm_details' THEN
    SELECT world_id INTO wid FROM public.world_npcs
    WHERE id = (row_data ->> 'npc_id')::uuid;
    key_name := 'npc_id';
    key_value := row_data -> 'npc_id';
    family := 'world';
  ELSIF TG_TABLE_NAME = 'world_plot_steps' THEN
    wid := (row_data ->> 'world_id')::uuid;
    key_name := 'id';
    key_value := row_data -> 'id';
    family := 'world';
  ELSE
    cid := NULL;
  END IF;

  FOR cid IN
    SELECT c.id FROM public.campaigns AS c
    WHERE (cid IS NOT NULL AND c.id = cid)
       OR (wid IS NOT NULL AND c.world_id = wid)
  LOOP
    IF TG_OP = 'DELETE' THEN
      PERFORM private.broadcast_realtime_key_delete(
        'campaign-gm:' || cid || ':' || family, key_name, key_value,
        TG_TABLE_NAME, TG_TABLE_SCHEMA
      );
    ELSE
      PERFORM realtime.broadcast_changes(
        'campaign-gm:' || cid || ':' || family, TG_OP, TG_OP,
        TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
      );
    END IF;
  END LOOP;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS realtime_broadcast_assistant_proposals ON public.assistant_proposals;
CREATE TRIGGER realtime_broadcast_assistant_proposals
  AFTER INSERT OR UPDATE OR DELETE ON public.assistant_proposals
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_gm_only_change();

COMMIT;
