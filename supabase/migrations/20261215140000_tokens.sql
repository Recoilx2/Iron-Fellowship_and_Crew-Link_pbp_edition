-- Tokens on a location's hex map (ticket #335, spec #249).
--
-- A token is a marker for one campaign on one location of that campaign's
-- world: kind (character, NPC or party), the character or NPC it stands
-- for, its map cell (row and column), and a holder for the party token
-- (assigned by a later ticket). A world can be linked to several
-- campaigns, so tokens belong to the campaign as well as the location:
-- one campaign's tokens never show in, or can be changed from, another.
--
-- Row-level security checks campaign GM and campaign membership on the
-- token's own campaign, never the world GM helper (it passes for a GM of
-- any campaign linked to the world). GMs of the campaign place, move and
-- remove tokens; players read tokens only on locations shared with
-- players; outsiders read and write nothing. Losing GM status or leaving
-- the campaign cuts access off at once. Deleting the campaign, the
-- location, the character or the NPC removes its tokens by cascade.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against an empty database; the guards below keep it safe to re-run by
-- hand. It runs after the campaigns, campaign members, characters and
-- worlds migrations, whose tables and GM checks it reuses. Never edit an
-- applied migration; add a new file instead.

BEGIN;

CREATE TABLE IF NOT EXISTS public.tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES public.campaigns (id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.world_locations (id) ON DELETE CASCADE,
  kind text NOT NULL,
  character_id uuid NULL REFERENCES public.characters (id) ON DELETE CASCADE,
  npc_id uuid NULL REFERENCES public.world_npcs (id) ON DELETE CASCADE,
  holder_id uuid NULL REFERENCES auth.users (id) ON DELETE SET NULL,
  cell_row integer NOT NULL,
  cell_col integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tokens_kind_valid CHECK (kind IN ('character', 'npc', 'party')),
  CONSTRAINT tokens_kind_subject CHECK (
    (kind = 'character' AND character_id IS NOT NULL AND npc_id IS NULL AND holder_id IS NULL)
    OR (kind = 'npc' AND npc_id IS NOT NULL AND character_id IS NULL AND holder_id IS NULL)
    OR (kind = 'party' AND character_id IS NULL AND npc_id IS NULL)
  ),
  CONSTRAINT tokens_cell_valid CHECK (cell_row >= 0 AND cell_col >= 0)
);

CREATE INDEX IF NOT EXISTS tokens_by_campaign_location
  ON public.tokens (campaign_id, location_id);

-- A character stands on the map at most once per campaign.
CREATE UNIQUE INDEX IF NOT EXISTS tokens_one_per_character_per_campaign
  ON public.tokens (campaign_id, character_id)
  WHERE character_id IS NOT NULL;

ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;

-- GMs of the token's campaign read every token; other members read only
-- tokens on locations shared with players (and in their campaign's
-- world). The checks name the row's own campaign, never the world, so a
-- GM of another campaign linked to the same world gets nothing.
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
    )
  );

DROP POLICY IF EXISTS "tokens_insert_gm" ON public.tokens;
CREATE POLICY "tokens_insert_gm" ON public.tokens
  FOR INSERT TO authenticated WITH CHECK (
    private.is_campaign_gm(campaign_id)
  );

DROP POLICY IF EXISTS "tokens_update_gm" ON public.tokens;
CREATE POLICY "tokens_update_gm" ON public.tokens
  FOR UPDATE TO authenticated
  USING (
    private.is_campaign_gm(campaign_id)
  )
  WITH CHECK (
    private.is_campaign_gm(campaign_id)
  );

DROP POLICY IF EXISTS "tokens_delete_gm" ON public.tokens;
CREATE POLICY "tokens_delete_gm" ON public.tokens
  FOR DELETE TO authenticated USING (
    private.is_campaign_gm(campaign_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.tokens TO authenticated;

-- A token's location must belong to its campaign's world, a character
-- token must stand for one of the campaign's characters, and an NPC
-- token for an NPC of the campaign's world. Service-key work (migrations
-- and test fixtures) runs with no signed-in person and is not blocked.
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
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tokens_guard_placement ON public.tokens;
CREATE TRIGGER tokens_guard_placement
  BEFORE INSERT OR UPDATE ON public.tokens
  FOR EACH ROW EXECUTE FUNCTION private.enforce_token_placement();

DROP TRIGGER IF EXISTS tokens_updated_at ON public.tokens;
CREATE TRIGGER tokens_updated_at
  BEFORE UPDATE ON public.tokens
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

COMMIT;
