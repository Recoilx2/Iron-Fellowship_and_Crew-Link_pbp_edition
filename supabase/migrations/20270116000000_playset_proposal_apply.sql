-- Applying a playset proposal writes its item in one step (ticket
-- #379, part of spec #250; decisions #330 and #388). The builder for
-- a playset proposes NPCs, locations and lore entries as cards
-- (#378); the creator applies or dismisses each from its card.
-- Dismiss only saves the proposal's dismissed state
-- (saveBuilderProposalState); apply goes through the one function
-- below, mirroring the ruleset builder's apply (#320, decision
-- #330): the function checks the caller itself and saves the item
-- and the applied state together, so the card never writes playset
-- rows directly.
--
-- `apply_playset_proposal(p_proposal_message_id, p_item)` takes the
-- pending proposal's builder message and the item to write: its
-- kind ("npc", "location" or "lore"), its name, a location's
-- optional parent location id, an NPC's optional voice, the GM
-- details fields for its kind where it has them, and both notes'
-- contents (`notes.publicContent` / `notes.gmOnlyContent`, base64
-- Yjs -- the client converts the proposal's Markdown notes with
-- the Markdown-to-Yjs helper before calling, decision #388: item
-- text lives in playset notes mirroring world notes, one public
-- and one GM-only note per item). In one transaction it inserts
-- the item, its GM details row (NPCs and locations), its public
-- and GM-only notes and their note contents, and marks the
-- proposal applied. It refuses, writing nothing, when the caller
-- is not the playset's creator, when the message is not a pending
-- proposal in the caller's conversation on this playset, or when
-- the item's shape cannot be written -- a location whose parent
-- belongs to another playset is refused by that table's own guard,
-- leaving nothing written and the proposal pending. A later
-- migration extends the function to the other proposal kinds
-- (#380); this one covers NPCs, locations and lore only.
--
-- It runs after the playset item tables (#363, #364, #365), after
-- the builder conversations and their playset target (#315, #487)
-- whose messages it marks applied, and after the playsets table
-- whose creator it checks: filename order is the run order.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order; its CREATE / DROP guards keep it safe to
-- re-run by hand. Applied migrations are never edited.

BEGIN;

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
  v_name text;
  v_gm jsonb;
  v_notes jsonb;
  v_item_id uuid;
  v_location_id uuid;
  v_npc_id uuid;
  v_lore_id uuid;
  v_note_id uuid;
  v_key text;
  v_entry text;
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

  -- The item's shape: an object naming a kind this function writes,
  -- a non-blank name, and the fields that kind carries. Everything
  -- else is refused here, writing nothing; the tables' own guards
  -- (a location parent from another playset, say) refuse the rest
  -- by aborting this transaction.
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    RAISE EXCEPTION 'a playset item object is required'
      USING ERRCODE = '23514';
  END IF;
  v_kind := p_item ->> 'kind';
  IF v_kind IS DISTINCT FROM 'npc'
     AND v_kind IS DISTINCT FROM 'location'
     AND v_kind IS DISTINCT FROM 'lore' THEN
    RAISE EXCEPTION 'only an npc, location or lore proposal can be applied here'
      USING ERRCODE = '23514';
  END IF;
  IF jsonb_typeof(p_item -> 'name') IS DISTINCT FROM 'string'
     OR NOT (btrim(p_item ->> 'name') <> '') THEN
    RAISE EXCEPTION 'a playset item needs a name'
      USING ERRCODE = '23514';
  END IF;
  v_name := p_item ->> 'name';

  -- A JSON null counts as absent throughout the item: the client
  -- sends null for the fields a kind does not carry.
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
  IF v_kind <> 'location'
     AND p_item -> 'parentLocationId' IS NOT NULL
     AND jsonb_typeof(p_item -> 'parentLocationId') <> 'null' THEN
    RAISE EXCEPTION 'only a location proposal has a parent location'
      USING ERRCODE = '23514';
  END IF;

  v_notes := p_item -> 'notes';
  IF v_notes IS NOT NULL AND jsonb_typeof(v_notes) = 'null' THEN
    v_notes := NULL;
  END IF;
  IF v_notes IS NOT NULL AND jsonb_typeof(v_notes) <> 'object' THEN
    RAISE EXCEPTION 'a playset item notes object is required'
      USING ERRCODE = '23514';
  END IF;
  IF v_notes IS NOT NULL
     AND (
       (v_notes -> 'publicContent' IS NOT NULL
        AND jsonb_typeof(v_notes -> 'publicContent') NOT IN ('string', 'null'))
       OR (v_notes -> 'gmOnlyContent' IS NOT NULL
        AND jsonb_typeof(v_notes -> 'gmOnlyContent') NOT IN ('string', 'null'))
     ) THEN
    RAISE EXCEPTION 'playset item note contents must be text'
      USING ERRCODE = '23514';
  END IF;

  -- GM details carry only their kind's fields, as text (a
  -- location's `fields` an object of texts), as the shared check
  -- (#378) requires of a proposal: anything else is refused here
  -- rather than coerced into a text column.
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

  -- Write the item itself. Exactly one of the parent variables
  -- below is set, naming the new item to its notes; a location's
  -- parent guard fires on this insert when the parent belongs to
  -- another playset, aborting the whole apply.
  IF v_kind = 'npc' THEN
    INSERT INTO public.playset_npcs (playset_id, name, voice)
    VALUES (v_playset_id, v_name, p_item ->> 'voice')
    RETURNING id INTO v_npc_id;
    v_item_id := v_npc_id;

    INSERT INTO public.playset_npc_gm_details
      (npc_id, goal, role, descriptor, disposition, activity,
       first_look, revealed_aspect)
    VALUES
      (v_npc_id,
       v_gm ->> 'goal', v_gm ->> 'role', v_gm ->> 'descriptor',
       v_gm ->> 'disposition', v_gm ->> 'activity',
       v_gm ->> 'firstLook', v_gm ->> 'revealedAspect');
  ELSIF v_kind = 'location' THEN
    INSERT INTO public.playset_locations
      (playset_id, name, parent_location_id)
    VALUES
      (v_playset_id, v_name,
       NULLIF(p_item ->> 'parentLocationId', '')::uuid)
    RETURNING id INTO v_location_id;
    v_item_id := v_location_id;

    INSERT INTO public.playset_location_gm_details
      (location_id, fields, descriptor, trouble, location_features)
    VALUES
      (v_location_id,
       v_gm -> 'fields', v_gm ->> 'descriptor', v_gm ->> 'trouble',
       v_gm ->> 'locationFeatures');
  ELSE
    INSERT INTO public.playset_lore (playset_id, name)
    VALUES (v_playset_id, v_name)
    RETURNING id INTO v_lore_id;
    v_item_id := v_lore_id;
  END IF;

  -- Its public and GM-only notes, each with its note content, in
  -- the same transaction: a refusal anywhere above or below
  -- leaves no item, note or content behind.
  INSERT INTO public.playset_notes
    (playset_id, location_id, npc_id, lore_id, gm_only)
  VALUES (v_playset_id, v_location_id, v_npc_id, v_lore_id, false)
  RETURNING id INTO v_note_id;
  INSERT INTO public.playset_note_contents (note_id, content)
  VALUES (v_note_id, v_notes ->> 'publicContent');

  INSERT INTO public.playset_notes
    (playset_id, location_id, npc_id, lore_id, gm_only)
  VALUES (v_playset_id, v_location_id, v_npc_id, v_lore_id, true)
  RETURNING id INTO v_note_id;
  INSERT INTO public.playset_note_contents (note_id, content)
  VALUES (v_note_id, v_notes ->> 'gmOnlyContent');

  UPDATE public.builder_messages
    SET proposal_state = 'applied'
    WHERE id = p_proposal_message_id;

  RETURN QUERY SELECT v_item_id, v_kind;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_playset_proposal(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_playset_proposal(uuid, jsonb) TO authenticated;

COMMIT;
