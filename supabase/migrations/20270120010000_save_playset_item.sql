-- Saving one adventure item by hand in a single transaction
-- (ticket #771, spec #707; audit finding F4): the database half of
-- hand-editing adventures, after the shared item checks (#725).
--
-- `save_playset_item(p_playset_id, p_item)` takes one item in the
-- builder proposal shape plus the two fields a hand save carries:
-- `id`, a uuid the form chose when it opened, and
-- `sharedWithPlayers`, true or false. Only the playset's creator
-- may call it. It runs the shared private item check
-- (`private.check_playset_item`, #725) -- with the hand fields
-- removed, as they are this function's to read -- and writes in
-- one transaction: the item under that id (inserted, or updated
-- when an item of the same kind with that id already exists in
-- this playset), its GM details row where the kind has one
-- (NPCs and locations), and its public and GM-only notes where
-- the kind has them (NPCs, locations and lore). GM details, notes
-- and note contents are upserted, so saving again with the same
-- id -- a lost reply, a retried form -- never adds a second GM
-- details row or note. An id that belongs to another playset, or
-- to another kind of item, is refused. On an update only the
-- fields the item carries change: a location's map, map
-- background and parent, and every item's pictures, stay as they
-- are. Any refusal writes nothing, in this transaction or not at
-- all. Only the four item kinds above can be hand-saved here;
-- any other kind is refused.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order, after the shared checks' migration
-- whose private check it calls; the CREATE OR REPLACE keeps it
-- safe to re-run by hand. Applied migrations are never edited.

BEGIN;

CREATE OR REPLACE FUNCTION public.save_playset_item(
  p_playset_id uuid,
  p_item jsonb
)
RETURNS TABLE (item_id uuid, item_kind text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_playset_id text;
  v_creator uuid;
  v_kind text;
  v_item jsonb;
  v_item_id uuid;
  v_shared boolean;
  v_name text;
  v_gm jsonb;
  v_notes jsonb;
  v_rows jsonb;
  v_exists boolean := false;
  v_owner_playset text;
  v_location_id uuid;
  v_npc_id uuid;
  v_lore_id uuid;
  v_note_id uuid;
  v_gm_only boolean;
BEGIN
  -- Only a signed-in caller saves, and only the playset's creator:
  -- the creator check from auth.uid(), as the apply function does
  -- (#725). A missing playset has no creator, so it is refused the
  -- same way. The playset row is locked, so two hand saves of this
  -- playset at once cannot both pass the id checks below.
  IF (select auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'only the playset creator can save a playset item'
      USING ERRCODE = '42501';
  END IF;

  v_playset_id := p_playset_id::text;
  SELECT p.creator INTO v_creator
    FROM public.playsets AS p
    WHERE p.id = v_playset_id
    FOR UPDATE;
  IF v_creator IS DISTINCT FROM (select auth.uid()) THEN
    RAISE EXCEPTION 'only the playset creator can save a playset item'
      USING ERRCODE = '42501';
  END IF;

  -- The hand fields: the kind must be one of the four this save
  -- writes, the id a uuid the form chose, and the sharing flag a
  -- boolean. Anything else is refused here, naming the problem,
  -- before the shared check looks at the rest of the shape.
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    RAISE EXCEPTION 'a playset item object is required'
      USING ERRCODE = '23514';
  END IF;
  v_kind := p_item ->> 'kind';
  IF v_kind IS DISTINCT FROM 'npc'
     AND v_kind IS DISTINCT FROM 'location'
     AND v_kind IS DISTINCT FROM 'lore'
     AND v_kind IS DISTINCT FROM 'random-table' THEN
    RAISE EXCEPTION 'only an npc, location, lore or random-table playset item can be saved by hand'
      USING ERRCODE = '23514';
  END IF;
  IF p_item ->> 'id' IS NULL
     OR p_item ->> 'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'a playset item id must be a uuid'
      USING ERRCODE = '23514';
  END IF;
  v_item_id := (p_item ->> 'id')::uuid;
  IF jsonb_typeof(p_item -> 'sharedWithPlayers') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'a playset item sharedWithPlayers must be true or false'
      USING ERRCODE = '23514';
  END IF;
  v_shared := (p_item ->> 'sharedWithPlayers')::boolean;

  -- The shared item check (#725), on the item without the hand
  -- fields it does not know: its refusals name the problem and
  -- write nothing here either.
  v_item := p_item - 'id' - 'sharedWithPlayers';
  SELECT private.check_playset_item(v_item) INTO v_kind;

  v_name := v_item ->> 'name';
  v_gm := v_item -> 'gmDetails';
  IF v_gm IS NOT NULL AND jsonb_typeof(v_gm) = 'null' THEN
    v_gm := NULL;
  END IF;
  v_notes := v_item -> 'notes';
  IF v_notes IS NOT NULL AND jsonb_typeof(v_notes) = 'null' THEN
    v_notes := NULL;
  END IF;
  v_rows := v_item -> 'rows';

  -- The id under this kind: in this playset it is an update, in
  -- another playset a refusal. Under any other kind, in this
  -- playset or another, it is a refusal too: an item keeps the
  -- kind and the playset its id was first saved under.
  IF v_kind = 'npc' THEN
    SELECT n.playset_id INTO v_owner_playset
      FROM public.playset_npcs AS n WHERE n.id = v_item_id;
  ELSIF v_kind = 'location' THEN
    SELECT l.playset_id INTO v_owner_playset
      FROM public.playset_locations AS l WHERE l.id = v_item_id;
  ELSIF v_kind = 'lore' THEN
    SELECT e.playset_id INTO v_owner_playset
      FROM public.playset_lore AS e WHERE e.id = v_item_id;
  ELSE
    SELECT t.playset_id INTO v_owner_playset
      FROM public.playset_random_tables AS t WHERE t.id = v_item_id;
  END IF;
  IF FOUND THEN
    IF v_owner_playset IS DISTINCT FROM v_playset_id THEN
      RAISE EXCEPTION 'that playset item id belongs to another playset'
        USING ERRCODE = '23514';
    END IF;
    v_exists := true;
  END IF;

  IF v_kind <> 'npc'
     AND EXISTS (SELECT 1 FROM public.playset_npcs WHERE id = v_item_id) THEN
    SELECT n.playset_id INTO v_owner_playset
      FROM public.playset_npcs AS n WHERE n.id = v_item_id;
    IF v_owner_playset IS DISTINCT FROM v_playset_id THEN
      RAISE EXCEPTION 'that playset item id belongs to another playset'
        USING ERRCODE = '23514';
    END IF;
    RAISE EXCEPTION 'that id already names an npc playset item'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'location'
     AND EXISTS (SELECT 1 FROM public.playset_locations WHERE id = v_item_id) THEN
    SELECT l.playset_id INTO v_owner_playset
      FROM public.playset_locations AS l WHERE l.id = v_item_id;
    IF v_owner_playset IS DISTINCT FROM v_playset_id THEN
      RAISE EXCEPTION 'that playset item id belongs to another playset'
        USING ERRCODE = '23514';
    END IF;
    RAISE EXCEPTION 'that id already names a location playset item'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'lore'
     AND EXISTS (SELECT 1 FROM public.playset_lore WHERE id = v_item_id) THEN
    SELECT e.playset_id INTO v_owner_playset
      FROM public.playset_lore AS e WHERE e.id = v_item_id;
    IF v_owner_playset IS DISTINCT FROM v_playset_id THEN
      RAISE EXCEPTION 'that playset item id belongs to another playset'
        USING ERRCODE = '23514';
    END IF;
    RAISE EXCEPTION 'that id already names a lore playset item'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'random-table'
     AND EXISTS (SELECT 1 FROM public.playset_random_tables WHERE id = v_item_id) THEN
    SELECT t.playset_id INTO v_owner_playset
      FROM public.playset_random_tables AS t WHERE t.id = v_item_id;
    IF v_owner_playset IS DISTINCT FROM v_playset_id THEN
      RAISE EXCEPTION 'that playset item id belongs to another playset'
        USING ERRCODE = '23514';
    END IF;
    RAISE EXCEPTION 'that id already names a random-table playset item'
      USING ERRCODE = '23514';
  END IF;

  -- The item itself, under the given id: inserted in this
  -- playset, or updated in place when it is already here. An
  -- update sets only the fields the item carries -- never a
  -- location's map, map background or parent, and never any
  -- item's pictures. A new location carries the parent and map
  -- background the item names, as a proposal's location does
  -- (#383), its parent's playset checked by the location guard
  -- on the way in.
  IF v_kind = 'npc' THEN
    IF v_exists THEN
      UPDATE public.playset_npcs
        SET name = v_name,
            voice = v_item ->> 'voice',
            rank = v_item ->> 'rank',
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = v_playset_id;
    ELSE
      INSERT INTO public.playset_npcs
        (id, playset_id, name, voice, rank, shared_with_players)
      VALUES
        (v_item_id, v_playset_id, v_name, v_item ->> 'voice',
         v_item ->> 'rank', v_shared);
    END IF;
    v_npc_id := v_item_id;

    INSERT INTO public.playset_npc_gm_details
      (npc_id, goal, role, descriptor, disposition, activity,
       first_look, revealed_aspect)
    VALUES
      (v_npc_id,
       v_gm ->> 'goal', v_gm ->> 'role', v_gm ->> 'descriptor',
       v_gm ->> 'disposition', v_gm ->> 'activity',
       v_gm ->> 'firstLook', v_gm ->> 'revealedAspect')
    ON CONFLICT (npc_id) DO UPDATE SET
      goal = EXCLUDED.goal,
      role = EXCLUDED.role,
      descriptor = EXCLUDED.descriptor,
      disposition = EXCLUDED.disposition,
      activity = EXCLUDED.activity,
      first_look = EXCLUDED.first_look,
      revealed_aspect = EXCLUDED.revealed_aspect;
  ELSIF v_kind = 'location' THEN
    IF v_exists THEN
      UPDATE public.playset_locations
        SET name = v_name,
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = v_playset_id;
    ELSE
      INSERT INTO public.playset_locations
        (id, playset_id, name, parent_location_id,
         map, map_background_image_filename, shared_with_players)
      VALUES
        (v_item_id, v_playset_id, v_name,
         (v_item ->> 'parentLocationId')::uuid,
         CASE WHEN v_item ->> 'mapBackgroundImageFilename' IS NOT NULL
           THEN '{}'::jsonb END,
         v_item ->> 'mapBackgroundImageFilename', v_shared);
    END IF;
    v_location_id := v_item_id;

    INSERT INTO public.playset_location_gm_details
      (location_id, fields, descriptor, trouble, location_features)
    VALUES
      (v_location_id,
       v_gm -> 'fields', v_gm ->> 'descriptor', v_gm ->> 'trouble',
       v_gm ->> 'locationFeatures')
    ON CONFLICT (location_id) DO UPDATE SET
      fields = EXCLUDED.fields,
      descriptor = EXCLUDED.descriptor,
      trouble = EXCLUDED.trouble,
      location_features = EXCLUDED.location_features;
  ELSIF v_kind = 'lore' THEN
    IF v_exists THEN
      UPDATE public.playset_lore
        SET name = v_name,
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = v_playset_id;
    ELSE
      INSERT INTO public.playset_lore
        (id, playset_id, name, shared_with_players)
      VALUES (v_item_id, v_playset_id, v_name, v_shared);
    END IF;
    v_lore_id := v_item_id;
  ELSE
    IF v_exists THEN
      UPDATE public.playset_random_tables
        SET name = v_name,
            die_size = ((v_item ->> 'dieSize')::numeric)::integer,
            rows = v_rows,
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = v_playset_id;
    ELSE
      INSERT INTO public.playset_random_tables
        (id, playset_id, name, die_size, rows, shared_with_players)
      VALUES
        (v_item_id, v_playset_id, v_name,
         ((v_item ->> 'dieSize')::numeric)::integer, v_rows, v_shared);
    END IF;
  END IF;

  -- Its public and GM-only notes, each with its note content, in
  -- the same transaction: an existing note row for this side is
  -- kept and its content replaced; a missing one is created. A
  -- repeat save therefore still leaves exactly two notes. A
  -- random table has no notes, as its stored item has none.
  IF v_kind IN ('npc', 'location', 'lore') THEN
    FOR v_gm_only IN SELECT unnest(ARRAY[false, true]) LOOP
      SELECT n.id INTO v_note_id
        FROM public.playset_notes AS n
        WHERE n.playset_id = v_playset_id
          AND n.gm_only = v_gm_only
          AND n.location_id IS NOT DISTINCT FROM v_location_id
          AND n.npc_id IS NOT DISTINCT FROM v_npc_id
          AND n.lore_id IS NOT DISTINCT FROM v_lore_id;
      IF NOT FOUND THEN
        INSERT INTO public.playset_notes
          (playset_id, location_id, npc_id, lore_id, gm_only)
        VALUES (v_playset_id, v_location_id, v_npc_id, v_lore_id, v_gm_only)
        RETURNING id INTO v_note_id;
      END IF;
      INSERT INTO public.playset_note_contents (note_id, content)
      VALUES
        (v_note_id,
         CASE WHEN v_gm_only THEN v_notes ->> 'gmOnlyContent'
              ELSE v_notes ->> 'publicContent' END)
      ON CONFLICT (note_id) DO UPDATE SET
        content = EXCLUDED.content;
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_item_id, v_kind;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_playset_item(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_playset_item(uuid, jsonb) TO authenticated;

COMMIT;
