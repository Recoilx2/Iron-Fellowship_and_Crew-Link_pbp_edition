-- Live token changes (ticket #337, spec #249).
--
-- A token change on a campaign's map reaches everyone who may see that
-- token, through the private shared-data broadcasts of ADR 0002. The
-- trigger publishes on the existing locations topic family: a token a
-- player may read (the same rule as the tokens select policy from
-- #335/#343: its location shared with players and, for an NPC token,
-- its NPC shared too) goes to campaign-shared:<campaignId>:locations;
-- every other token change goes only to
-- campaign-gm:<campaignId>:locations, so a hidden token's row never
-- reaches a player. A token that stops being readable (its location
-- or NPC changed to a hidden one) sends a key-only delete to the
-- shared topic so listening players drop it, then the full row to the
-- GM topic so GMs keep it. DELETEs of a readable token broadcast the
-- row on the shared topic; hidden DELETEs send just the key to GMs.
--
-- Sharing itself is not a token change, so a second trigger refreshes
-- the shared locations topic when a location or NPC starts or stops
-- being shared with players, and when one is deleted (its tokens
-- cascade away). Token listeners re-fetch through row
-- level security on that refresh: a player drops the tokens they can
-- no longer read (and regains them when sharing returns), a GM's
-- re-fetch still returns every token, and a member removed from the
-- campaign re-fetches to nothing (the membership trigger already
-- refreshes the locations family, which this file reuses).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the #335 tokens table. Never
-- edit an applied migration; add a new file instead.

BEGIN;

-- The tokens read rule for players, on the token's own campaign: the
-- location shared with players, and an NPC token's NPC shared too,
-- both in the campaign's world. Character and party tokens (no NPC)
-- are decided by the location alone.
CREATE OR REPLACE FUNCTION private.is_token_shared_with_players(
  p_campaign_id uuid, p_location_id uuid, p_npc_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.world_locations l
    JOIN public.campaigns c ON l.world_id = c.world_id
    WHERE l.id = p_location_id AND c.id = p_campaign_id AND l.shared_with_players
  ) AND (
    p_npc_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.world_npcs n
      JOIN public.campaigns c ON n.world_id = c.world_id
      WHERE n.id = p_npc_id AND c.id = p_campaign_id AND n.shared_with_players
    )
  );
$$;

-- Token rows go out as hand-built realtime.send payloads in the
-- broadcast_changes shape ({operation, table, schema, record,
-- old_record} at the operation event). CI showed
-- realtime.broadcast_changes silently dropping token rows — even
-- with REPLICA IDENTITY FULL and supabase_realtime publication
-- membership, the parity every other broadcast_changes table has —
-- while the realtime.send refresh/key-delete helpers on the same
-- topics delivered. This is the same send broadcast_changes itself
-- makes (docs/research/supabase-listeners-and-rules.md).
CREATE OR REPLACE FUNCTION private.broadcast_token_row(
  topic text, operation text, new_record jsonb, old_record jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object(
      'operation', operation,
      'table', 'tokens',
      'schema', 'public',
      'record', new_record,
      'old_record', old_record
    ),
    operation,
    topic,
    true
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.broadcast_token_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cid uuid;
  was_visible boolean;
  is_visible boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    cid := OLD.campaign_id;
    was_visible := private.is_token_shared_with_players(
      OLD.campaign_id, OLD.location_id, OLD.npc_id
    );
    is_visible := false;
  ELSE
    cid := NEW.campaign_id;
    is_visible := private.is_token_shared_with_players(
      NEW.campaign_id, NEW.location_id, NEW.npc_id
    );
    was_visible := TG_OP = 'UPDATE' AND private.is_token_shared_with_players(
      OLD.campaign_id, OLD.location_id, OLD.npc_id
    );
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF was_visible THEN
      PERFORM private.broadcast_token_row(
        'campaign-shared:' || cid || ':locations', TG_OP,
        NULL, to_jsonb(OLD)
      );
    END IF;
    -- Key only, GM topic only for a hidden token: even its id stays
    -- with GMs.
    PERFORM private.broadcast_realtime_key_delete(
      'campaign-gm:' || cid || ':locations', 'id',
      to_jsonb(OLD) -> 'id', TG_TABLE_NAME, TG_TABLE_SCHEMA
    );
    RETURN OLD;
  END IF;

  -- The token was readable and stops being: players drop it by key,
  -- then GMs receive the full row on their own topic.
  IF TG_OP = 'UPDATE' AND was_visible AND NOT is_visible THEN
    PERFORM private.broadcast_realtime_key_delete(
      'campaign-shared:' || cid || ':locations', 'id',
      to_jsonb(OLD) -> 'id', TG_TABLE_NAME, TG_TABLE_SCHEMA
    );
  END IF;

  IF is_visible THEN
    PERFORM private.broadcast_token_row(
      'campaign-shared:' || cid || ':locations', TG_OP, to_jsonb(NEW),
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END
    );
  ELSE
    PERFORM private.broadcast_token_row(
      'campaign-gm:' || cid || ':locations', TG_OP, to_jsonb(NEW),
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END
    );
  END IF;
  RETURN NEW;
END;
$$;

-- A location or NPC starting or stopping being shared changes which
-- tokens players may read without any token row changing. Refresh the
-- shared locations topic of every campaign on the world so token
-- listeners re-fetch through row level security.
CREATE OR REPLACE FUNCTION private.broadcast_token_visibility_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  changed_row record;
  wid uuid;
  cid uuid;
  scope jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Deleting the parent cascades its tokens away; refresh so a
    -- listening player drops them at once instead of on reconcile.
    changed_row := OLD;
  ELSE
    IF OLD.shared_with_players IS NOT DISTINCT FROM NEW.shared_with_players THEN
      RETURN NEW;
    END IF;
    changed_row := NEW;
  END IF;
  wid := changed_row.world_id;
  FOR cid IN SELECT id FROM public.campaigns WHERE world_id = wid LOOP
    IF TG_TABLE_NAME = 'world_locations' THEN
      scope := jsonb_build_object('campaign_id', cid, 'location_id', changed_row.id);
    ELSE
      scope := jsonb_build_object('campaign_id', cid, 'npc_id', changed_row.id);
    END IF;
    PERFORM private.broadcast_realtime_refresh(
      'campaign-shared:' || cid || ':locations', scope
    );
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS realtime_broadcast_tokens ON public.tokens;
CREATE TRIGGER realtime_broadcast_tokens
  AFTER INSERT OR UPDATE OR DELETE ON public.tokens
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_token_change();

DROP TRIGGER IF EXISTS realtime_broadcast_token_visibility_on_locations ON public.world_locations;
CREATE TRIGGER realtime_broadcast_token_visibility_on_locations
  AFTER UPDATE OF shared_with_players OR DELETE ON public.world_locations
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_token_visibility_change();

DROP TRIGGER IF EXISTS realtime_broadcast_token_visibility_on_npcs ON public.world_npcs;
CREATE TRIGGER realtime_broadcast_token_visibility_on_npcs
  AFTER UPDATE OF shared_with_players OR DELETE ON public.world_npcs
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_token_visibility_change();

COMMIT;
