-- The party token holder (ticket #344, spec #249).
--
-- The tokens table from ticket #335 already carries a holder for the
-- party token, and #339 made the party token itself (one per campaign,
-- GMs move it anywhere). This file adds the handover: a campaign GM
-- assigns the party token to a campaign member, hands it to another
-- member, or takes it back (no holder), by changing only the holder
-- column under the GM update policy from #335. The holder — and only
-- the holder, besides the campaign's GMs — then moves it, and only by
-- changing its cell on a location shared with players: never its
-- location (only GMs move it between locations), never its holder (a
-- player can never change that column), and never by removing it.
--
-- The holder must be a member of the token's campaign, checked by the
-- placement guard against the holder themself, so assigning a
-- non-member is refused. A holder who later leaves the campaign
-- counts as unassigned: the holder policy below also requires the
-- caller to be a member, so their moves stop at once. The checks name
-- the token's own campaign and the holder, never the world GM helper,
-- so a GM or holder of another campaign on the same world gets
-- nothing here.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the #335 tokens table, the #337
-- shared-token helper and the #338 player cell guard. Never edit an
-- applied migration; add a new file instead.

BEGIN;

-- The holder moves the party token like their own token: a member of
-- the token's campaign, the holder named on the row, on a location
-- shared with players (the same shared rule as the tokens select
-- policy). Permissive beside the GM policies from #335, so GMs keep
-- assigning, moving and removing exactly as before.
DROP POLICY IF EXISTS "tokens_update_party_holder" ON public.tokens;
CREATE POLICY "tokens_update_party_holder" ON public.tokens
  FOR UPDATE TO authenticated
  USING (
    private.is_campaign_member(campaign_id)
    AND kind = 'party'
    AND holder_id = (select auth.uid())
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  )
  WITH CHECK (
    private.is_campaign_member(campaign_id)
    AND kind = 'party'
    AND holder_id = (select auth.uid())
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  );

-- A party token's holder must be a member of its campaign. This is the
-- placement guard from #335 with that one check added, so a GM placing
-- or assigning the party token to a non-member is refused; a holder
-- who is named through service-key work (no signed-in person) is not
-- blocked, as in the original guard.
CREATE OR REPLACE FUNCTION private.enforce_token_placement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.campaigns c
    JOIN public.world_locations l ON l.world_id = c.world_id
    WHERE c.id = NEW.campaign_id AND l.id = NEW.location_id
  ) THEN
    RAISE EXCEPTION 'a token must stand on a location of its campaign''s world' USING ERRCODE = '42501';
  END IF;
  IF NEW.kind = 'character' AND NOT EXISTS (
    SELECT 1 FROM public.characters ch
    WHERE ch.id = NEW.character_id AND ch.campaign_id = NEW.campaign_id
  ) THEN
    RAISE EXCEPTION 'a character token must stand for a character of its campaign' USING ERRCODE = '42501';
  END IF;
  IF NEW.kind = 'npc' AND NOT EXISTS (
    SELECT 1 FROM public.world_npcs n
    JOIN public.campaigns c ON n.world_id = c.world_id
    WHERE n.id = NEW.npc_id AND c.id = NEW.campaign_id
  ) THEN
    RAISE EXCEPTION 'an npc token must stand for an npc of its campaign''s world' USING ERRCODE = '42501';
  END IF;
  IF NEW.kind = 'party' AND NEW.holder_id IS NOT NULL AND NOT private.is_campaign_member_as(NEW.campaign_id, NEW.holder_id) THEN
    RAISE EXCEPTION 'a party token holder must be a member of its campaign' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- The cell-only guard from #338, restated for the held party token:
-- a non-GM update may change only the cell (and the updated_at the
-- #335 trigger stamps), never the campaign, location, kind, character,
-- NPC, holder, id or creation time — so the holder cannot hand the
-- token on, take it back or move it to another location, and no player
-- can rewrite the holder column at all. A caller who is a GM of both
-- the old and the new campaign keeps the #335 GM move (assigning and
-- taking back included); service-key work is not blocked, as before.
CREATE OR REPLACE FUNCTION private.enforce_token_player_cell_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF (select auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;
  IF private.is_campaign_gm(OLD.campaign_id)
     AND private.is_campaign_gm(NEW.campaign_id) THEN
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.campaign_id IS DISTINCT FROM OLD.campaign_id
     OR NEW.location_id IS DISTINCT FROM OLD.location_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.character_id IS DISTINCT FROM OLD.character_id
     OR NEW.npc_id IS DISTINCT FROM OLD.npc_id
     OR NEW.holder_id IS DISTINCT FROM OLD.holder_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'players can only move a token by changing its cell' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
