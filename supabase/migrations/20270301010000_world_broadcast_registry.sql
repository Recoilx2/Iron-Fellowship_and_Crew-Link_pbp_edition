-- World live updates register per table (ticket #800, spec #708):
-- a new world table no longer means rewriting the broadcast
-- function. private.broadcast_world_change(family, rule) is the
-- one generic world broadcast trigger: the topic family and the
-- visibility rule arrive as trigger arguments, and the function
-- never branches on the table name. A world table registers with
-- one row in private.world_broadcast_registry (table, family,
-- rule) and one trigger passing its family and rule -- the data
-- tickets for the new world kinds use exactly that.
--
-- Rules: 'players_see_revealed' publishes revealed rows (read
-- from a shared_with_players flag, or NOT gm_only where a table
-- has no such flag) on campaign-shared:<campaignId>:<family>,
-- every other row on campaign-gm:<campaignId>:<family>, and a
-- row hidden again sends a key-only delete on the shared topic
-- so players drop it at once (the behaviour
-- 20270104000000_world_random_tables.sql gave the shared
-- function); 'gm_only' never touches a shared topic -- full rows
-- on campaign-gm:*, key-only deletes. The world a row belongs to
-- is its world_id, or its own id for the worlds table itself;
-- GM-only detail rows reach their world through the parent row
-- their location_id / npc_id names, keyed by that column on
-- delete, as the old GM-only branches did.
--
-- Every world table that broadcasts through the old
-- private.broadcast_world_change() or through a world branch of
-- private.broadcast_gm_only_change() moves onto the argument
-- form here, keeping its family name, its topics and its
-- behaviour. Postgres forbids declared arguments on trigger
-- functions, so the function is declared with none and reads
-- its family and rule from TG_ARGV; the GM-only function keeps
-- only its assistant tables (owner-only refresh included,
-- #1233). ADR 0002's three pieces (policy,
-- trigger, client binding) still apply to every family; this
-- changes only how the trigger is written. No client change:
-- topic names and payloads stay the same.
--
-- private.broadcast_membership_refresh() reads the families it
-- refreshes from the registry (plus the non-world notes, chat
-- and assistant families, which are not world tables), instead
-- of naming the world families itself.
--
-- The registry is private with no grants: only the SECURITY
-- DEFINER broadcast functions read it. This file runs once in
-- filename order, after every migration that created the tables
-- and triggers it rewrites; its guards keep it safe to re-run
-- by hand. Applied migrations are never edited.
--
-- Conventions: see supabase/migrations/README.md.

BEGIN;

CREATE TABLE IF NOT EXISTS private.world_broadcast_registry (
  table_name text PRIMARY KEY,
  family text NOT NULL,
  rule text NOT NULL CHECK (rule IN ('players_see_revealed', 'gm_only'))
);

REVOKE ALL ON private.world_broadcast_registry FROM PUBLIC;
REVOKE ALL ON private.world_broadcast_registry FROM anon, authenticated;

INSERT INTO private.world_broadcast_registry (table_name, family, rule) VALUES
  ('worlds', 'world', 'players_see_revealed'),
  ('world_locations', 'locations', 'players_see_revealed'),
  ('world_lore', 'lore', 'players_see_revealed'),
  ('world_npcs', 'npcs', 'players_see_revealed'),
  ('world_notes', 'world', 'players_see_revealed'),
  ('world_random_tables', 'world_random_tables', 'players_see_revealed'),
  ('world_location_gm_details', 'world', 'gm_only'),
  ('world_npc_gm_details', 'world', 'gm_only'),
  ('world_plot_steps', 'world', 'gm_only')
ON CONFLICT (table_name) DO UPDATE
  SET family = EXCLUDED.family, rule = EXCLUDED.rule;

-- The one generic world broadcast trigger. The revealed branch
-- is copied from the current body in
-- 20270104000000_world_random_tables.sql with the table-name
-- family case replaced by the family argument; the GM-only
-- branch carries the world behaviour of the current
-- private.broadcast_gm_only_change() (20270126000000), resolved
-- from the row's own columns instead of its table name. The
-- family and rule are the trigger's arguments (TG_ARGV): a
-- trigger function cannot declare arguments of its own.
CREATE OR REPLACE FUNCTION private.broadcast_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  family text := TG_ARGV[0];
  rule text := TG_ARGV[1];
  wid uuid;
  cid uuid;
  was_visible boolean;
  is_visible boolean;
  key_name text := 'id';
  key_value jsonb;
  row_data jsonb;
BEGIN
  IF TG_NARGS <> 2 THEN
    RAISE EXCEPTION 'world broadcast needs a family and a rule argument' USING ERRCODE = '23514';
  END IF;

  IF rule = 'players_see_revealed' THEN
    IF TG_OP = 'DELETE' THEN
      wid := COALESCE(
        (to_jsonb(OLD) ->> 'world_id')::uuid,
        (to_jsonb(OLD) ->> 'id')::uuid
      );
      was_visible := COALESCE(
        (to_jsonb(OLD) ->> 'shared_with_players')::boolean,
        NOT COALESCE((to_jsonb(OLD) ->> 'gm_only')::boolean, false),
        true
      );
      is_visible := false;
    ELSE
      wid := COALESCE(
        (to_jsonb(NEW) ->> 'world_id')::uuid,
        (to_jsonb(NEW) ->> 'id')::uuid
      );
      was_visible := COALESCE(
        (to_jsonb(OLD) ->> 'shared_with_players')::boolean,
        NOT COALESCE((to_jsonb(OLD) ->> 'gm_only')::boolean, false),
        true
      );
      is_visible := COALESCE(
        (to_jsonb(NEW) ->> 'shared_with_players')::boolean,
        NOT COALESCE((to_jsonb(NEW) ->> 'gm_only')::boolean, false),
        true
      );
      -- An INSERT has no readable OLD row: the visibility it was
      -- compared against is the new row's own, so nothing is dropped.
      IF TG_OP = 'INSERT' THEN
        was_visible := is_visible;
      END IF;
    END IF;

    FOR cid IN SELECT id FROM public.campaigns WHERE world_id = wid LOOP
      IF TG_OP = 'DELETE' THEN
        IF was_visible THEN
          PERFORM realtime.broadcast_changes(
            'campaign-shared:' || cid || ':' || family, TG_OP, TG_OP,
            TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
          );
        END IF;
        -- Key only, GM topic only: even a hidden row's id stays with GMs.
        PERFORM private.broadcast_realtime_key_delete(
          'campaign-gm:' || cid || ':' || family, 'id',
          to_jsonb(OLD) -> 'id', TG_TABLE_NAME, TG_TABLE_SCHEMA
        );
      -- The row was readable and stops being: players drop it by
      -- key on the shared topic, while GMs still find it through
      -- their own fetch.
      ELSIF TG_OP = 'UPDATE' AND was_visible AND NOT is_visible THEN
        PERFORM private.broadcast_realtime_key_delete(
          'campaign-shared:' || cid || ':' || family, 'id',
          to_jsonb(OLD) -> 'id', TG_TABLE_NAME, TG_TABLE_SCHEMA
        );
        PERFORM realtime.broadcast_changes(
          'campaign-gm:' || cid || ':' || family, TG_OP, TG_OP,
          TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
        );
      ELSIF is_visible THEN
        PERFORM realtime.broadcast_changes(
          'campaign-shared:' || cid || ':' || family, TG_OP, TG_OP,
          TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
        );
      ELSE
        PERFORM realtime.broadcast_changes(
          'campaign-gm:' || cid || ':' || family, TG_OP, TG_OP,
          TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
        );
      END IF;
    END LOOP;
  ELSIF rule = 'gm_only' THEN
    IF TG_OP = 'DELETE' THEN
      row_data := to_jsonb(OLD);
    ELSE
      row_data := to_jsonb(NEW);
    END IF;
    key_value := row_data -> 'id';

    IF row_data ? 'world_id' THEN
      wid := (row_data ->> 'world_id')::uuid;
    ELSIF row_data ? 'location_id' THEN
      SELECT world_id INTO wid FROM public.world_locations
      WHERE id = (row_data ->> 'location_id')::uuid;
      key_name := 'location_id';
      key_value := row_data -> 'location_id';
    ELSIF row_data ? 'npc_id' THEN
      SELECT world_id INTO wid FROM public.world_npcs
      WHERE id = (row_data ->> 'npc_id')::uuid;
      key_name := 'npc_id';
      key_value := row_data -> 'npc_id';
    END IF;

    FOR cid IN SELECT id FROM public.campaigns WHERE world_id = wid LOOP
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
  ELSE
    RAISE EXCEPTION 'unknown world broadcast rule %', rule USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- The GM-only helper keeps only the assistant tables it still
-- serves, copied from the current body in
-- 20270126000000_assistant_broadcast_owner_only.sql with the
-- world branches removed (they broadcast through the argument
-- form above now). The owner-only tables still publish a
-- payload-free refresh, never the row or its key (#1233).
CREATE OR REPLACE FUNCTION private.broadcast_gm_only_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cid uuid;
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
  ELSE
    cid := NULL;
  END IF;

  FOR cid IN
    SELECT c.id FROM public.campaigns AS c
    WHERE cid IS NOT NULL AND c.id = cid
  LOOP
    IF TG_TABLE_NAME IN ('assistant_conversations', 'assistant_messages', 'assistant_proposals') THEN
      -- Owner-only rows: a payload-free refresh, never the row or
      -- its key -- the topic admits every campaign GM, the tables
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

-- Membership loss is a JOIN-time decision in Realtime: an already
-- joined socket keeps receiving broadcasts. Publishing a refresh
-- on every canonical topic of the campaign makes the listener
-- re-fetch immediately instead of waiting for the 10 s reconcile
-- backstop. The world families come from the registry; notes,
-- chat and assistant are not world tables and stay named here.
CREATE OR REPLACE FUNCTION private.broadcast_membership_refresh()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cid uuid;
  fam text;
  ch record;
BEGIN
  cid := OLD.campaign_id;
  FOR fam IN
    SELECT DISTINCT f FROM (
      SELECT r.family AS f FROM private.world_broadcast_registry AS r
      UNION ALL
      SELECT unnest(ARRAY['notes', 'chat', 'assistant'])
    ) AS families
  LOOP
    PERFORM private.broadcast_realtime_refresh(
      'campaign-shared:' || cid || ':' || fam,
      jsonb_build_object('campaign_id', cid)
    );
    PERFORM private.broadcast_realtime_refresh(
      'campaign-gm:' || cid || ':' || fam,
      jsonb_build_object('campaign_id', cid)
    );
  END LOOP;
  FOR ch IN SELECT id FROM public.chat_channels WHERE campaign_id = cid LOOP
    PERFORM private.broadcast_realtime_refresh(
      'channel-shared:' || ch.id, jsonb_build_object('campaign_id', cid)
    );
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS realtime_broadcast_worlds ON public.worlds;
CREATE TRIGGER realtime_broadcast_worlds
  AFTER INSERT OR UPDATE OR DELETE ON public.worlds
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('world', 'players_see_revealed');

DROP TRIGGER IF EXISTS realtime_broadcast_world_locations ON public.world_locations;
CREATE TRIGGER realtime_broadcast_world_locations
  AFTER INSERT OR UPDATE OR DELETE ON public.world_locations
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('locations', 'players_see_revealed');

DROP TRIGGER IF EXISTS realtime_broadcast_world_lore ON public.world_lore;
CREATE TRIGGER realtime_broadcast_world_lore
  AFTER INSERT OR UPDATE OR DELETE ON public.world_lore
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('lore', 'players_see_revealed');

DROP TRIGGER IF EXISTS realtime_broadcast_world_npcs ON public.world_npcs;
CREATE TRIGGER realtime_broadcast_world_npcs
  AFTER INSERT OR UPDATE OR DELETE ON public.world_npcs
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('npcs', 'players_see_revealed');

DROP TRIGGER IF EXISTS realtime_broadcast_world_notes ON public.world_notes;
CREATE TRIGGER realtime_broadcast_world_notes
  AFTER INSERT OR UPDATE OR DELETE ON public.world_notes
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('world', 'players_see_revealed');

DROP TRIGGER IF EXISTS realtime_broadcast_world_random_tables ON public.world_random_tables;
CREATE TRIGGER realtime_broadcast_world_random_tables
  AFTER INSERT OR UPDATE OR DELETE ON public.world_random_tables
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('world_random_tables', 'players_see_revealed');

DROP TRIGGER IF EXISTS realtime_broadcast_world_location_gm_details ON public.world_location_gm_details;
CREATE TRIGGER realtime_broadcast_world_location_gm_details
  AFTER INSERT OR UPDATE OR DELETE ON public.world_location_gm_details
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('world', 'gm_only');

DROP TRIGGER IF EXISTS realtime_broadcast_world_npc_gm_details ON public.world_npc_gm_details;
CREATE TRIGGER realtime_broadcast_world_npc_gm_details
  AFTER INSERT OR UPDATE OR DELETE ON public.world_npc_gm_details
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('world', 'gm_only');

DROP TRIGGER IF EXISTS realtime_broadcast_world_plot_steps ON public.world_plot_steps;
CREATE TRIGGER realtime_broadcast_world_plot_steps
  AFTER INSERT OR UPDATE OR DELETE ON public.world_plot_steps
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('world', 'gm_only');

COMMIT;
