-- The party token, GM side (ticket #339, spec #249).
--
-- The tokens table from ticket #335 already stands for the party: one
-- token per campaign for the whole group, placed by a campaign GM like
-- any token. The GM policies from #335 let that GM place, move (by cell
-- and by location, within the campaign's world) and remove it, and the
-- player policies from #338 are character-only, so a player can place,
-- move or delete no party token. What is missing is the one-per-campaign
-- rule: a campaign has at most one party token, wherever it stands.
-- Assigning it to a player is a later ticket (#344); until then only
-- GMs move it.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the #335 tokens table. Never edit
-- an applied migration; add a new file instead.

BEGIN;

-- At most one party token per campaign. Character tokens keep their
-- one-per-character-per-campaign index from #335, and NPC tokens theirs
-- from #343; a party token has no character or NPC, so its row is
-- keyed by the campaign alone.
CREATE UNIQUE INDEX IF NOT EXISTS tokens_one_party_per_campaign
  ON public.tokens (campaign_id)
  WHERE kind = 'party';

COMMIT;
