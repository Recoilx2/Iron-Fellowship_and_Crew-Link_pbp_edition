-- A campaign's ruleset (#284, part of spec #247; decided in #273 and #305).
-- campaigns.ruleset_id is NOT NULL DEFAULT 'classic' with a foreign key to
-- the rulesets catalogue that refuses deleting a ruleset in use, and
-- create_campaign gains a ruleset parameter defaulting to 'classic'. The
-- two-argument function is dropped first, so two-argument calls resolve to
-- the new one instead of reporting "function is not unique". A campaign's
-- ruleset is fixed once created: members may update other campaign columns,
-- so a BEFORE UPDATE trigger refuses any change to ruleset_id.
--
-- Conventions: see supabase/migrations/README.md. This file runs once against
-- an empty database; the guards below keep it safe to re-run by hand. It runs
-- after the rulesets catalogue migration, whose built-in rows the default
-- and the foreign key rely on.

BEGIN;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS ruleset_id text NOT NULL DEFAULT 'classic'
  REFERENCES public.rulesets (id) ON DELETE RESTRICT;

-- The guard follows the keep_starting_channels pattern: updates only, so a
-- campaign's channels and rows still follow it on cascade delete.
CREATE OR REPLACE FUNCTION public.keep_campaign_ruleset()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.ruleset_id IS DISTINCT FROM OLD.ruleset_id THEN
    RAISE EXCEPTION 'a campaign''s ruleset cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS campaigns_keep_ruleset ON public.campaigns;
CREATE TRIGGER campaigns_keep_ruleset
  BEFORE UPDATE ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.keep_campaign_ruleset();

DROP FUNCTION IF EXISTS public.create_campaign(text, text);

CREATE OR REPLACE FUNCTION public.create_campaign(cname text, ctype text, cruleset text DEFAULT 'classic')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  new_id uuid;
  new_role text;
BEGIN
  IF ctype NOT IN ('solo', 'co-op', 'guided') THEN
    RAISE EXCEPTION 'unknown campaign type: %', ctype;
  END IF;
  IF cname IS NULL OR length(trim(cname)) = 0 THEN
    RAISE EXCEPTION 'campaign name is required';
  END IF;
  new_role := CASE WHEN ctype = 'co-op' THEN 'gm' ELSE 'player' END;
  INSERT INTO public.campaigns (name, type, created_by, ruleset_id)
  VALUES (cname, ctype, (select auth.uid()), COALESCE(cruleset, 'classic'))
  RETURNING id INTO new_id;
  INSERT INTO public.campaign_members (campaign_id, user_id, role)
  VALUES (new_id, (select auth.uid()), new_role);
  INSERT INTO public.chat_channels (campaign_id, name, kind, is_starting, created_by)
  VALUES
    (new_id, 'In character', 'IC', true, (select auth.uid())),
    (new_id, 'Out of character', 'OOC', true, (select auth.uid()));
  RETURN new_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_campaign(text, text, text) TO authenticated;

COMMIT;
