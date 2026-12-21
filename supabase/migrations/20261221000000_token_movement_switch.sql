-- The GM token movement switch (ticket #387, spec #249).
--
-- A per-campaign switch, on by default, that a GM flips from the
-- location map's toolbar. While it is off, no player moves, places or
-- hands on any token — their own character's token and the party
-- token they hold included — and the player map shows movement locked
-- by the GM. GMs move everything either way: their policies from
-- #335 are untouched below, and the switch only gates the player and
-- party-holder policies from #338 and #344, which are restated here
-- with the extra condition. Only campaign GMs change the switch: the
-- campaigns update policy lets any member update the row, so a trigger
-- refuses a non-GM changing the column (service-key work with no
-- signed-in person is not blocked, as in the token guards).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the campaigns table, the #335
-- tokens table and the #338/#344 player and holder policies. Never
-- edit an applied migration; add a new file instead.

BEGIN;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS players_move_tokens boolean NOT NULL DEFAULT true;

-- Whether players may move tokens in one campaign right now: the
-- switch must stand on the campaign row. A campaign with no such row
-- (deleted, or not yet created) allows nothing.
CREATE OR REPLACE FUNCTION private.players_can_move_tokens(p_campaign_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.campaigns
    WHERE id = p_campaign_id AND players_move_tokens
  );
$$;

-- The #338 placement policy, restated with the switch: a member
-- places their own character's token only while players may move
-- tokens in that campaign.
DROP POLICY IF EXISTS "tokens_insert_player_own" ON public.tokens;
CREATE POLICY "tokens_insert_player_own" ON public.tokens
  FOR INSERT TO authenticated WITH CHECK (
    private.players_can_move_tokens(campaign_id)
    AND private.is_campaign_member(campaign_id)
    AND kind = 'character'
    AND private.is_own_character_in_campaign(character_id, campaign_id)
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  );

-- The #338 move policy, restated with the switch in both clauses, so
-- a player cannot move their own token while the switch is off.
DROP POLICY IF EXISTS "tokens_update_player_own" ON public.tokens;
CREATE POLICY "tokens_update_player_own" ON public.tokens
  FOR UPDATE TO authenticated
  USING (
    private.players_can_move_tokens(campaign_id)
    AND private.is_campaign_member(campaign_id)
    AND kind = 'character'
    AND private.is_own_character_in_campaign(character_id, campaign_id)
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  )
  WITH CHECK (
    private.players_can_move_tokens(campaign_id)
    AND private.is_campaign_member(campaign_id)
    AND kind = 'character'
    AND private.is_own_character_in_campaign(character_id, campaign_id)
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  );

-- The #344 holder policy, restated with the switch in both clauses,
-- so the holder cannot move the party token while the switch is off.
DROP POLICY IF EXISTS "tokens_update_party_holder" ON public.tokens;
CREATE POLICY "tokens_update_party_holder" ON public.tokens
  FOR UPDATE TO authenticated
  USING (
    private.players_can_move_tokens(campaign_id)
    AND private.is_campaign_member(campaign_id)
    AND kind = 'party'
    AND holder_id = (select auth.uid())
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  )
  WITH CHECK (
    private.players_can_move_tokens(campaign_id)
    AND private.is_campaign_member(campaign_id)
    AND kind = 'party'
    AND holder_id = (select auth.uid())
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  );

-- Only campaign GMs change the switch. Members may update the
-- campaign row freely (the campaigns update policy), so this guard
-- refuses any signed-in non-GM update that changes the column; a GM
-- of the campaign passes, and service-key work (no signed-in person)
-- is not blocked, as in the token guards.
CREATE OR REPLACE FUNCTION public.keep_token_movement_switch_gm_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.players_move_tokens IS DISTINCT FROM OLD.players_move_tokens THEN
    IF (select auth.uid()) IS NULL THEN
      RETURN NEW;
    END IF;
    IF NOT private.is_campaign_gm(OLD.id) THEN
      RAISE EXCEPTION 'only campaign GMs can change whether players move tokens' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS campaigns_keep_token_movement_switch_gm_only ON public.campaigns;
CREATE TRIGGER campaigns_keep_token_movement_switch_gm_only
  BEFORE UPDATE ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.keep_token_movement_switch_gm_only();

COMMIT;
