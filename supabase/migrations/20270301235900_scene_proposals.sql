-- Scene proposals (ticket #866, spec #708 story 21): the builder
-- proposes scenes where it proposed plot steps. A scene proposal
-- (title, opening, stakes, intent and its single GM-only notes
-- text, all Markdown except the title) applies into the
-- adventure's first chapter by order, at the end of that chapter;
-- an adventure with no chapter gains a "Story" chapter first. A
-- pending plot-step proposal from before this spec applies the
-- same way, read as a scene: its title stays the title, its
-- summary becomes the intent and its GM-only details the notes.
-- Chapters and scenes are always GM-only (ticket #819's tables:
-- no player ever reads them).
--
-- `apply_playset_proposal` is recreated on top of the shared
-- private item check and write (ticket #725), whose latest forms
-- are the hand save's migration (#771) for the write and the
-- shared checks' migration for the check: only the scene and
-- plot-step handling below differs, and every other kind's
-- behaviour and refusal is exactly as Spec 1 (#707) left it.
-- The hand save (`save_playset_item`) still refuses every kind
-- but its four before the shared check runs, so a scene cannot be
-- hand-saved through it here. The private helpers carry no
-- grants; only the security-definer apply wrapper, granted to
-- signed-in users alone, runs them, and its caller check from
-- auth.uid() stays as it was.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order, after the chapters and scenes tables
-- (#819) it writes; its CREATE OR REPLACE forms keep it safe to
-- re-run by hand. Applied migrations are never edited.

BEGIN;

-- The shared item shape check (#725), recreated with the scene
-- kind (#866): the refusals every kind already had, plus a
-- scene's title and text fields. A JSON null counts as absent
-- throughout the item: the client sends null for the fields a
-- kind does not carry.
CREATE OR REPLACE FUNCTION private.check_playset_item(
  p_item jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind text;
  v_gm jsonb;
  v_notes jsonb;
  v_rows jsonb;
  v_row jsonb;
  v_key text;
  v_entry text;
BEGIN
  -- The item's shape: an object naming a kind this function writes
  -- and the fields that kind carries. Everything else is refused
  -- here, writing nothing.
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    RAISE EXCEPTION 'a playset item object is required'
      USING ERRCODE = '23514';
  END IF;
  v_kind := p_item ->> 'kind';
  IF v_kind IS DISTINCT FROM 'npc'
     AND v_kind IS DISTINCT FROM 'location'
     AND v_kind IS DISTINCT FROM 'lore'
     AND v_kind IS DISTINCT FROM 'random-table'
     AND v_kind IS DISTINCT FROM 'plot-step'
     AND v_kind IS DISTINCT FROM 'scene'
     AND v_kind IS DISTINCT FROM 'introduction' THEN
    RAISE EXCEPTION 'only an npc, location, lore, random-table, plot-step, scene or introduction proposal can be applied here'
      USING ERRCODE = '23514';
  END IF;

  -- Each kind names itself differently: a name for the four item
  -- kinds, a plot step's or scene's title, an introduction's text.
  IF v_kind IN ('npc', 'location', 'lore', 'random-table') THEN
    IF jsonb_typeof(p_item -> 'name') IS DISTINCT FROM 'string'
       OR NOT (btrim(p_item ->> 'name') <> '') THEN
      RAISE EXCEPTION 'a playset item needs a name'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_kind = 'plot-step' THEN
    IF jsonb_typeof(p_item -> 'title') IS DISTINCT FROM 'string'
       OR NOT (btrim(p_item ->> 'title') <> '') THEN
      RAISE EXCEPTION 'a plot-step proposal must have a title'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_kind = 'scene' THEN
    IF jsonb_typeof(p_item -> 'title') IS DISTINCT FROM 'string'
       OR NOT (btrim(p_item ->> 'title') <> '') THEN
      RAISE EXCEPTION 'a scene proposal must have a title'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF jsonb_typeof(p_item -> 'introduction') IS DISTINCT FROM 'string'
       OR NOT (btrim(p_item ->> 'introduction') <> '') THEN
      RAISE EXCEPTION 'an introduction proposal must have introduction text'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  v_gm := p_item -> 'gmDetails';
  IF v_gm IS NOT NULL AND jsonb_typeof(v_gm) = 'null' THEN
    v_gm := NULL;
  END IF;
  IF v_gm IS NOT NULL AND jsonb_typeof(v_gm) <> 'object' THEN
    RAISE EXCEPTION 'a playset item gmDetails object is required'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'lore' AND v_gm IS NOT NULL THEN
    RAISE EXCEPTION 'a lore proposal has no gmDetails'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'random-table' AND v_gm IS NOT NULL THEN
    RAISE EXCEPTION 'a random-table proposal has no gmDetails'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'plot-step' AND v_gm IS NOT NULL THEN
    RAISE EXCEPTION 'a plot-step proposal has no gmDetails'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'scene' AND v_gm IS NOT NULL THEN
    RAISE EXCEPTION 'a scene proposal has no gmDetails'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'introduction' AND v_gm IS NOT NULL THEN
    RAISE EXCEPTION 'an introduction proposal has no gmDetails'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'npc'
     AND p_item -> 'voice' IS NOT NULL
     AND jsonb_typeof(p_item -> 'voice') <> 'null' THEN
    RAISE EXCEPTION 'only an npc proposal has a voice'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'npc'
     AND p_item -> 'voice' IS NOT NULL
     AND jsonb_typeof(p_item -> 'voice') NOT IN ('string', 'null') THEN
    RAISE EXCEPTION 'an npc proposal voice must be text'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'npc'
     AND p_item -> 'rank' IS NOT NULL
     AND jsonb_typeof(p_item -> 'rank') <> 'null' THEN
    RAISE EXCEPTION 'only an npc proposal has a rank'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'npc'
     AND p_item -> 'rank' IS NOT NULL
     AND jsonb_typeof(p_item -> 'rank') <> 'null'
     AND p_item ->> 'rank' NOT IN
       ('troublesome', 'dangerous', 'formidable', 'extreme', 'epic') THEN
    RAISE EXCEPTION 'an npc proposal rank must be troublesome, dangerous, formidable, extreme or epic'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'location'
     AND p_item -> 'parentLocationId' IS NOT NULL
     AND jsonb_typeof(p_item -> 'parentLocationId') <> 'null' THEN
    RAISE EXCEPTION 'only a location proposal has a parent location'
      USING ERRCODE = '23514';
  END IF;

  -- A map background and a client-generated id belong to a
  -- location proposal alone (#383): the background names an
  -- uploaded image by file name as text, and the id names the
  -- location folder the browser copied that image into, which
  -- must be a uuid when carried.
  IF v_kind <> 'location'
     AND p_item -> 'mapBackgroundImageFilename' IS NOT NULL
     AND jsonb_typeof(p_item -> 'mapBackgroundImageFilename') <> 'null' THEN
    RAISE EXCEPTION 'only a location proposal has a map background'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'location'
     AND p_item -> 'mapBackgroundImageFilename' IS NOT NULL
     AND (
       jsonb_typeof(p_item -> 'mapBackgroundImageFilename')
         NOT IN ('string', 'null')
       OR (jsonb_typeof(p_item -> 'mapBackgroundImageFilename') = 'string'
         AND NOT (btrim(p_item ->> 'mapBackgroundImageFilename') <> ''))
     ) THEN
    RAISE EXCEPTION 'a location proposal mapBackgroundImageFilename must be text'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'location'
     AND p_item -> 'id' IS NOT NULL
     AND jsonb_typeof(p_item -> 'id') <> 'null' THEN
    RAISE EXCEPTION 'only a location proposal carries an id'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind = 'location'
     AND p_item ->> 'id' IS NOT NULL
     AND p_item ->> 'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'a location proposal id must be a location id'
      USING ERRCODE = '23514';
  END IF;

  -- Notes: an object of note contents for the three noted kinds,
  -- a single text for a scene (#866), and nothing for the rest.
  v_notes := p_item -> 'notes';
  IF v_notes IS NOT NULL AND jsonb_typeof(v_notes) = 'null' THEN
    v_notes := NULL;
  END IF;
  IF v_kind <> 'scene'
     AND v_notes IS NOT NULL AND jsonb_typeof(v_notes) <> 'object' THEN
    RAISE EXCEPTION 'a playset item notes object is required'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind <> 'scene' AND v_notes IS NOT NULL
     AND (
       (v_notes -> 'publicContent' IS NOT NULL
        AND jsonb_typeof(v_notes -> 'publicContent') NOT IN ('string', 'null'))
       OR (v_notes -> 'gmOnlyContent' IS NOT NULL
        AND jsonb_typeof(v_notes -> 'gmOnlyContent') NOT IN ('string', 'null'))
     ) THEN
    RAISE EXCEPTION 'playset item note contents must be text'
      USING ERRCODE = '23514';
  END IF;
  IF v_kind NOT IN ('npc', 'location', 'lore', 'scene') AND v_notes IS NOT NULL THEN
    RAISE EXCEPTION 'a random-table, plot-step or introduction proposal has no notes'
      USING ERRCODE = '23514';
  END IF;

  -- GM details carry only their kind's fields, as text (a
  -- location's `fields` an object of texts), as the shared check
  -- (#378, #393) requires of a proposal: anything else is refused
  -- here rather than coerced into a text column.
  IF v_gm IS NOT NULL THEN
    FOR v_key IN SELECT jsonb_object_keys(v_gm) LOOP
      IF v_kind = 'npc'
         AND v_key NOT IN ('goal', 'role', 'descriptor', 'disposition',
                           'activity', 'firstLook', 'revealedAspect') THEN
        RAISE EXCEPTION 'an npc proposal gmDetails field is not a known field'
          USING ERRCODE = '23514';
      END IF;
      IF v_kind = 'location'
         AND v_key NOT IN ('fields', 'descriptor', 'trouble',
                           'locationFeatures') THEN
        RAISE EXCEPTION 'a location proposal gmDetails field is not a known field'
          USING ERRCODE = '23514';
      END IF;
      IF v_key = 'fields' THEN
        IF jsonb_typeof(v_gm -> 'fields') NOT IN ('object', 'null') THEN
          RAISE EXCEPTION 'a location proposal gmDetails fields must be an object'
            USING ERRCODE = '23514';
        ELSIF jsonb_typeof(v_gm -> 'fields') = 'object' THEN
          FOR v_entry IN SELECT jsonb_object_keys(v_gm -> 'fields') LOOP
            IF jsonb_typeof(v_gm -> 'fields' -> v_entry)
               NOT IN ('string', 'null') THEN
              RAISE EXCEPTION 'a location proposal gmDetails fields entry must be text'
                USING ERRCODE = '23514';
            END IF;
          END LOOP;
        END IF;
      ELSIF jsonb_typeof(v_gm -> v_key) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'a playset item gmDetails field must be text'
          USING ERRCODE = '23514';
      END IF;
    END LOOP;
  END IF;

  -- A location parent names a location id; anything else is
  -- refused cleanly instead of failing the insert's cast.
  IF v_kind = 'location'
     AND p_item ->> 'parentLocationId' IS NOT NULL
     AND p_item ->> 'parentLocationId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'a location parent must be a location id'
      USING ERRCODE = '23514';
  END IF;

  -- A random table's die size is a whole number of faces or null
  -- (the default d100), and its rows an array of low/high/result
  -- objects with whole-number ranges and result text. Whether the
  -- ranges cover the die is the shared range check's business
  -- (#366); this refuses only what cannot be written.
  IF v_kind = 'random-table' THEN
    IF p_item -> 'dieSize' IS NOT NULL
       AND jsonb_typeof(p_item -> 'dieSize') NOT IN ('number', 'null') THEN
      RAISE EXCEPTION 'a random-table proposal dieSize must be a number'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(p_item -> 'dieSize') = 'number'
       AND (
         (p_item ->> 'dieSize')::numeric <> trunc((p_item ->> 'dieSize')::numeric)
         OR (p_item ->> 'dieSize')::numeric < 1
       ) THEN
      RAISE EXCEPTION 'a random-table proposal dieSize must be a positive whole number'
        USING ERRCODE = '23514';
    END IF;
    v_rows := p_item -> 'rows';
    IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'a random-table proposal rows must be an array'
        USING ERRCODE = '23514';
    END IF;
    FOR v_row IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
      IF jsonb_typeof(v_row) IS DISTINCT FROM 'object'
         OR jsonb_typeof(v_row -> 'low') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_row -> 'high') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_row -> 'result') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'a random-table proposal rows must each carry a low, a high and result text'
          USING ERRCODE = '23514';
      END IF;
      IF (v_row ->> 'low')::numeric <> trunc((v_row ->> 'low')::numeric)
         OR (v_row ->> 'high')::numeric <> trunc((v_row ->> 'high')::numeric) THEN
        RAISE EXCEPTION 'a random-table proposal rows must each carry a low, a high and result text'
          USING ERRCODE = '23514';
      END IF;
    END LOOP;
  END IF;

  -- A plot step's summary and details are text where carried.
  IF v_kind = 'plot-step' THEN
    IF p_item -> 'summary' IS NOT NULL
       AND jsonb_typeof(p_item -> 'summary') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'a plot-step proposal summary must be text'
        USING ERRCODE = '23514';
    END IF;
    IF p_item -> 'details' IS NOT NULL
       AND jsonb_typeof(p_item -> 'details') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'a plot-step proposal details must be text'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- A scene's opening, stakes, intent and notes are text where
  -- carried (#866): its single notes text, not a notes object.
  IF v_kind = 'scene' THEN
    IF p_item -> 'opening' IS NOT NULL
       AND jsonb_typeof(p_item -> 'opening') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'a scene proposal opening must be text'
        USING ERRCODE = '23514';
    END IF;
    IF p_item -> 'stakes' IS NOT NULL
       AND jsonb_typeof(p_item -> 'stakes') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'a scene proposal stakes must be text'
        USING ERRCODE = '23514';
    END IF;
    IF p_item -> 'intent' IS NOT NULL
       AND jsonb_typeof(p_item -> 'intent') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'a scene proposal intent must be text'
        USING ERRCODE = '23514';
    END IF;
    IF p_item -> 'notes' IS NOT NULL
       AND jsonb_typeof(p_item -> 'notes') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'a scene proposal notes must be text'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN v_kind;
END;
$$;

-- The shared item write (#725), recreated from the hand save's
-- version (#771) with the scene branch (#866): the item itself,
-- its GM details and its notes. The caller checks the item first
-- (`private.check_playset_item`) and owns the transaction, so a
-- refusal anywhere leaves no item, note or content behind. A hand
-- save (an item carrying the boolean `sharedWithPlayers`) never
-- reaches the scene branch: `save_playset_item` refuses every
-- kind but its four, as before.
CREATE OR REPLACE FUNCTION private.write_playset_item(
  p_playset_id text,
  p_item jsonb
)
RETURNS TABLE (item_id uuid, item_kind text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind text;
  v_name text;
  v_gm jsonb;
  v_notes jsonb;
  v_rows jsonb;
  v_item_id uuid;
  v_hand_save boolean;
  v_shared boolean;
  v_exists boolean := false;
  v_location_id uuid;
  v_npc_id uuid;
  v_lore_id uuid;
  v_table_id uuid;
  v_chapter_id uuid;
  v_scene_id uuid;
  v_note_id uuid;
  v_gm_only boolean;
BEGIN
  v_kind := p_item ->> 'kind';
  v_name := p_item ->> 'name';

  -- A JSON null counts as absent throughout the item: the client
  -- sends null for the fields a kind does not carry.
  v_gm := p_item -> 'gmDetails';
  IF v_gm IS NOT NULL AND jsonb_typeof(v_gm) = 'null' THEN
    v_gm := NULL;
  END IF;
  v_notes := p_item -> 'notes';
  IF v_notes IS NOT NULL AND jsonb_typeof(v_notes) = 'null' THEN
    v_notes := NULL;
  END IF;
  v_rows := p_item -> 'rows';

  -- The hand-save mode (#771): only a hand save carries
  -- `sharedWithPlayers`, and its caller has already refused an
  -- id belonging to another playset or another kind, so here
  -- the given id either names this playset's item of this kind
  -- (an update) or nothing yet (an insert under that id).
  v_hand_save := COALESCE(
    jsonb_typeof(p_item -> 'sharedWithPlayers') = 'boolean', false);
  v_shared := CASE WHEN v_hand_save
    THEN (p_item ->> 'sharedWithPlayers')::boolean
    ELSE false END;
  IF p_item ->> 'id' IS NOT NULL THEN
    v_item_id := (p_item ->> 'id')::uuid;
  END IF;
  IF v_hand_save THEN
    IF v_kind = 'npc' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.playset_npcs
        WHERE id = v_item_id AND playset_id = p_playset_id
      ) INTO v_exists;
    ELSIF v_kind = 'location' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.playset_locations
        WHERE id = v_item_id AND playset_id = p_playset_id
      ) INTO v_exists;
    ELSIF v_kind = 'lore' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.playset_lore
        WHERE id = v_item_id AND playset_id = p_playset_id
      ) INTO v_exists;
    ELSIF v_kind = 'random-table' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.playset_random_tables
        WHERE id = v_item_id AND playset_id = p_playset_id
      ) INTO v_exists;
    ELSE
      v_exists := false;
    END IF;
  END IF;

  -- Write the item itself. Exactly one of the parent variables
  -- below is set, naming the item to its notes; a location's
  -- parent guard fires on a new location's insert when the
  -- parent belongs to another playset, aborting the whole
  -- write.
  IF v_kind = 'npc' THEN
    IF v_hand_save AND v_exists THEN
      UPDATE public.playset_npcs
        SET name = v_name,
            voice = p_item ->> 'voice',
            rank = p_item ->> 'rank',
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = p_playset_id;
    ELSE
      INSERT INTO public.playset_npcs
        (id, playset_id, name, voice, rank, shared_with_players)
      VALUES
        (COALESCE(v_item_id, gen_random_uuid()), p_playset_id, v_name,
         p_item ->> 'voice', p_item ->> 'rank', v_shared)
      RETURNING id INTO v_item_id;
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
    IF v_hand_save AND v_exists THEN
      UPDATE public.playset_locations
        SET name = v_name,
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = p_playset_id;
    ELSE
      INSERT INTO public.playset_locations
        (id, playset_id, name, parent_location_id,
         map, map_background_image_filename, shared_with_players)
      VALUES
        (COALESCE(v_item_id, gen_random_uuid()), p_playset_id, v_name,
         (p_item ->> 'parentLocationId')::uuid,
         CASE WHEN p_item ->> 'mapBackgroundImageFilename' IS NOT NULL
           THEN '{}'::jsonb END,
         p_item ->> 'mapBackgroundImageFilename', v_shared)
      RETURNING id INTO v_item_id;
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
    IF v_hand_save AND v_exists THEN
      UPDATE public.playset_lore
        SET name = v_name,
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = p_playset_id;
    ELSE
      INSERT INTO public.playset_lore
        (id, playset_id, name, shared_with_players)
      VALUES
        (COALESCE(v_item_id, gen_random_uuid()), p_playset_id, v_name,
         v_shared)
      RETURNING id INTO v_item_id;
    END IF;
    v_lore_id := v_item_id;
  ELSIF v_kind = 'random-table' THEN
    IF v_hand_save AND v_exists THEN
      UPDATE public.playset_random_tables
        SET name = v_name,
            die_size = ((p_item ->> 'dieSize')::numeric)::integer,
            rows = v_rows,
            shared_with_players = v_shared
        WHERE id = v_item_id AND playset_id = p_playset_id;
    ELSE
      INSERT INTO public.playset_random_tables
        (id, playset_id, name, die_size, rows, shared_with_players)
      VALUES
        (COALESCE(v_item_id, gen_random_uuid()), p_playset_id, v_name,
         ((p_item ->> 'dieSize')::numeric)::integer, v_rows, v_shared)
      RETURNING id INTO v_item_id;
    END IF;
  ELSIF v_kind IN ('scene', 'plot-step') THEN
    -- A scene, and an older pending plot step read as one (#866):
    -- lock the playset row before taking the next order, so two
    -- scene items written at once cannot both read the same
    -- maximum and land on the same order. The scene goes at the
    -- end of the adventure's first chapter by order, making a
    -- "Story" chapter first when the adventure has none.
    PERFORM id FROM public.playsets WHERE id = p_playset_id FOR UPDATE;
    SELECT c.id INTO v_chapter_id
      FROM public.playset_chapters AS c
     WHERE c.playset_id = p_playset_id
     ORDER BY c.sort_order ASC, c.created_at ASC, c.id ASC
     LIMIT 1;
    IF v_chapter_id IS NULL THEN
      INSERT INTO public.playset_chapters
        (playset_id, title, summary, sort_order)
      VALUES (p_playset_id, 'Story', '', 0)
      RETURNING id INTO v_chapter_id;
    END IF;
    INSERT INTO public.playset_scenes
      (playset_id, chapter_id, title, opening, stakes, intent,
       notes, sort_order)
    VALUES
      (p_playset_id, v_chapter_id, p_item ->> 'title',
       coalesce(CASE WHEN v_kind = 'scene'
         THEN p_item ->> 'opening' END, ''),
       coalesce(CASE WHEN v_kind = 'scene'
         THEN p_item ->> 'stakes' END, ''),
       coalesce(CASE WHEN v_kind = 'scene'
         THEN p_item ->> 'intent' ELSE p_item ->> 'summary' END, ''),
       coalesce(CASE WHEN v_kind = 'scene'
         THEN p_item ->> 'notes' ELSE p_item ->> 'details' END, ''),
       (SELECT coalesce(max(sort_order), -1) + 1
          FROM public.playset_scenes
          WHERE chapter_id = v_chapter_id))
    RETURNING id INTO v_scene_id;
    v_item_id := v_scene_id;
    v_kind := 'scene';
  ELSE
    UPDATE public.playsets
      SET introduction = p_item ->> 'introduction'
      WHERE id = p_playset_id;
    v_item_id := p_playset_id::uuid;
  END IF;

  -- Its public and GM-only notes, each with its note content, in
  -- the same transaction: a refusal anywhere above or below
  -- leaves no item, note or content behind. An existing note
  -- row for a side is kept and its content replaced, a missing
  -- one created, so a repeat hand save still leaves exactly two
  -- notes. The other kinds have no notes object, as their stored
  -- items have none (a scene's notes are its column above).
  IF v_kind IN ('npc', 'location', 'lore') THEN
    FOR v_gm_only IN SELECT unnest(ARRAY[false, true]) LOOP
      SELECT n.id INTO v_note_id
        FROM public.playset_notes AS n
        WHERE n.playset_id = p_playset_id
          AND n.gm_only = v_gm_only
          AND n.location_id IS NOT DISTINCT FROM v_location_id
          AND n.npc_id IS NOT DISTINCT FROM v_npc_id
          AND n.lore_id IS NOT DISTINCT FROM v_lore_id;
      IF NOT FOUND THEN
        INSERT INTO public.playset_notes
          (playset_id, location_id, npc_id, lore_id, gm_only)
        VALUES (p_playset_id, v_location_id, v_npc_id, v_lore_id, v_gm_only)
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

-- The apply function recreated on top of the shared checks and
-- write (#725, #866): its proposal, caller and creator checks and
-- the marking of the proposal applied stay here, exactly as
-- Spec 1 left them.
CREATE OR REPLACE FUNCTION public.apply_playset_proposal(
  p_proposal_message_id uuid,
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
  v_proposal_state text;
  v_kind text;
  v_item_id uuid;
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'only the playset creator can apply a proposal'
      USING ERRCODE = '42501';
  END IF;

  -- The proposal must be a pending proposal in the caller's own
  -- conversation on a playset (decision #330). Lock its row so the
  -- state cannot move between the check and the marking below, and
  -- read the playset and its creator from the conversation's own
  -- target, never from the item.
  SELECT c.playset_id, p.creator, m.proposal_state
    INTO v_playset_id, v_creator, v_proposal_state
    FROM public.builder_messages AS m
    JOIN public.builder_conversations AS c ON c.id = m.conversation_id
    JOIN public.playsets AS p ON p.id = c.playset_id
    WHERE m.id = p_proposal_message_id
      AND c.owner_id = (select auth.uid())
      AND c.playset_id IS NOT NULL
    FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'that proposal is not in your conversation on this playset'
      USING ERRCODE = '23514';
  END IF;

  -- Only the playset's creator applies its proposals. The function
  -- checks this itself; a cleared creator (deleted user) never
  -- qualifies.
  IF v_creator IS DISTINCT FROM (select auth.uid()) THEN
    RAISE EXCEPTION 'only the playset creator can apply a proposal'
      USING ERRCODE = '42501';
  END IF;

  IF v_proposal_state IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'only a pending proposal can be applied'
      USING ERRCODE = '23514';
  END IF;

  -- The shared item check, then the shared write, in this
  -- transaction: a refusal anywhere leaves the proposal pending
  -- and writes nothing.
  SELECT private.check_playset_item(p_item) INTO v_kind;

  SELECT w.item_id, w.item_kind INTO v_item_id, v_kind
    FROM private.write_playset_item(v_playset_id, p_item) AS w;

  UPDATE public.builder_messages
    SET proposal_state = 'applied'
    WHERE id = p_proposal_message_id;

  RETURN QUERY SELECT v_item_id, v_kind;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.check_playset_item(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.write_playset_item(text, jsonb) FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.apply_playset_proposal(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_playset_proposal(uuid, jsonb) TO authenticated;

COMMIT;
