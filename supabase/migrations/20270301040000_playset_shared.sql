-- Adventures become private to their creator unless shared with the
-- other GMs on the server (#828, spec #708). Until now every
-- signed-in user, players included, read every adventure row and
-- could start a campaign from one; that spoils guided play.
--
-- Playsets gain a `shared` switch: off for every new adventure, the
-- imports included, and on for every adventure that exists at
-- migration time, so no list changes for anyone. Row rules: the
-- creator reads one; every other signed-in user reads it only while
-- it is shared. That one rule drives the Adventures list and the
-- adventure step of New campaign, with no filtering in client code.
-- Writing stays creator-only, the update and delete rules below
-- unchanged.
--
-- The start function refuses anyone who is neither the creator nor
-- starting from a shared adventure (42501, the code the builder's
-- apply function uses for the caller), so the world's adventure link
-- and the old-style picture copy, which only the start function
-- writes, follow the same rule. A campaign already started is
-- unaffected by a later switch: it keeps its copied items, and it
-- reads the adventure's book and pictures through the link the start
-- function wrote.
--
-- The start function is re-created from
-- 20270301030000_world_truths_and_name.sql (#812) with only the
-- refusal added: it still creates the campaign through
-- create_campaign, creates the world named after the campaign with
-- the adventure's playset link and truths switch, carries the content
-- filter, runs every listed copy step in position order, writes the
-- start record and returns the item picture copy pairs. Its
-- parameters, return shape and grants are unchanged, so it is
-- replaced in place rather than dropped.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets table and the #812
-- start function; the IF NOT EXISTS and IF EXISTS guards keep the
-- column, the policy and the function safe to re-run by hand. The
-- backfill below is not guarded: it shares every row it finds, so a
-- second run by hand would share adventures that were made private
-- since, and must not be used to "re-apply" this file.

BEGIN;

-- The adventure's sharing switch: off for every new adventure, the
-- imports included.
ALTER TABLE public.playsets
  ADD COLUMN IF NOT EXISTS shared boolean NOT NULL DEFAULT false;

-- Every adventure that exists now becomes shared, so no list changes:
-- no predicate here skips a row.
UPDATE public.playsets SET shared = true;

-- The creator reads their own adventure; every other signed-in user
-- reads it only while it is shared. This one rule is what the
-- Adventures list and the adventure step of New campaign see.
DROP POLICY IF EXISTS "playsets_select_signed_in" ON public.playsets;
DROP POLICY IF EXISTS "playsets_select_creator_or_shared" ON public.playsets;
CREATE POLICY "playsets_select_creator_or_shared" ON public.playsets
  FOR SELECT TO authenticated
  USING (shared OR creator = (select auth.uid()));

-- The start function from 20270301030000_world_truths_and_name.sql
-- (#812), unchanged except that it refuses a caller who is neither the
-- adventure's creator nor starting from a shared adventure.
CREATE OR REPLACE FUNCTION public.start_campaign_from_playset(
  pid text,
  cname text,
  ctype text,
  cruleset text DEFAULT 'classic'
)
RETURNS TABLE (campaign_id uuid, world_id uuid, playset_start_id uuid, image_copies jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  playset_creator uuid;
  playset_shared boolean;
  playset_introduction text;
  playset_content_filter jsonb;
  playset_use_setting_truths boolean;
  campaign_ruleset text;
  ruleset_datasworn_id text;
  ruleset_is_forge_family boolean;
  new_campaign_id uuid;
  new_world_id uuid;
  new_start_id uuid;
  copy_pairs jsonb;
  step record;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'must be signed in to start a campaign from a playset'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.introduction, p.content_filter, p.use_setting_truths
    INTO playset_introduction, playset_content_filter, playset_use_setting_truths
    FROM public.playsets p
   WHERE p.id = pid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'playset not found: %', pid USING ERRCODE = 'P0002';
  END IF;

  -- The adventure's creator and sharing switch decide who may start
  -- from it (#828): its creator, or anyone while it is shared with the
  -- other GMs.
  SELECT p.creator, p.shared
    INTO playset_creator, playset_shared
    FROM public.playsets p
   WHERE p.id = pid;
  IF NOT (playset_creator = caller OR playset_shared) THEN
    RAISE EXCEPTION 'only the adventure creator or a shared adventure can start a campaign'
      USING ERRCODE = '42501';
  END IF;

  -- The campaign first, through the same path the app uses (#284), so
  -- its founder membership and starting channels bootstrap as usual.
  new_campaign_id := public.create_campaign(cname, ctype, cruleset);

  SELECT c.ruleset_id INTO campaign_ruleset
    FROM public.campaigns c
   WHERE c.id = new_campaign_id;

  -- The world takes its setting from the campaign's ruleset profile,
  -- as every app-created world does (decision #277). The profile keys
  -- on the Datasworn package id, not the catalogue row id: a user
  -- copy carries the source package in content, so content->>'_id'
  -- names the game, and a built-in row's id is the Datasworn id
  -- itself (#524, #684). A copy saved under its own new package id
  -- breaks that reading, so the copied_from chain is walked to its
  -- root as well: any row along the chain naming starforged or
  -- sundered_isles, or naming starforged as its parent ruleset,
  -- makes the family Starforged, however deep the copies run. The
  -- family answer is normalized onto ruleset_datasworn_id, keeping
  -- the CASE below the pairing src/config/rulesetProfile.ts reads.
  SELECT COALESCE(r.content->>'_id', r.id) INTO ruleset_datasworn_id
    FROM public.rulesets r
   WHERE r.id = campaign_ruleset;

  WITH RECURSIVE ruleset_chain AS (
    SELECT r.id, r.content, r.copied_from, 0 AS depth
      FROM public.rulesets r
     WHERE r.id = campaign_ruleset
    UNION ALL
    SELECT parent.id, parent.content, parent.copied_from, ruleset_chain.depth + 1
      FROM ruleset_chain
      JOIN public.rulesets parent ON parent.id = ruleset_chain.copied_from
     WHERE ruleset_chain.depth < 100
  )
  SELECT COALESCE(bool_or(
           COALESCE(chain.content->>'_id', chain.id) IN ('starforged', 'sundered_isles')
           OR chain.content->>'ruleset' = 'starforged'
         ), false)
    INTO ruleset_is_forge_family
    FROM ruleset_chain AS chain;

  ruleset_datasworn_id := CASE WHEN ruleset_is_forge_family THEN 'starforged' ELSE ruleset_datasworn_id END;

  PERFORM set_config('app.world_playset_link', 'start_campaign', true);

  INSERT INTO public.worlds (setting_key, name, introduction, owner_ids, playset_id, show_truths)
  VALUES (
    CASE WHEN ruleset_datasworn_id = 'starforged' THEN 'the_forge' ELSE 'ironlands' END,
    cname, playset_introduction, ARRAY[caller],
    pid, playset_use_setting_truths
  )
  RETURNING id INTO new_world_id;

  -- The playset's content filter rides onto the new campaign here
  -- (#488): its preset id and rule lines whole, however the new
  -- campaign's ruleset treats the preset.
  UPDATE public.campaigns c
     SET world_id = new_world_id,
         content_filter = playset_content_filter
   WHERE c.id = new_campaign_id;

  -- The playset's contents, one copy function per kind from the
  -- ordered step list (#799): each listed function is called by its
  -- stored name with the playset and new world ids as parameters.
  FOR step IN SELECT s.function_name FROM private.playset_copy_steps s
               ORDER BY s.position LOOP
    EXECUTE format('SELECT private.%I($1, $2)', step.function_name)
      USING pid, new_world_id;
  END LOOP;

  -- The start record (#486): from here until the copy is recorded
  -- complete, the starting GM reads this playset's images through the
  -- starter storage policy, so the browser can copy the files (#373).
  INSERT INTO public.playset_starts (playset_id, campaign_id, world_id, starting_gm_id)
  VALUES (pid, new_campaign_id, new_world_id, caller)
  RETURNING id INTO new_start_id;

  -- Every image to copy, paired with its target: a location's images
  -- and its map background likewise, an NPC's images and a lore's
  -- images, each under the copied item's folder in the new world.
  SELECT COALESCE(
    jsonb_agg(pair ORDER BY pair ->> 'sourcePath', pair ->> 'targetPath'),
    '[]'::jsonb
  )
  INTO copy_pairs
  FROM (
    SELECT jsonb_build_object(
             'sourcePath', pid || '/' || src.id::text || '/' || filename,
             'targetPath', new_world_id::text || '/' || private.playset_copy_id(new_world_id, 'location', src.id)::text || '/' || filename
           ) AS pair
      FROM public.playset_locations src,
           unnest(src.image_filenames) AS filename
     WHERE src.playset_id = pid
    UNION ALL
    SELECT jsonb_build_object(
             'sourcePath', pid || '/' || src.id::text || '/' || src.map_background_image_filename,
             'targetPath', new_world_id::text || '/' || private.playset_copy_id(new_world_id, 'location', src.id)::text || '/' || src.map_background_image_filename
           ) AS pair
      FROM public.playset_locations src
     WHERE src.playset_id = pid
       AND src.map_background_image_filename IS NOT NULL
    UNION ALL
    SELECT jsonb_build_object(
             'sourcePath', pid || '/' || src.id::text || '/' || filename,
             'targetPath', new_world_id::text || '/' || private.playset_copy_id(new_world_id, 'npc', src.id)::text || '/' || filename
           ) AS pair
      FROM public.playset_npcs src,
           unnest(src.image_filenames) AS filename
     WHERE src.playset_id = pid
    UNION ALL
    SELECT jsonb_build_object(
             'sourcePath', pid || '/' || src.id::text || '/' || filename,
             'targetPath', new_world_id::text || '/' || private.playset_copy_id(new_world_id, 'lore', src.id)::text || '/' || filename
           ) AS pair
      FROM public.playset_lore src,
           unnest(src.image_filenames) AS filename
     WHERE src.playset_id = pid
  ) pairs;

  RETURN QUERY SELECT new_campaign_id, new_world_id, new_start_id, copy_pairs;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.start_campaign_from_playset(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_campaign_from_playset(text, text, text, text) TO authenticated;

COMMIT;
