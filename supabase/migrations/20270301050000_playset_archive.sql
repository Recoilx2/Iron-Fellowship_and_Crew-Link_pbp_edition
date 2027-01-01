-- Adventures gain an archived time, and an adventure a campaign
-- uses can't be deleted (#830, spec #708, ADR 0006). Campaigns read
-- an adventure's book and pictures through their world's link
-- (#811), so deleting the adventure would break every campaign
-- started from it.
--
-- Playsets gain a nullable `archived_at`: null while the adventure
-- is in use, stamped when its creator archives it and cleared when
-- they unarchive it. The existing creator-only update rule governs
-- both writes; no row rule changes here.
--
-- The world's adventure link's foreign key becomes restrictive
-- (ON DELETE RESTRICT, replacing the default NO ACTION it was
-- created with in 20270301020000_world_playset_link.sql): deleting
-- an adventure a world names is refused, while deleting one no
-- world names still works and cascades to its own rows as today.
--
-- count_playset_campaign_worlds(pid) says how many campaign worlds
-- use an adventure. It is SECURITY DEFINER because it counts worlds
-- the adventure's creator cannot read, and it refuses anyone but
-- the creator (42501, the code the builder's apply function uses
-- for the caller), so only the creator learns the number the
-- archive screens need (#833).
--
-- The start function refuses an archived adventure with a plain
-- refusal (23514, the builder apply's shape code) the app shows
-- generically: beginning a campaign from an archived adventure is
-- a shape the start cannot take, while campaigns already started
-- from it keep working, archived or not. The start function is
-- re-created from 20270301040000_playset_shared.sql (#828) with
-- only that refusal added: it still refuses a caller who is
-- neither the creator nor starting from a shared adventure,
-- creates the campaign through create_campaign, creates the world
-- named after the campaign with the adventure's playset link and
-- truths switch, carries the content filter, runs every listed
-- copy step in position order, writes the start record and returns
-- the item picture copy pairs. Its parameters, return shape and
-- grants are unchanged, so it is replaced in place rather than
-- dropped.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the playsets and worlds
-- tables and the #828 start function; the IF NOT EXISTS, IF EXISTS
-- and CREATE OR REPLACE guards keep it safe to re-run by hand.

BEGIN;

-- The adventure's archived time: null while it is not archived.
ALTER TABLE public.playsets
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- The world's adventure link now blocks deleting the adventure it
-- names: the constraint the column was created with is replaced
-- whole under its own name.
ALTER TABLE public.worlds
  DROP CONSTRAINT IF EXISTS worlds_playset_id_fkey;

ALTER TABLE public.worlds
  ADD CONSTRAINT worlds_playset_id_fkey
  FOREIGN KEY (playset_id) REFERENCES public.playsets (id) ON DELETE RESTRICT;

-- How many campaign worlds use an adventure, for its creator only.
-- The count runs as the function owner, over worlds the creator
-- may not read, so the caller check is the whole guard.
CREATE OR REPLACE FUNCTION public.count_playset_campaign_worlds(pid text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  playset_creator uuid;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'must be signed in to count a playset''s campaigns'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.creator INTO playset_creator
    FROM public.playsets p
   WHERE p.id = pid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'playset not found: %', pid USING ERRCODE = 'P0002';
  END IF;

  IF playset_creator IS DISTINCT FROM caller THEN
    RAISE EXCEPTION 'only the adventure creator can count its campaigns'
      USING ERRCODE = '42501';
  END IF;

  RETURN (SELECT count(*)::integer FROM public.worlds w WHERE w.playset_id = pid);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.count_playset_campaign_worlds(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_playset_campaign_worlds(text) TO authenticated;

-- The start function from 20270301040000_playset_shared.sql
-- (#828), unchanged except that it also refuses an archived
-- adventure.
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
  playset_archived_at timestamptz;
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
  SELECT p.creator, p.shared, p.archived_at
    INTO playset_creator, playset_shared, playset_archived_at
    FROM public.playsets p
   WHERE p.id = pid;
  IF NOT (playset_creator = caller OR playset_shared) THEN
    RAISE EXCEPTION 'only the adventure creator or a shared adventure can start a campaign'
      USING ERRCODE = '42501';
  END IF;

  -- An archived adventure can't start a campaign (#830): its
  -- creator unarchives it first. Campaigns already started from it
  -- are untouched.
  IF playset_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'an archived playset cannot start a campaign'
      USING ERRCODE = '23514';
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
