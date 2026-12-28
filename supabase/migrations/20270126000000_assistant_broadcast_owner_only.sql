-- One GM's assistant rows no longer broadcast to the campaign's
-- other GMs (ticket #1233, part of spec #251). The assistant topic
-- campaign-gm:<campaignId>:assistant may be joined by every GM of
-- the campaign, but assistant_conversations, assistant_messages and
-- assistant_proposals are private to their owning GM: their policies
-- admit only that GM, so a co-GM reading one of another GM's rows
-- gets nothing. The broadcast trigger nevertheless published the
-- full row (and, on delete, the key) on that topic, so a co-GM
-- subscribed to it received another GM's chat text, conversation
-- titles and proposed items live — exactly what the policies refuse.
--
-- The fix is at the source, in the trigger: those three tables now
-- publish a payload-free refresh on the same topic (no row, no key),
-- and every assistant listener re-reads through its access rules, so
-- the owning GM still updates live — including a proposal applied or
-- dismissed in another tab — while a co-GM's listener re-reads and
-- sees none of it. assistant_outline_versions stays a full-row
-- broadcast: its rows are shared by all of the campaign's GMs by
-- design. The world and plot-step branches are unchanged.
--
-- private.broadcast_gm_only_change() is re-defined whole (CREATE OR
-- REPLACE replaces the entire body), copied from the current body in
-- 20270123000000_assistant_proposals.sql — every branch it carries —
-- with the private assistant tables switched to the refresh publish.
-- Applied migrations are never edited.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order; the CREATE OR REPLACE keeps it safe to
-- re-run by hand. private.broadcast_realtime_refresh already exists
-- (20261128000002_realtime_shared_broadcasts.sql) and sends only
-- {kind: 'refresh'} on a private topic.

BEGIN;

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

  IF TG_TABLE_NAME = 'assistant_conversations' THEN
    cid := (row_data ->> 'campaign_id')::uuid;
    key_name := 'id';
    key_value := row_data -> 'id';
  ELSIF TG_TABLE_NAME = 'assistant_outline_versions' THEN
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
    IF TG_TABLE_NAME IN ('assistant_conversations', 'assistant_messages', 'assistant_proposals') THEN
      -- Owner-only rows: a payload-free refresh, never the row or
      -- its key — the topic admits every campaign GM, the tables
      -- admit only the owner (#1233).
      PERFORM private.broadcast_realtime_refresh(
        'campaign-gm:' || cid || ':' || family
      );
    ELSIF TG_OP = 'DELETE' THEN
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

COMMIT;
