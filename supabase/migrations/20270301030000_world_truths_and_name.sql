-- A started campaign's world takes the campaign's name and shows
-- setting truths only when the adventure uses them (#812, audit
-- finding F14, spec #708). Adventures (playsets) gain
-- use_setting_truths, off by default, existing adventures
-- included; worlds gain show_truths, on by default, so every
-- existing world and every world made without an adventure keeps
-- showing its truths. The start function copies the adventure's
-- switch onto the new world and names the world after the
-- campaign, so two campaigns started from one adventure are told
-- apart by their worlds' names.
--
-- The world's setting follows the campaign ruleset's family. The
-- start function reads the campaign ruleset's Datasworn package
-- id (#524, #684), which already handles one copy, whose content
-- still carries the source package; it now also walks the
-- copied_from chain to the root, bounded so a cycle cannot loop
-- forever. Any row along the chain whose package id (content
-- _id, or the row id for a built-in) is starforged or
-- sundered_isles, or whose content names starforged as its parent
-- ruleset (an expansion such as Sundered Isles), makes the family
-- Starforged, however many copies deep the campaign's ruleset
-- sits -- including a copy the builder saved under its own new
-- package id, whose chain still leads back to Starforged. The
-- family answer is normalized onto ruleset_datasworn_id, so the
-- ruleset-to-setting CASE below is unchanged and cannot drift
-- from src/config/rulesetProfile.ts. Everything else starts in
-- the Ironlands.
--
-- The start function is re-created from
-- 20270301020000_world_playset_link.sql (#811) with only the
-- name, the truths switch and the family walk changed: it still
-- creates the campaign through create_campaign, creates the
-- world (now named after the campaign, carrying the adventure's
-- truths switch and its playset link), carries the content
-- filter, runs every listed copy step in position order, writes
-- the start record and returns the item picture copy pairs. Its
-- parameters, return shape and grants are unchanged, so it is
-- replaced in place rather than dropped.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the worlds, playsets
-- and rulesets tables and the #811 start function; the IF NOT
-- EXISTS guards keep it safe to re-run by hand.

BEGIN;

-- Adventures show setting truths only when the adventure says so;
-- off by default, existing adventures included.
ALTER TABLE public.playsets
  ADD COLUMN IF NOT EXISTS use_setting_truths boolean NOT NULL DEFAULT false;

-- Worlds show setting truths by default, so every existing world
-- and every world made without an adventure keeps showing them.
ALTER TABLE public.worlds
  ADD COLUMN IF NOT EXISTS show_truths boolean NOT NULL DEFAULT true;

-- The start function from 20270301020000_world_playset_link.sql
-- (#811), unchanged except that the world it creates is named
-- after the campaign, carries the adventure's truths switch, and
-- takes its setting from the campaign ruleset's family.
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
