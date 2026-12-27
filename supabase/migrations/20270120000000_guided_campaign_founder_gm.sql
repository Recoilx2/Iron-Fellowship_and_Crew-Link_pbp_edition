-- The founder of a guided campaign is its GM (#699, part of spec #264).
--
-- create_campaign made a guided campaign's founder a player, and only a GM
-- may change a campaign's roster (the campaign_members policies), so nothing
-- could ever make such a campaign's first GM: "Mark self as Guide" was
-- always refused. Co-op founders were already GMs; solo founders stay
-- players, as before.
--
-- Two changes:
--   1. create_campaign gives the founder the GM role for guided and co-op
--      campaigns. The body is otherwise the one from
--      20261208130000_campaign_ruleset.sql, unchanged. This also covers
--      start_campaign_from_playset, which calls create_campaign.
--   2. Guided campaigns made before this file that have no GM get their
--      creator as GM, when the creator is still a member. This only changes
--      a role: no row is deleted, and campaigns that already have a GM are
--      left alone. A campaign whose creator has left stays as it is, since
--      the creator is not put back on a roster they left.
--
-- Conventions: see supabase/migrations/README.md. Running the file again is
-- safe: the function is replaced in place and the UPDATE matches nothing
-- once every guided campaign has a GM.

BEGIN;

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
  new_role := CASE WHEN ctype IN ('co-op', 'guided') THEN 'gm' ELSE 'player' END;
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

UPDATE public.campaign_members AS m
SET role = 'gm'
FROM public.campaigns AS c
WHERE c.id = m.campaign_id
  AND c.type = 'guided'
  AND m.user_id = c.created_by
  AND m.role <> 'gm'
  AND NOT EXISTS (
    SELECT 1
    FROM public.campaign_members AS g
    WHERE g.campaign_id = c.id AND g.role = 'gm'
  );

COMMIT;
