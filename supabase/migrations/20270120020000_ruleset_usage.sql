-- Where a ruleset is used (#728, part of spec #707).
--
-- While campaigns play by a ruleset, its creator should know whose games
-- a change reaches. `ruleset_usage` is one creator-only function that
-- reports the campaigns playing by a ruleset and the characters on it
-- and, given an asset's id, the campaigns and characters on the ruleset
-- that hold that asset.
--
-- Any signed-in GM can play by someone else's ruleset, and those
-- players' names are not the creator's to see. So each list names only
-- what the caller can already read under today's row rules and counts
-- the rest: campaigns the caller belongs to, and the caller's own
-- characters. `other_count` is the number of rows left unnamed, so the
-- screen can say "Saltmere sessions, Lantern Hill and 2 other
-- campaigns". No row rule changes: the function only reads, as its
-- definer, and never returns an id or a name the caller's own row
-- rules would hide.
--
-- Shape of the result (jsonb):
--   { "campaigns":  { "named": [{ "id", "name" }], "other_count": n },
--     "characters": { "named": [{ "id", "name", "campaign_id" }],
--                     "other_count": n },
--     "asset": null | { "campaigns": {...}, "characters": {...} } }
-- `asset` is null when no asset id is given.
--
-- It runs after the builder conversations migration (20261215120000),
-- whose `private.is_ruleset_creator` helper it reuses: a user ruleset
-- whose creator is the signed-in person. Built-in and config-file
-- rulesets have no creator, so nobody qualifies and the function
-- refuses them, as it refuses a signed-out caller, another user, and an
-- id that names no ruleset, all with the same 42501.
--
-- Conventions: see supabase/migrations/README.md. This file runs once in
-- filename order; CREATE OR REPLACE keeps it safe to re-run by hand.
-- Applied migrations are never edited.

BEGIN;

CREATE OR REPLACE FUNCTION public.ruleset_usage(
  p_ruleset_id text,
  p_asset_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_campaigns_named jsonb;
  v_campaigns_total integer;
  v_characters_named jsonb;
  v_characters_total integer;
  v_asset jsonb := NULL;
  v_asset_campaigns_named jsonb;
  v_asset_campaigns_total integer;
  v_asset_characters_named jsonb;
  v_asset_characters_total integer;
BEGIN
  -- Only a user ruleset's creator asks where it is used. The function
  -- checks this itself and never trusts the client.
  IF v_uid IS NULL OR NOT private.is_ruleset_creator(p_ruleset_id) THEN
    RAISE EXCEPTION 'only the ruleset creator can see where it is used'
      USING ERRCODE = '42501';
  END IF;

  -- Campaigns playing by the ruleset: the caller's own are named.
  SELECT count(*)::integer INTO v_campaigns_total
    FROM public.campaigns AS c
    WHERE c.ruleset_id = p_ruleset_id;
  SELECT COALESCE(
           jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)
                     ORDER BY c.name, c.id),
           '[]'::jsonb)
    INTO v_campaigns_named
    FROM public.campaigns AS c
    WHERE c.ruleset_id = p_ruleset_id
      AND EXISTS (
        SELECT 1 FROM public.campaign_members AS m
        WHERE m.campaign_id = c.id AND m.user_id = v_uid
      );

  -- Characters on the ruleset, in a campaign or not (a character in a
  -- campaign always carries its campaign's ruleset): the caller's own
  -- are named.
  SELECT count(*)::integer INTO v_characters_total
    FROM public.characters AS ch
    WHERE ch.ruleset_id = p_ruleset_id;
  SELECT COALESCE(
           jsonb_agg(jsonb_build_object(
                       'id', ch.id, 'name', ch.name,
                       'campaign_id', ch.campaign_id)
                     ORDER BY ch.name, ch.id),
           '[]'::jsonb)
    INTO v_characters_named
    FROM public.characters AS ch
    WHERE ch.ruleset_id = p_ruleset_id
      AND ch.owner_id = v_uid;

  IF p_asset_id IS NOT NULL THEN
    -- Campaigns on the ruleset holding the asset.
    SELECT count(*)::integer INTO v_asset_campaigns_total
      FROM public.campaigns AS c
      WHERE c.ruleset_id = p_ruleset_id
        AND EXISTS (
          SELECT 1 FROM public.campaign_assets AS a
          WHERE a.campaign_id = c.id AND a.datasworn_id = p_asset_id
        );
    SELECT COALESCE(
             jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)
                       ORDER BY c.name, c.id),
             '[]'::jsonb)
      INTO v_asset_campaigns_named
      FROM public.campaigns AS c
      WHERE c.ruleset_id = p_ruleset_id
        AND EXISTS (
          SELECT 1 FROM public.campaign_assets AS a
          WHERE a.campaign_id = c.id AND a.datasworn_id = p_asset_id
        )
        AND EXISTS (
          SELECT 1 FROM public.campaign_members AS m
          WHERE m.campaign_id = c.id AND m.user_id = v_uid
        );

    -- Characters on the ruleset holding the asset.
    SELECT count(*)::integer INTO v_asset_characters_total
      FROM public.characters AS ch
      WHERE ch.ruleset_id = p_ruleset_id
        AND EXISTS (
          SELECT 1 FROM public.character_assets AS a
          WHERE a.character_id = ch.id AND a.datasworn_id = p_asset_id
        );
    SELECT COALESCE(
             jsonb_agg(jsonb_build_object(
                         'id', ch.id, 'name', ch.name,
                         'campaign_id', ch.campaign_id)
                       ORDER BY ch.name, ch.id),
             '[]'::jsonb)
      INTO v_asset_characters_named
      FROM public.characters AS ch
      WHERE ch.ruleset_id = p_ruleset_id
        AND ch.owner_id = v_uid
        AND EXISTS (
          SELECT 1 FROM public.character_assets AS a
          WHERE a.character_id = ch.id AND a.datasworn_id = p_asset_id
        );

    v_asset := jsonb_build_object(
      'campaigns', jsonb_build_object(
        'named', v_asset_campaigns_named,
        'other_count',
          v_asset_campaigns_total - jsonb_array_length(v_asset_campaigns_named)),
      'characters', jsonb_build_object(
        'named', v_asset_characters_named,
        'other_count',
          v_asset_characters_total - jsonb_array_length(v_asset_characters_named))
    );
  END IF;

  RETURN jsonb_build_object(
    'campaigns', jsonb_build_object(
      'named', v_campaigns_named,
      'other_count',
        v_campaigns_total - jsonb_array_length(v_campaigns_named)),
    'characters', jsonb_build_object(
      'named', v_characters_named,
      'other_count',
        v_characters_total - jsonb_array_length(v_characters_named)),
    'asset', v_asset
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ruleset_usage(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ruleset_usage(text, text) TO authenticated;

COMMIT;
