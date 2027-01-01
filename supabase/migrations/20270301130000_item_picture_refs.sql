-- Item picture references (#820, spec #708): places, NPCs and lore
-- entries join the scenes, threats and handouts that already point at
-- the picture library (#813). References run from the item to the
-- picture: an item holds an ordered list of picture ids, and a place
-- also holds the one picture it uses as its hex map background. The
-- old-style image file names and map background file name stay as they
-- are -- nothing is converted and no column, table or row is dropped
-- (the owner's Q28).
--
-- Cleanup: deleting a picture leaves nothing pointing at it, on both
-- sides, in the same statement as the delete. The triggers below
-- remove the id from every picture list (places, NPCs and lore
-- entries, including scenes and threats, which already held theirs)
-- and clear a place's background, which its own ON DELETE SET NULL
-- would clear too -- the trigger says it once, so a hand run without
-- the constraint still leaves nowhere naming the picture, as a
-- handout's picture does. A picture that is a handout's only
-- content is refused rather than deleted, with the handout's title in
-- the message: the handout would have nothing left to show, and its
-- has-content check would fail. The refusal asks whether the adventure
-- or world is still there, so deleting an adventure or a world that
-- holds such a handout still works: the cascade removes pictures and
-- handouts in an order this ticket does not control.
--
-- Copy at start (#799's step list): the places (position 20), NPCs
-- (position 30) and lore (position 40) copy functions are re-created
-- here to remap the new references to the copies the pictures step
-- (position 10) has already written. An id naming no picture of that
-- adventure drops out, in order, as scenes and threats already do, and
-- a background naming nothing is copied as no background.
--
-- Conventions: see supabase/migrations/README.md. The guards below keep
-- this file safe to re-run by hand; applied migrations are never
-- edited.

BEGIN;

-- The new columns. Both location tables carry the ordered picture list
-- and the hex-map background picture; NPCs and lore entries carry the
-- list. Each reference names a picture record of the same side, and a
-- deleted picture leaves the background empty rather than pointing at
-- nothing.
ALTER TABLE public.playset_locations
  ADD COLUMN IF NOT EXISTS picture_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS map_background_picture_id uuid NULL
    REFERENCES public.playset_pictures (id) ON DELETE SET NULL;

ALTER TABLE public.playset_npcs
  ADD COLUMN IF NOT EXISTS picture_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.playset_lore
  ADD COLUMN IF NOT EXISTS picture_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.world_locations
  ADD COLUMN IF NOT EXISTS picture_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS map_background_picture_id uuid NULL
    REFERENCES public.world_pictures (id) ON DELETE SET NULL;

ALTER TABLE public.world_npcs
  ADD COLUMN IF NOT EXISTS picture_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.world_lore
  ADD COLUMN IF NOT EXISTS picture_ids uuid[] NOT NULL DEFAULT '{}';

-- Deleting an adventure picture. Runs before the row goes, so the lists
-- and the refusal happen in the same statement as the delete. Private
-- with no grants: only the delete's own trigger calls it, and it runs
-- in the definer's context because the deleting creator's row rules
-- cover the pictures, not every item that names one.
DROP FUNCTION IF EXISTS private.unlink_playset_picture();

CREATE FUNCTION private.unlink_playset_picture()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  handout_title text;
BEGIN
  -- A handout with no text whose picture this is keeps its content from
  -- the picture alone: deleting it would leave a handout with nothing
  -- to show. While the adventure itself is being deleted the row is
  -- already gone, which is what makes the cascade below still work.
  IF EXISTS (SELECT 1 FROM public.playsets p WHERE p.id = OLD.playset_id) THEN
    SELECT h.title INTO handout_title
      FROM public.playset_handouts h
     WHERE h.picture_id = OLD.id
       AND char_length(trim(h.text)) = 0
     LIMIT 1;
    IF handout_title IS NOT NULL THEN
      RAISE EXCEPTION 'the picture is all handout "%" holds', handout_title
        USING ERRCODE = '23514';
    END IF;
  END IF;

  UPDATE public.playset_locations SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.playset_locations SET map_background_picture_id = NULL
   WHERE map_background_picture_id = OLD.id;
  UPDATE public.playset_npcs SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.playset_lore SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.playset_scenes SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.playset_threats SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);

  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.unlink_playset_picture() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS playset_pictures_unlink ON public.playset_pictures;
CREATE TRIGGER playset_pictures_unlink
  BEFORE DELETE ON public.playset_pictures
  FOR EACH ROW EXECUTE FUNCTION private.unlink_playset_picture();

-- The same on the campaign side: a world's GMs delete a world picture
-- and nothing keeps pointing at it. A picture-only world handout is
-- refused the same way, and the refusal stands aside while the world
-- itself is being deleted.
DROP FUNCTION IF EXISTS private.unlink_world_picture();

CREATE FUNCTION private.unlink_world_picture()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  handout_title text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.worlds w WHERE w.id = OLD.world_id) THEN
    SELECT h.title INTO handout_title
      FROM public.world_handouts h
     WHERE h.picture_id = OLD.id
       AND char_length(trim(h.text)) = 0
     LIMIT 1;
    IF handout_title IS NOT NULL THEN
      RAISE EXCEPTION 'the picture is all handout "%" holds', handout_title
        USING ERRCODE = '23514';
    END IF;
  END IF;

  UPDATE public.world_locations SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.world_locations SET map_background_picture_id = NULL
   WHERE map_background_picture_id = OLD.id;
  UPDATE public.world_npcs SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.world_lore SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.world_scenes SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);
  UPDATE public.world_threats SET picture_ids = array_remove(picture_ids, OLD.id)
   WHERE OLD.id = ANY (picture_ids);

  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.unlink_world_picture() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS world_pictures_unlink ON public.world_pictures;
CREATE TRIGGER world_pictures_unlink
  BEFORE DELETE ON public.world_pictures
  FOR EACH ROW EXECUTE FUNCTION private.unlink_world_picture();

-- The start copy (#799's step list, position 20): places as before, with
-- their ordered picture list remapped to the copies of the pictures step
-- and their map background remapped to its copy -- each an id naming a
-- picture of this adventure, or nothing. Private with no grants, like
-- the other copy functions: the caller check stays in the start
-- function, and the copies execute only inside its definer context.
DROP FUNCTION IF EXISTS private.copy_playset_places(text, uuid);

CREATE FUNCTION private.copy_playset_places(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_locations (
    id, world_id, name, parent_location_id, icon, image_filenames,
    shared_with_players, character_bonds, type, fields, map, map_rows,
    map_cols, map_hex_size, map_background_image_filename,
    map_background_image_fit, map_stroke_color, show_map,
    picture_ids, map_background_picture_id
  )
  SELECT
    private.playset_copy_id(new_world_id, 'location', src.id),
    new_world_id,
    src.name,
    NULL,
    src.icon,
    src.image_filenames,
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
    src.map_background_image_filename,
    src.map_background_image_fit,
    src.map_stroke_color,
    src.show_map,
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'picture', named.id) ORDER BY wanted.ord)
        FROM unnest(src.picture_ids) WITH ORDINALITY AS wanted(pic_id, ord)
        JOIN public.playset_pictures named
          ON named.id = wanted.pic_id
         AND named.playset_id = pid
    ), '{}'::uuid[]),
    (
      SELECT private.playset_copy_id(new_world_id, 'picture', named.id)
        FROM public.playset_pictures named
       WHERE named.id = src.map_background_picture_id
         AND named.playset_id = pid
    )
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
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_places(text, uuid) FROM PUBLIC, anon, authenticated;

-- NPCs at position 30: the last location remapped as before, and the
-- ordered picture list remapped to the copies, strays dropped.
DROP FUNCTION IF EXISTS private.copy_playset_npcs(text, uuid);

CREATE FUNCTION private.copy_playset_npcs(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_npcs (
    id, world_id, name, icon, image_filenames, shared_with_players,
    pronouns, species, last_location_id, character_connections,
    character_bonds, character_bond_progress, rank, callsign, voice,
    picture_ids
  )
  SELECT
    private.playset_copy_id(new_world_id, 'npc', src.id),
    new_world_id,
    src.name,
    src.icon,
    src.image_filenames,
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
    src.voice,
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'picture', named.id) ORDER BY wanted.ord)
        FROM unnest(src.picture_ids) WITH ORDINALITY AS wanted(pic_id, ord)
        JOIN public.playset_pictures named
          ON named.id = wanted.pic_id
         AND named.playset_id = pid
    ), '{}'::uuid[])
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
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_npcs(text, uuid) FROM PUBLIC, anon, authenticated;

-- Lore at position 40: the ordered picture list remapped to the copies,
-- strays dropped.
DROP FUNCTION IF EXISTS private.copy_playset_lore(text, uuid);

CREATE FUNCTION private.copy_playset_lore(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_lore (
    id, world_id, name, icon, image_filenames, shared_with_players, tags,
    picture_ids
  )
  SELECT private.playset_copy_id(new_world_id, 'lore', src.id),
         new_world_id, src.name,
         src.icon, src.image_filenames, src.shared_with_players, src.tags,
         COALESCE((
           SELECT array_agg(private.playset_copy_id(new_world_id, 'picture', named.id) ORDER BY wanted.ord)
             FROM unnest(src.picture_ids) WITH ORDINALITY AS wanted(pic_id, ord)
             JOIN public.playset_pictures named
               ON named.id = wanted.pic_id
              AND named.playset_id = pid
         ), '{}'::uuid[])
    FROM public.playset_lore src
   WHERE src.playset_id = pid;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_lore(text, uuid) FROM PUBLIC, anon, authenticated;

COMMIT;
