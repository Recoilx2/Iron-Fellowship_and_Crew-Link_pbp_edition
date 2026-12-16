-- Player token placement and moves (ticket #338, spec #249).
--
-- The tokens table from ticket #335 lets campaign GMs place, move and
-- remove every token, and tickets #343/#337 keep players reading only
-- tokens on locations shared with players (and then, for an NPC token,
-- only shared NPCs). This file adds the player side: a member of the
-- token's campaign places their own character's token on a location
-- shared with players, and moves that token by changing only its cell.
-- A player gains no removal policy: GMs remove tokens, including a
-- player's own. The checks name the token's own campaign and the
-- character's owner, never the world GM helper, so someone who owns a
-- character in one campaign or GMs another campaign on the same world
-- gets nothing here.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the #335 tokens table and the
-- #337 shared-token helper. Never edit an applied migration; add a new
-- file instead.

BEGIN;

-- Whether a character belongs to the signed-in person in one campaign.
-- Security definer like the other campaign helpers, so the token
-- policies read the character's owner and campaign directly instead of
-- depending on what the caller may read from the characters table.
CREATE OR REPLACE FUNCTION private.is_own_character_in_campaign(
  p_character_id uuid, p_campaign_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.characters
    WHERE id = p_character_id
      AND campaign_id = p_campaign_id
      AND owner_id = (select auth.uid())
  );
$$;

-- A member places a token only for a character they own in the token's
-- campaign, only as a character token, and only on a location shared
-- with players in that campaign's world (the same shared rule as the
-- tokens select policy). The placement guard from #335 still refuses
-- a character outside the campaign; this policy already requires the
-- caller's own character in it.
DROP POLICY IF EXISTS "tokens_insert_player_own" ON public.tokens;
CREATE POLICY "tokens_insert_player_own" ON public.tokens
  FOR INSERT TO authenticated WITH CHECK (
    private.is_campaign_member(campaign_id)
    AND kind = 'character'
    AND private.is_own_character_in_campaign(character_id, campaign_id)
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  );

-- A member moves only their own character's token, and only while its
-- location is shared with players. These policies are permissive
-- beside the GM policies from #335, so a GM of the campaign keeps
-- moving and removing every token exactly as before.
DROP POLICY IF EXISTS "tokens_update_player_own" ON public.tokens;
CREATE POLICY "tokens_update_player_own" ON public.tokens
  FOR UPDATE TO authenticated
  USING (
    private.is_campaign_member(campaign_id)
    AND kind = 'character'
    AND private.is_own_character_in_campaign(character_id, campaign_id)
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  )
  WITH CHECK (
    private.is_campaign_member(campaign_id)
    AND kind = 'character'
    AND private.is_own_character_in_campaign(character_id, campaign_id)
    AND private.is_token_shared_with_players(campaign_id, location_id, npc_id)
  );

-- A player changes only the cell of their own token. The update
-- policies alone would let a player move a token to another shared
-- location, or onto another character they own, by rewriting those
-- columns, so this guard refuses any non-GM update that changes the
-- token's campaign, location, kind, character, NPC, holder, id or
-- creation time. The updated_at column is left to the tokens
-- updated_at trigger from #335 and is not compared. A caller who is a
-- GM of both the old and the new campaign keeps the #335 GM move
-- unchanged; service-key work with no signed-in person is not blocked,
-- as in the placement guard.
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
    RAISE EXCEPTION 'players can only move their own character token by changing its cell' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tokens_guard_player_cell_only ON public.tokens;
CREATE TRIGGER tokens_guard_player_cell_only
  BEFORE UPDATE ON public.tokens
  FOR EACH ROW EXECUTE FUNCTION private.enforce_token_player_cell_only();

COMMIT;
