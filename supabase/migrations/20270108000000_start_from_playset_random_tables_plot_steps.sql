-- Starting a campaign from a playset also copies its random tables
-- and plot steps (ticket #372, spec #250): this file replaces
-- public.start_campaign_from_playset whole, copied from
-- 20270107000000_start_campaign_from_playset.sql with the random
-- table and plot step copies added, so the change never edits an
-- already-applied migration. The new world now also receives the
-- playset's random tables (name, sharing flag, die size and ordered
-- rows kept) and its plot steps (order, summaries and GM-only
-- details kept, done flags cleared: a step the playset marked done
-- starts undone in play). Image filenames are still not copied;
-- see 20270107000000_start_campaign_from_playset.sql for the rest
-- of the copy and for why the copy runs as SECURITY DEFINER: a
-- starter who did not create the playset may not read its content
-- rows directly, so this function
-- reads them as the function owner, and every copied id is derived
-- from the new world's id, the item kind and the playset row's id
-- (private.playset_copy_id, redefined here unchanged). Signed out,
-- the function refuses before creating anything, exactly as
-- before. The whole copy runs in the caller's transaction, so a
-- failure leaves no campaign or world behind.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the playset, world,
-- random table and plot step tables; the CREATE OR REPLACE and
-- grant guards below keep it safe to re-run by hand. Later tickets
-- extend this function with the remaining copyable content
-- (images, filters) in new migrations.

BEGIN;

-- Derives the copy id for one playset row in one new world: the md5 of
-- the three parts, read as a uuid. Deterministic per (world, kind,
-- row), so the copy function can remap a reference anywhere by
-- recomputing it instead of keeping a mapping table.
CREATE OR REPLACE FUNCTION private.playset_copy_id(copy_world uuid, item_kind text, old_id uuid)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = ''
AS $$
  SELECT (md5(copy_world::text || ':' || item_kind || ':' || old_id::text))::uuid;
$$;

CREATE OR REPLACE FUNCTION public.start_campaign_from_playset(
  pid text,
  cname text,
  ctype text,
  cruleset text DEFAULT 'classic'
)
RETURNS TABLE (campaign_id uuid, world_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  playset_name text;
  playset_introduction text;
  campaign_ruleset text;
  new_campaign_id uuid;
  new_world_id uuid;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'must be signed in to start a campaign from a playset'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.name, p.introduction
    INTO playset_name, playset_introduction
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
  -- as every app-created world does (decision #277): starforged
  -- campaigns start in the Forge, every other ruleset in the
  -- Ironlands.
  INSERT INTO public.worlds (setting_key, name, introduction, owner_ids)
  VALUES (
    CASE WHEN campaign_ruleset = 'starforged' THEN 'the_forge' ELSE 'ironlands' END,
    playset_name, playset_introduction, ARRAY[caller]
  )
  RETURNING id INTO new_world_id;

  UPDATE public.campaigns c
     SET world_id = new_world_id
   WHERE c.id = new_campaign_id;

  -- Locations, with their parents set below once every copy exists.
  -- Each hex map cell's location ids are remapped to the copies;
  -- ids naming no location of this playset drop out.
  INSERT INTO public.world_locations (
    id, world_id, name, parent_location_id, icon,
    shared_with_players, character_bonds, type, fields, map, map_rows,
    map_cols, map_hex_size,
    map_background_image_fit, map_stroke_color, show_map
  )
  SELECT
    private.playset_copy_id(new_world_id, 'location', src.id),
    new_world_id,
    src.name,
    NULL,
    src.icon,
    src.shared_with_players,
    src.character_bonds,
    src.type,
    src.fields,
    CASE
      WHEN src.map IS NULL THEN NULL
      ELSE COALESCE((
        SELECT jsonb_object_agg(row_entry.key, COALESCE((
          SELECT jsonb_object_agg(col_entry.key, (
            CASE
              WHEN jsonb_typeof(col_entry.value -> 'locationIds') IS DISTINCT FROM 'array'
                THEN col_entry.value
              ELSE jsonb_set(col_entry.value, '{locationIds}', (
                SELECT COALESCE(jsonb_agg(to_jsonb(private.playset_copy_id(new_world_id, 'location', named.id)::text) ORDER BY wanted.ord), '[]'::jsonb)
                  FROM jsonb_array_elements_text(col_entry.value -> 'locationIds') WITH ORDINALITY AS wanted(wid, ord)
                  JOIN public.playset_locations named
                    ON named.id::text = wanted.wid
                   AND named.playset_id = pid
              ))
            END
          ))
            FROM jsonb_each(row_entry.value) AS col_entry(key, value)
        ), '{}'::jsonb))
          FROM jsonb_each(src.map) AS row_entry(key, value)
      ), '{}'::jsonb)
    END,
    src.map_rows,
    src.map_cols,
    src.map_hex_size,
    src.map_background_image_fit,
    src.map_stroke_color,
    src.show_map
    FROM public.playset_locations src
   WHERE src.playset_id = pid;

  UPDATE public.world_locations w
     SET parent_location_id = private.playset_copy_id(new_world_id, 'location', src.parent_location_id)
    FROM public.playset_locations src
   WHERE w.id = private.playset_copy_id(new_world_id, 'location', src.id)
     AND w.world_id = new_world_id
     AND src.playset_id = pid
     AND src.parent_location_id IS NOT NULL;

  INSERT INTO public.world_location_gm_details (
    location_id, fields, descriptor, trouble, location_features
  )
  SELECT private.playset_copy_id(new_world_id, 'location', src.location_id),
         src.fields, src.descriptor, src.trouble, src.location_features
    FROM public.playset_location_gm_details src
    JOIN public.playset_locations item ON item.id = src.location_id
   WHERE item.playset_id = pid;

  -- NPCs, with the last location remapped to its copy (cleared when it
  -- names no location of this playset).
  INSERT INTO public.world_npcs (
    id, world_id, name, icon, shared_with_players,
    pronouns, species, last_location_id, character_connections,
    character_bonds, character_bond_progress, rank, callsign, voice
  )
  SELECT
    private.playset_copy_id(new_world_id, 'npc', src.id),
    new_world_id,
    src.name,
    src.icon,
    src.shared_with_players,
    src.pronouns,
    src.species,
    (
      SELECT private.playset_copy_id(new_world_id, 'location', named.id)::text
        FROM public.playset_locations named
       WHERE named.id::text = src.last_location_id
         AND named.playset_id = pid
    ),
    src.character_connections,
    src.character_bonds,
    src.character_bond_progress,
    src.rank,
    src.callsign,
    src.voice
    FROM public.playset_npcs src
   WHERE src.playset_id = pid;

  INSERT INTO public.world_npc_gm_details (
    npc_id, goal, role, descriptor, disposition, activity, first_look,
    revealed_aspect
  )
  SELECT private.playset_copy_id(new_world_id, 'npc', src.npc_id),
         src.goal, src.role, src.descriptor, src.disposition,
         src.activity, src.first_look, src.revealed_aspect
    FROM public.playset_npc_gm_details src
    JOIN public.playset_npcs item ON item.id = src.npc_id
   WHERE item.playset_id = pid;

  INSERT INTO public.world_lore (
    id, world_id, name, icon, shared_with_players, tags
  )
  SELECT private.playset_copy_id(new_world_id, 'lore', src.id),
         new_world_id, src.name,
         src.icon, src.shared_with_players, src.tags
    FROM public.playset_lore src
   WHERE src.playset_id = pid;

  -- Random tables, with their sharing flags, die sizes and ordered
  -- rows kept (#372): the copied table rolls from the new campaign's
  -- oracles list exactly as the playset's did.
  INSERT INTO public.world_random_tables (
    id, world_id, name, shared_with_players, die_size, rows
  )
  SELECT private.playset_copy_id(new_world_id, 'random_table', src.id),
         new_world_id, src.name,
         src.shared_with_players, src.die_size, src.rows
    FROM public.playset_random_tables src
   WHERE src.playset_id = pid;

  -- Plot steps, with their story order, summaries and GM-only
  -- details kept and every done flag cleared (#372): a step the
  -- playset marked done starts undone in the new campaign.
  INSERT INTO public.world_plot_steps (
    id, world_id, title, summary, details, sort_order, done
  )
  SELECT private.playset_copy_id(new_world_id, 'plot_step', src.id),
         new_world_id, src.title, src.summary, src.details,
         src.sort_order, false
    FROM public.playset_plot_steps src
   WHERE src.playset_id = pid;

  -- Notes last, once every item copy exists for their links to name.
  -- Exactly one parent link is set per note, as on the playset side.
  INSERT INTO public.world_notes (
    id, world_id, location_id, lore_id, npc_id, gm_only
  )
  SELECT
    private.playset_copy_id(new_world_id, 'note', src.id),
    new_world_id,
    CASE WHEN src.location_id IS NULL THEN NULL
         ELSE private.playset_copy_id(new_world_id, 'location', src.location_id) END,
    CASE WHEN src.lore_id IS NULL THEN NULL
         ELSE private.playset_copy_id(new_world_id, 'lore', src.lore_id) END,
    CASE WHEN src.npc_id IS NULL THEN NULL
         ELSE private.playset_copy_id(new_world_id, 'npc', src.npc_id) END,
    src.gm_only
    FROM public.playset_notes src
   WHERE src.playset_id = pid;

  INSERT INTO public.world_note_contents (note_id, content)
  SELECT private.playset_copy_id(new_world_id, 'note', src.note_id), src.content
    FROM public.playset_note_contents src
    JOIN public.playset_notes note ON note.id = src.note_id
   WHERE note.playset_id = pid;

  RETURN QUERY SELECT new_campaign_id, new_world_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.start_campaign_from_playset(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_campaign_from_playset(text, text, text, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION private.playset_copy_id(uuid, text, uuid) FROM PUBLIC;

COMMIT;
