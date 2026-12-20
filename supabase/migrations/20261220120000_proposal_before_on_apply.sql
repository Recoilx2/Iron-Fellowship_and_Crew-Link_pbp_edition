-- Record what an applied change replaced beside its proposal (#593).
--
-- Replaces `apply_ruleset_change` (20261215130000_ruleset_changes.sql)
-- with the same function except for the step that marks a proposal's
-- message applied: it also merges the call's `p_before` into the
-- message's saved proposal jsonb, beside its `change`. A card
-- re-rendered after a reload can then preview an applied remove from
-- that recorded before — the removed object is already gone from the
-- content the card recomputes against, so without it the card showed
-- nothing for what was removed. The merge rides in the same
-- transaction as the content write, the change-history row and the
-- applied mark, so a saved proposal's before always matches the apply
-- that recorded it. Proposals applied before this migration keep no
-- recorded before and preview as they did.
--
-- This file runs after the function it replaces and after the builder
-- conversations migration whose `builder_messages` proposals it marks
-- applied: filename order is the run order. It only replaces the
-- function; the table, its policies and grants stand as first created.

BEGIN;

CREATE OR REPLACE FUNCTION public.apply_ruleset_change(
  p_ruleset_id text,
  p_content jsonb,
  p_settings jsonb,
  p_change jsonb,
  p_before jsonb,
  p_after jsonb,
  p_expected_updated_at timestamptz,
  p_undo_of uuid DEFAULT NULL,
  p_proposal_message_id uuid DEFAULT NULL
)
RETURNS TABLE (change_id uuid, ruleset_updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source text;
  v_creator uuid;
  v_updated_at timestamptz;
  v_undo_ruleset_id text;
  v_undo_undone boolean;
  v_proposal_state text;
  v_change_id uuid;
  v_ruleset_updated_at timestamptz;
BEGIN
  -- Lock the ruleset row first: applies to one ruleset serialize here,
  -- so the stale check below cannot race another apply.
  SELECT r.source, r.creator, r.updated_at
    INTO v_source, v_creator, v_updated_at
    FROM public.rulesets AS r
    WHERE r.id = p_ruleset_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ruleset not found';
  END IF;

  -- Only a user ruleset's creator applies changes to it. The function
  -- checks this itself; signed-out callers and a cleared creator
  -- (deleted user) never qualify.
  IF (select auth.uid()) IS NULL
     OR v_source <> 'user'
     OR v_creator IS DISTINCT FROM (select auth.uid()) THEN
    RAISE EXCEPTION 'only the ruleset creator can apply a change'
      USING ERRCODE = '42501';
  END IF;

  -- The caller computed the new content from a row at
  -- p_expected_updated_at; if the row has moved since, applying would
  -- silently overwrite the newer state. The refusal uses 23514 like
  -- every other refusal here, never 40001 (serialization_failure):
  -- the gateway masks that code as a 504 upstream timeout, so the
  -- caller would never see this message (#320 review round 1).
  IF v_updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'the ruleset changed; try again'
      USING ERRCODE = '23514';
  END IF;

  IF p_change IS NULL OR jsonb_typeof(p_change) <> 'object' THEN
    RAISE EXCEPTION 'a change object is required';
  END IF;
  IF p_content IS NULL OR jsonb_typeof(p_content) <> 'object' THEN
    RAISE EXCEPTION 'the new ruleset content object is required';
  END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN
    RAISE EXCEPTION 'the new ruleset settings object is required';
  END IF;

  -- An undo names the change it undoes: it must be this ruleset's own
  -- change and not already undone. Lock its row so two undos of the
  -- same change cannot both land.
  IF p_undo_of IS NOT NULL THEN
    SELECT c.ruleset_id, c.undone
      INTO v_undo_ruleset_id, v_undo_undone
      FROM public.ruleset_changes AS c
      WHERE c.id = p_undo_of
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'that change does not exist'
        USING ERRCODE = '23514';
    END IF;
    IF v_undo_ruleset_id IS DISTINCT FROM p_ruleset_id THEN
      RAISE EXCEPTION 'that change belongs to another ruleset'
        USING ERRCODE = '23514';
    END IF;
    IF v_undo_undone THEN
      RAISE EXCEPTION 'that change is already undone'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- A proposal apply names the message carrying the proposal: it must
  -- be a pending proposal in the caller's own conversation on this
  -- ruleset (decision #330). Lock its row so the state cannot move
  -- between the check and the marking below.
  IF p_proposal_message_id IS NOT NULL THEN
    SELECT m.proposal_state
      INTO v_proposal_state
      FROM public.builder_messages AS m
      JOIN public.builder_conversations AS c ON c.id = m.conversation_id
      WHERE m.id = p_proposal_message_id
        AND c.owner_id = (select auth.uid())
        AND c.ruleset_id = p_ruleset_id
      FOR UPDATE OF m;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'that proposal is not in your conversation on this ruleset'
        USING ERRCODE = '23514';
    END IF;
    IF v_proposal_state IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'only a pending proposal can be applied'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Write the new content and settings. The rulesets row's own
  -- updated_at trigger would set the timestamp too; setting it here
  -- keeps the apply's contract in this function (decision #330). The
  -- broadcast trigger fires on this update either way.
  UPDATE public.rulesets AS r
    SET content = p_content,
        settings = p_settings,
        updated_at = now()
    WHERE r.id = p_ruleset_id
    RETURNING r.updated_at INTO v_ruleset_updated_at;

  -- Record this call as a change row: the change and the object
  -- before and after it, applied by the caller, naming the change it
  -- undoes when this call is an undo.
  INSERT INTO public.ruleset_changes (ruleset_id, change, before_object, after_object, applied_by, undo_of)
  VALUES (p_ruleset_id, p_change, p_before, p_after, (select auth.uid()), p_undo_of)
  RETURNING id INTO v_change_id;

  IF p_undo_of IS NOT NULL THEN
    UPDATE public.ruleset_changes SET undone = true WHERE id = p_undo_of;
  END IF;

  IF p_proposal_message_id IS NOT NULL THEN
    -- Mark the proposal applied and record what its change replaced
    -- beside the saved change (#593): an applied remove's object is
    -- gone from the new content, so the card re-read after a reload
    -- previews it from this before instead of nothing. A saved
    -- proposal that is not a jsonb object keeps its shape.
    UPDATE public.builder_messages AS m
    SET proposal_state = 'applied',
        proposal = CASE
          WHEN jsonb_typeof(m.proposal) = 'object'
          THEN m.proposal || jsonb_build_object('before', p_before)
          ELSE m.proposal
        END
    WHERE m.id = p_proposal_message_id;
  END IF;

  RETURN QUERY SELECT v_change_id, v_ruleset_updated_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_ruleset_change(text, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_ruleset_change(text, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz, uuid, uuid) TO authenticated;

COMMIT;
