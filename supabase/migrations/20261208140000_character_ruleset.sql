-- A character's ruleset (#285, part of spec #247; decided in #273).
-- characters.ruleset_id is NOT NULL DEFAULT 'classic' with a foreign key to
-- the rulesets catalogue that refuses deleting a ruleset in use, matching
-- campaigns.ruleset_id (#284). A character outside a campaign carries its
-- own ruleset (the picker lands in #302) and defaults to 'classic' when a
-- caller names none. The join rule is a database trigger: a character in a
-- campaign must carry that campaign's ruleset, so joining, inserting
-- straight into a campaign, and changing a campaign character's ruleset
-- are refused here whoever calls them (decision #273, owner Q35).
--
-- Conventions: see supabase/migrations/README.md. This file runs once against
-- an empty database; the guards below keep it safe to re-run by hand. It runs
-- after the campaign ruleset migration, whose campaigns.ruleset_id column
-- the guard reads.

BEGIN;

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS ruleset_id text NOT NULL DEFAULT 'classic'
  REFERENCES public.rulesets (id) ON DELETE RESTRICT;

-- The guard reads the campaign's ruleset as the table owner, so the answer
-- never depends on whether the caller can read the campaign row: the join
-- rule holds for every client, member or not. A campaign row that does not
-- exist is left to the foreign key on campaign_id.
CREATE OR REPLACE FUNCTION public.character_ruleset_matches_campaign()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  campaign_ruleset text;
BEGIN
  IF NEW.campaign_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT ruleset_id INTO campaign_ruleset
    FROM public.campaigns
    WHERE id = NEW.campaign_id;
  IF campaign_ruleset IS NOT NULL
     AND NEW.ruleset_id IS DISTINCT FROM campaign_ruleset THEN
    RAISE EXCEPTION 'a character''s ruleset (%) does not match its campaign''s ruleset (%)',
      NEW.ruleset_id, campaign_ruleset;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS characters_ruleset_matches_campaign ON public.characters;
CREATE TRIGGER characters_ruleset_matches_campaign
  BEFORE INSERT OR UPDATE OF campaign_id, ruleset_id ON public.characters
  FOR EACH ROW EXECUTE FUNCTION public.character_ruleset_matches_campaign();

COMMIT;
