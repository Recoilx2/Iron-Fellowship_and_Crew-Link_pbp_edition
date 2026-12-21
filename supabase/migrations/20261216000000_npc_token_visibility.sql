-- NPC token visibility (ticket #343, spec #249).
--
-- The tokens table from ticket #335 already stands for an NPC, and its
-- placement guard already ties an NPC token to an NPC of the campaign's
-- world. What it does not do is keep a hidden NPC off the map players
-- see: a player member read every token on a location shared with
-- players, NPC tokens included. This file replaces that select policy:
-- a player reads an NPC token only when the token's location and the
-- NPC are both shared with players (the NPC's shared_with_players),
-- checked in row-level security on the token's own campaign.
--
-- It also keeps an NPC on a location at most once per campaign: the
-- same NPC may still stand on another location of the campaign. GMs of
-- the campaign still place, move and remove NPC tokens; players and
-- outsiders still write nothing (those policies are unchanged).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the #335 tokens table. Never edit
-- an applied migration; add a new file instead.

BEGIN;

-- An NPC stands on one location of a campaign at most once. An NPC with
-- no token (npc_id null on character and party tokens) is unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS tokens_one_npc_per_location_per_campaign
  ON public.tokens (campaign_id, location_id, npc_id)
  WHERE npc_id IS NOT NULL;

-- GMs of the token's campaign read every token. Other members read a
-- token on a location shared with players, and an NPC token only when
-- its NPC is also shared with players and belongs to the same campaign's
-- world as the location. Character and party tokens have no NPC, so the
-- location's sharing alone decides for them. The checks name the row's
-- own campaign, never the world, so a GM of another campaign linked to
-- the same world gets nothing.
DROP POLICY IF EXISTS "tokens_select_gm_or_shared_member" ON public.tokens;
CREATE POLICY "tokens_select_gm_or_shared_member" ON public.tokens
  FOR SELECT TO authenticated USING (
    private.is_campaign_gm(campaign_id)
    OR (
      private.is_campaign_member(campaign_id)
      AND EXISTS (
        SELECT 1 FROM public.world_locations l
        JOIN public.campaigns c ON l.world_id = c.world_id
        WHERE l.id = location_id AND c.id = campaign_id AND l.shared_with_players
      )
      AND (
        npc_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.world_npcs n
          JOIN public.campaigns c ON n.world_id = c.world_id
          WHERE n.id = npc_id AND c.id = campaign_id AND n.shared_with_players
        )
      )
    )
  );

COMMIT;
