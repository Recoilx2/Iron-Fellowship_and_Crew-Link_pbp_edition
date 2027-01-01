-- Saving an adventure threat by hand in one transaction (#840, spec
-- #708, user stories 3 and 20): the database half of the threat form,
-- the one form the adventure page and a campaign's copy share.
--
-- `save_playset_threat(p_playset_id, p_threat)` takes the threat the
-- form built, with the uuid the form chose when it opened (`id`), and
-- writes the threat row and its GM details row in one call: the row
-- takes the name, the rank, what players see (`description`), the
-- menace ticks so far and the reveal flag (`sharedWithPlayers`); the
-- GM details take the goal, what happens when the track fills
-- (`whenFull`) and the GM's notes. Saving again with the same id
-- updates that one threat and its one GM details row, so a reply lost
-- on the way back never leaves a second threat behind; a new threat
-- sorts after the adventure's others. The threat's pictures are not
-- this call's: an edit leaves the stored `picture_ids` and order
-- alone (the library picker ticket brings them), and a threat never
-- moves to another adventure by this save.
--
-- Only the adventure's creator may save (decision #358): the caller
-- is checked from `auth.uid()` and refused with 42501, writing
-- nothing. The function is SECURITY INVOKER, so the creator-only row
-- rules on both tables are what allow the writes, and a threat id
-- naming a row of another adventure -- invisible under those rules --
-- is refused with 23514 rather than moved. Every shape it cannot
-- write is refused with 23514 before anything is written: a missing
-- or non-uuid id, a blank name, a rank nobody knows (dangerous by
-- default), menace ticks outside the forty-tick track, a field that
-- is not the text or boolean the column holds, and a field it does
-- not know at all -- never silently ignored. A JSON null counts as
-- absent throughout, and a blank GM detail is stored as empty
-- (null), as the adventure package's own threats do.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- in filename order, after the threats tables and their row rules
-- (20270301100000_threats.sql); the CREATE OR REPLACE form keeps it
-- safe to re-run by hand. Applied migrations are never edited.

BEGIN;

-- The saved threat's id is returned under its own name: calling the
-- column `threat_id` would make the GM details row's `threat_id`
-- below ambiguous with this function's out parameter, and Postgres
-- refuses that rather than guessing (the live test caught it).
CREATE OR REPLACE FUNCTION public.save_playset_threat(
  p_playset_id text,
  p_threat jsonb
)
RETURNS TABLE (saved_threat_id uuid)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  v_id uuid;
  v_name text;
  v_rank text;
  v_ticks integer;
  v_description text;
  v_shared boolean;
  v_goal text;
  v_when_full text;
  v_notes text;
  v_key text;
  v_unknown text;
  v_owner_playset text;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'only the playset creator saves its threats' USING ERRCODE = '42501';
  END IF;

  IF p_playset_id IS NULL OR btrim(p_playset_id) = '' THEN
    RAISE EXCEPTION 'a playset is required to save a threat' USING ERRCODE = '23514';
  END IF;

  -- The row rules allow this caller's writes; the check is what names
  -- the refusal for anyone else, before anything is written.
  IF NOT private.is_playset_creator(p_playset_id) THEN
    RAISE EXCEPTION 'only the playset creator saves its threats' USING ERRCODE = '42501';
  END IF;

  IF p_threat IS NULL OR jsonb_typeof(p_threat) <> 'object' THEN
    RAISE EXCEPTION 'a threat object is required' USING ERRCODE = '23514';
  END IF;

  -- Fields the save does not know are refused, never ignored.
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
    FROM jsonb_object_keys(p_threat) AS k
   WHERE k NOT IN (
     'id', 'name', 'rank', 'menaceTicks', 'description',
     'sharedWithPlayers', 'goal', 'whenFull', 'notes'
   );
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'the threat carries fields it does not know: %', v_unknown
      USING ERRCODE = '23514';
  END IF;

  -- The id the form chose when it opened: what makes a retry update
  -- that threat instead of adding a copy.
  IF p_threat ->> 'id' IS NULL THEN
    RAISE EXCEPTION 'a threat needs the id the form chose' USING ERRCODE = '23514';
  END IF;
  IF (p_threat ->> 'id')
     !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'the threat id is not a uuid' USING ERRCODE = '23514';
  END IF;
  v_id := (p_threat ->> 'id')::uuid;

  -- The text fields: a value that is not text is a shape this save
  -- cannot write.
  FOREACH v_key IN ARRAY ARRAY[
    'name', 'rank', 'description', 'goal', 'whenFull', 'notes'
  ] LOOP
    IF p_threat -> v_key IS NOT NULL
       AND jsonb_typeof(p_threat -> v_key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'the threat''s % is not text', v_key USING ERRCODE = '23514';
    END IF;
  END LOOP;

  v_name := btrim(COALESCE(p_threat ->> 'name', ''));
  IF v_name = '' THEN
    RAISE EXCEPTION 'a threat needs a name' USING ERRCODE = '23514';
  END IF;

  v_rank := COALESCE(p_threat ->> 'rank', 'dangerous');
  IF v_rank NOT IN ('troublesome', 'dangerous', 'formidable', 'extreme', 'epic') THEN
    RAISE EXCEPTION 'unknown threat rank %', v_rank USING ERRCODE = '23514';
  END IF;

  -- Menace ticks: a whole number of ticks on the forty-tick track,
  -- nothing outside it.
  IF p_threat -> 'menaceTicks' IS NOT NULL
     AND jsonb_typeof(p_threat -> 'menaceTicks') <> 'null' THEN
    IF jsonb_typeof(p_threat -> 'menaceTicks') <> 'number'
       OR (p_threat ->> 'menaceTicks') !~ '^[0-9]{1,3}$' THEN
      RAISE EXCEPTION 'menace ticks are whole ticks from 0 to 40'
        USING ERRCODE = '23514';
    END IF;
    v_ticks := (p_threat ->> 'menaceTicks')::integer;
  ELSE
    v_ticks := 0;
  END IF;
  IF v_ticks < 0 OR v_ticks > 40 THEN
    RAISE EXCEPTION 'menace ticks run from 0 to 40: % is outside the track', v_ticks
      USING ERRCODE = '23514';
  END IF;

  IF p_threat -> 'sharedWithPlayers' IS NOT NULL
     AND jsonb_typeof(p_threat -> 'sharedWithPlayers') NOT IN ('boolean', 'null') THEN
    RAISE EXCEPTION 'the threat''s sharing is true or false' USING ERRCODE = '23514';
  END IF;
  v_shared := COALESCE((p_threat ->> 'sharedWithPlayers')::boolean, false);

  v_description := COALESCE(p_threat ->> 'description', '');
  -- A GM detail left blank is stored empty, as the package's do.
  v_goal := NULLIF(p_threat ->> 'goal', '');
  v_when_full := NULLIF(p_threat ->> 'whenFull', '');
  v_notes := NULLIF(p_threat ->> 'notes', '');

  -- The threat itself, under the form's id. Only the visible row is
  -- found under the row rules: an id belonging to another adventure's
  -- threat is refused by the insert's duplicate below, never moved.
  SELECT t.playset_id INTO v_owner_playset
    FROM public.playset_threats AS t
   WHERE t.id = v_id;

  IF FOUND THEN
    IF v_owner_playset IS DISTINCT FROM p_playset_id THEN
      RAISE EXCEPTION 'that threat id belongs to another playset'
        USING ERRCODE = '23514';
    END IF;
    UPDATE public.playset_threats AS t
       SET name = v_name,
           rank = v_rank,
           menace_ticks = v_ticks,
           description = v_description,
           shared_with_players = v_shared
     WHERE t.id = v_id;
  ELSE
    BEGIN
      INSERT INTO public.playset_threats (
        id, playset_id, name, rank, menace_ticks, description,
        shared_with_players, sort_order
      )
      VALUES (
        v_id,
        p_playset_id,
        v_name,
        v_rank,
        v_ticks,
        v_description,
        v_shared,
        COALESCE(
          (
            SELECT MAX(other.sort_order) + 1
              FROM public.playset_threats AS other
             WHERE other.playset_id = p_playset_id
          ),
          0
        )
      );
    EXCEPTION WHEN unique_violation THEN
      -- A threat of another adventure holds this id: the row rules
      -- hide it from the read above, so it arrives here.
      RAISE EXCEPTION 'that threat id belongs to another playset'
        USING ERRCODE = '23514';
    END;
  END IF;

  -- Its GM details, one row per threat: a repeat save updates the row
  -- it wrote before rather than adding a second.
  INSERT INTO public.playset_threat_gm_details AS details (
    threat_id, goal, when_full, notes
  )
  VALUES (v_id, v_goal, v_when_full, v_notes)
  ON CONFLICT (threat_id) DO UPDATE
    SET goal = EXCLUDED.goal,
        when_full = EXCLUDED.when_full,
        notes = EXCLUDED.notes;

  saved_threat_id := v_id;
  RETURN NEXT;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_playset_threat(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_playset_threat(text, jsonb) TO authenticated;

COMMIT;
