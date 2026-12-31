-- A campaign's world records the adventure (playset) it started
-- from (#811, spec #708). Worlds gain a nullable playset_id naming
-- the playset they started from, backfilled from the existing start
-- records (playset_starts), so a world started before this spec is
-- linked too. Only the start function and the backfill set the link:
-- no client may write it, otherwise a GM could point their world at
-- another adventure and read its book through the rules that later
-- tickets build on this link (ADR 0006). The link's foreign key
-- keeps the default NO ACTION delete behaviour here; the archive
-- ticket makes it block deletion of the adventure.
--
-- A guard trigger refuses any signed-in insert that sets the link
-- and any update that changes it, following the guard in
-- 20261113140000_campaign_note_access.sql: service-key work and
-- migrations (no signed-in person) pass, and the start function
-- passes by marking its own world insert with a transaction-local
-- setting, as public.advance_journey_counter marks its own update
-- in 20261222000000_journey_counter.sql. A world made without an
-- adventure keeps a NULL link.
--
-- private.is_gm_of_world_using_playset(pid) is the private helper
-- later rules ask: is the signed-in caller a GM of a world linked
-- to this playset? It tests private.is_world_gm (owners and GMs of
-- linked campaigns) over the worlds naming the playset, and keeps
-- the default execute rights the other private row-rule helpers
-- keep, because policies evaluate it as the signed-in caller.
--
-- The start function is re-created from
-- 20270301000000_playset_copy_steps.sql (#799) with only the link
-- added: it still creates the campaign through create_campaign,
-- creates the world (now naming its playset), carries the content
-- filter, runs every listed copy step in position order, writes the
-- start record and returns the item picture copy pairs. Its
-- parameters, return shape and grants are unchanged, so it is
-- replaced in place rather than dropped.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the worlds, playsets and
-- playset_starts tables and the #799 start function; the guards
-- below keep it safe to re-run by hand.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- The adventure a world started from; NULL for a world made without
-- one. Playset ids are text (see the playsets migration).
ALTER TABLE public.worlds
  ADD COLUMN IF NOT EXISTS playset_id text REFERENCES public.playsets (id);

CREATE INDEX IF NOT EXISTS worlds_playset_id_idx
  ON public.worlds (playset_id);

-- Worlds started before this spec take their link from their start
-- record; only a world whose link is still empty is touched.
UPDATE public.worlds AS w
   SET playset_id = s.playset_id
  FROM public.playset_starts AS s
 WHERE s.world_id = w.id
   AND w.playset_id IS NULL;

-- Whether the caller is a GM of a world linked to this playset.
CREATE OR REPLACE FUNCTION private.is_gm_of_world_using_playset(pid text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.worlds w
    WHERE w.playset_id = pid
      AND private.is_world_gm(w.id)
  );
$$;

-- Field-level guard the row policies cannot express (they see only
-- one side of the row): clients never set the link on insert and
-- never change it on update. Service-key work (migrations,
-- backfills) runs with no signed-in person and passes, as does the
-- start function, which marks its own insert below.
CREATE OR REPLACE FUNCTION private.enforce_world_playset_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;
  IF coalesce(current_setting('app.world_playset_link', true), '') = 'start_campaign' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.playset_id IS NOT NULL THEN
      RAISE EXCEPTION 'only the start function sets a world''s playset link' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.playset_id IS DISTINCT FROM OLD.playset_id THEN
      RAISE EXCEPTION 'only the start function sets a world''s playset link' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS worlds_playset_link_guard_insert ON public.worlds;
CREATE TRIGGER worlds_playset_link_guard_insert
  BEFORE INSERT ON public.worlds
  FOR EACH ROW EXECUTE FUNCTION private.enforce_world_playset_link();

DROP TRIGGER IF EXISTS worlds_playset_link_guard_update ON public.worlds;
CREATE TRIGGER worlds_playset_link_guard_update
  BEFORE UPDATE OF playset_id ON public.worlds
  FOR EACH ROW EXECUTE FUNCTION private.enforce_world_playset_link();

-- The start function from 20270301000000_playset_copy_steps.sql
-- (#799), unchanged except that the world it creates now records
-- the playset it started from. It marks its own insert with the
-- transaction-local setting the guard above accepts.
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
  playset_name text;
  playset_introduction text;
  playset_content_filter jsonb;
  campaign_ruleset text;
  ruleset_datasworn_id text;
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

  SELECT p.name, p.introduction, p.content_filter
    INTO playset_name, playset_introduction, playset_content_filter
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
  -- itself (#524, #684). Starforged campaigns start in the Forge,
  -- every other ruleset in the Ironlands, matching
  -- src/config/rulesetProfile.ts.
  SELECT COALESCE(r.content->>'_id', r.id) INTO ruleset_datasworn_id
    FROM public.rulesets r
   WHERE r.id = campaign_ruleset;

  PERFORM set_config('app.world_playset_link', 'start_campaign', true);

  INSERT INTO public.worlds (setting_key, name, introduction, owner_ids, playset_id)
  VALUES (
    CASE WHEN ruleset_datasworn_id = 'starforged' THEN 'the_forge' ELSE 'ironlands' END,
    playset_name, playset_introduction, ARRAY[caller],
    pid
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
