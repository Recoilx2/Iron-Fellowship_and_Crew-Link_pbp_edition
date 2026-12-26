-- World plot steps live updates move to the GM-only broadcast path
-- (ticket #370, PR #620 review round 1). The table migration put
-- world_plot_steps in the supabase_realtime publication with
-- REPLICA IDENTITY FULL for a postgres_changes listener, but
-- postgres_changes policies are not applied to DELETE statements:
-- any signed-in user subscribing to the table would receive the id
-- of every deleted GM-only row (docs/research/
-- supabase-listeners-and-rules.md, ADR 0002: not even the id of a
-- hidden row reaches a player).
--
-- private.broadcast_gm_only_change() is therefore redefined here
-- whole (CREATE OR REPLACE replaces the entire body), copied from
-- 20261128000002_realtime_shared_broadcasts.sql with one added
-- branch: world_plot_steps rows broadcast to
-- campaign-gm:<campaignId>:world for every campaign linked to the
-- step's world -- full rows on INSERT/UPDATE, key-only on DELETE.
-- No shared topic is ever used, and the realtime-auth policy for
-- campaign-gm:* (campaign GMs only) already covers the family, so
-- no realtime-auth change is needed. A world owner with no linked
-- campaign has no topic to join; the client listener's fetch and
-- periodic reconcile keep their rows current, as with the other
-- world listeners.
--
-- The table also leaves the realtime publication and drops back to
-- the default replica identity, so no postgres_changes subscription
-- can stream it at all.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has world_plot_steps; the
-- guards below keep it safe to re-run by hand.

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

  IF TG_TABLE_NAME IN ('assistant_conversations', 'assistant_outline_versions') THEN
    cid := (row_data ->> 'campaign_id')::uuid;
    key_name := 'id';
    key_value := row_data -> 'id';
  ELSIF TG_TABLE_NAME = 'assistant_messages' THEN
    SELECT campaign_id INTO cid FROM public.assistant_conversations
    WHERE id = (row_data ->> 'conversation_id')::uuid;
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

DROP TRIGGER IF EXISTS realtime_broadcast_world_plot_steps ON public.world_plot_steps;
CREATE TRIGGER realtime_broadcast_world_plot_steps
  AFTER INSERT OR UPDATE OR DELETE ON public.world_plot_steps
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_gm_only_change();

ALTER TABLE public.world_plot_steps REPLICA IDENTITY DEFAULT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'world_plot_steps'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime DROP TABLE public.world_plot_steps';
  END IF;
END $$;

COMMIT;
