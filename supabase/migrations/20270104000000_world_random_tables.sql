-- A world's random tables (ticket #390, spec #250): the playset
-- random table shape (ticket #366) in a world table -- a name, a
-- sharing flag, a die size (null is the default d100) and the
-- ordered rows (roll range low/high and result text) as a JSON
-- array, so copying a playset into a world is a straight copy. The
-- copy ticket (#372) fills the table; until then rows arrive
-- through the world random tables API module. The range check runs
-- in the API module, never here (#483) -- this table stores what it
-- is given.
--
-- Access: the read and write rules follow the world's existing
-- helpers, like lore. World GMs (the world's owners and the GMs of
-- campaigns linked to it -- see private.is_world_gm) may read and
-- write every row; a viewer in a linked campaign (see
-- private.is_world_viewer) reads only rows shared with players;
-- anyone else reads none. Signed out, nothing is readable or
-- writable: no grant or policy names the anon role.
--
-- Live updates ride the shared-broadcast path, not
-- postgres_changes: policies do not filter DELETEs there, so a
-- player subscribing to this table would learn the ids of deleted
-- hidden tables (ADR 0002). private.broadcast_world_change() is
-- therefore redefined here whole (CREATE OR REPLACE replaces the
-- entire body), copied from
-- 20261128000002_realtime_shared_broadcasts.sql with three changes:
-- world_random_tables rows publish on the new
-- campaign-shared:<campaignId>:world_random_tables /
-- campaign-gm:<campaignId>:world_random_tables families (shared
-- rows only ever to the shared topic, hidden rows and hidden
-- DELETE keys only to GMs); visibility is read from OLD as well as
-- NEW, so a table that stops being shared sends a key-only delete
-- to the shared topic and players drop it at once (the token
-- broadcast pattern from 20261217000000_token_broadcasts.sql); and
-- the trigger at the foot of this file publishes them. The
-- realtime-auth policies for campaign-shared:* / campaign-gm:*
-- already cover any family suffix, so no realtime-auth change is
-- needed. private.broadcast_membership_refresh() is likewise
-- redefined whole with the new family added to its list, so a
-- removed member's listener re-fetches at once instead of waiting
-- for the reconcile tick. A world with no linked campaign has no
-- topic; the client listener's fetch and periodic reconcile keep
-- the owner's rows current, as with the other world listeners.
--
-- Deleting a random table removes just its row: it has no notes,
-- GM details or stored images.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the worlds table; the
-- guards below keep it safe to re-run by hand.

BEGIN;

-- Random tables: name, sharing flag, die size (null is the default
-- d100) and the ordered rows as a JSON array.
CREATE TABLE IF NOT EXISTS public.world_random_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES public.worlds (id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  shared_with_players boolean NOT NULL DEFAULT true,
  die_size integer NULL,
  rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS world_random_tables_by_world
  ON public.world_random_tables (world_id, created_at);

ALTER TABLE public.world_random_tables ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_random_tables_select_gm_or_shared" ON public.world_random_tables;
CREATE POLICY "world_random_tables_select_gm_or_shared" ON public.world_random_tables
  FOR SELECT TO authenticated USING (
    private.is_world_gm(world_id)
    OR (shared_with_players AND private.is_world_viewer(world_id))
  );

DROP POLICY IF EXISTS "world_random_tables_insert_gm" ON public.world_random_tables;
CREATE POLICY "world_random_tables_insert_gm" ON public.world_random_tables
  FOR INSERT TO authenticated WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_random_tables_update_gm" ON public.world_random_tables;
CREATE POLICY "world_random_tables_update_gm" ON public.world_random_tables
  FOR UPDATE TO authenticated
  USING (
    private.is_world_gm(world_id)
  )
  WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_random_tables_delete_gm" ON public.world_random_tables;
CREATE POLICY "world_random_tables_delete_gm" ON public.world_random_tables
  FOR DELETE TO authenticated USING (
    private.is_world_gm(world_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.world_random_tables TO authenticated;

DROP TRIGGER IF EXISTS world_random_tables_updated_at ON public.world_random_tables;
CREATE TRIGGER world_random_tables_updated_at
  BEFORE UPDATE ON public.world_random_tables
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

-- A random table never moves worlds by a direct update.
CREATE OR REPLACE FUNCTION private.reject_world_random_table_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.world_id IS DISTINCT FROM NEW.world_id THEN
    RAISE EXCEPTION 'a world random table cannot move to another world' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_random_tables_world_immutable ON public.world_random_tables;
CREATE TRIGGER world_random_tables_world_immutable
  BEFORE UPDATE OF world_id ON public.world_random_tables
  FOR EACH ROW EXECUTE FUNCTION private.reject_world_random_table_world_change();

-- World data can be linked to several campaigns. Rows hidden from
-- players (or a world's GM-only notes/details) only ever reach
-- campaign-gm:*.
CREATE OR REPLACE FUNCTION private.broadcast_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  wid uuid;
  cid uuid;
  family text;
  was_visible boolean;
  is_visible boolean;
BEGIN
  family := CASE TG_TABLE_NAME
    WHEN 'worlds' THEN 'world'
    WHEN 'world_locations' THEN 'locations'
    WHEN 'world_lore' THEN 'lore'
    WHEN 'world_npcs' THEN 'npcs'
    WHEN 'world_random_tables' THEN 'world_random_tables'
    WHEN 'world_notes' THEN 'world'
    ELSE 'world'
  END;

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

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS realtime_broadcast_world_random_tables ON public.world_random_tables;
CREATE TRIGGER realtime_broadcast_world_random_tables
  AFTER INSERT OR UPDATE OR DELETE ON public.world_random_tables
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change();

-- Membership loss is a JOIN-time decision in Realtime: an already
-- joined socket keeps receiving broadcasts. Publishing a refresh on
-- every canonical topic of the campaign makes the listener
-- re-fetch immediately instead of waiting for the 10 s reconcile
-- backstop. Copied whole from
-- 20261128000002_realtime_shared_broadcasts.sql with the
-- world_random_tables family added.
CREATE OR REPLACE FUNCTION private.broadcast_membership_refresh()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cid uuid;
  family text;
  ch record;
BEGIN
  cid := OLD.campaign_id;
  FOREACH family IN ARRAY ARRAY[
    'notes', 'world', 'locations', 'npcs', 'lore', 'world_random_tables', 'chat', 'assistant'
  ] LOOP
    PERFORM private.broadcast_realtime_refresh(
      'campaign-shared:' || cid || ':' || family,
      jsonb_build_object('campaign_id', cid)
    );
    PERFORM private.broadcast_realtime_refresh(
      'campaign-gm:' || cid || ':' || family,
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

COMMIT;
