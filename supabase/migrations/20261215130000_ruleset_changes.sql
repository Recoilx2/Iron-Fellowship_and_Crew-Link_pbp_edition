-- Applying a ruleset change records a version in one step (#320, part of
-- spec #248; decisions #307 and #330).
--
-- `ruleset_changes` holds one row per applied change: the ruleset, the
-- change itself, the object before and after it (from the change
-- module's apply result, #310/#311), who applied it and when, and
-- whether it has been undone. `undo_of` names the change an undo row
-- undoes (null for a normal apply), so the history can tell an undo
-- from a proposal apply. Only that ruleset's creator reads or writes
-- these rows (decision #307); the creator check is written out in the
-- policies as the rulesets table's own write policies write it.
--
-- `apply_ruleset_change` is the one write path: in a single transaction
-- it refuses anyone but the ruleset's creator (checked here, never
-- trusting the client), refuses a caller whose `updated_at` no longer
-- matches the row's (so one apply never silently overwrites another),
-- writes the new content and settings, sets `updated_at = now()`
-- itself, records the change row, and -- when asked -- marks the
-- undone change undone and the proposal's message applied, each in
-- that same transaction. A refusal anywhere changes nothing. Updating
-- the rulesets row fires the broadcast trigger of spec #247
-- (20261211120000_ruleset_broadcast), so open campaigns reload.
--
-- It runs after the rulesets catalogue, after the broadcast trigger
-- whose update it makes, and after the builder conversations migration
-- (#315, 20261215120000) whose `builder_messages` proposals it marks
-- applied: filename order is the run order, and every call that does
-- not name a proposal message still runs when only this file is present
-- (the message lookup happens only for a call that names one).
--
-- Conventions: see supabase/migrations/README.md. This file runs once in
-- filename order; its CREATE / DROP guards keep it safe to re-run by
-- hand. Applied migrations are never edited.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ruleset_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ruleset_id text NOT NULL REFERENCES public.rulesets (id) ON DELETE CASCADE,
  change jsonb NOT NULL,
  before_object jsonb,
  after_object jsonb,
  applied_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  undone boolean NOT NULL DEFAULT false,
  undo_of uuid REFERENCES public.ruleset_changes (id) ON DELETE SET NULL,
  CONSTRAINT ruleset_changes_change_object CHECK (jsonb_typeof(change) = 'object')
);

CREATE INDEX IF NOT EXISTS ruleset_changes_by_ruleset
  ON public.ruleset_changes (ruleset_id, created_at DESC);

ALTER TABLE public.ruleset_changes ENABLE ROW LEVEL SECURITY;

-- The ruleset's creator, and nobody else, reads and writes its change
-- history. The checks name the row's own ruleset (plus the creator
-- lookup on the rulesets table), never re-querying this table.
DROP POLICY IF EXISTS "ruleset_changes_select_creator" ON public.ruleset_changes;
CREATE POLICY "ruleset_changes_select_creator" ON public.ruleset_changes
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.rulesets AS r
      WHERE r.id = ruleset_changes.ruleset_id
        AND r.source = 'user'
        AND r.creator = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "ruleset_changes_insert_creator" ON public.ruleset_changes;
CREATE POLICY "ruleset_changes_insert_creator" ON public.ruleset_changes
  FOR INSERT TO authenticated WITH CHECK (
    applied_by = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.rulesets AS r
      WHERE r.id = ruleset_changes.ruleset_id
        AND r.source = 'user'
        AND r.creator = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "ruleset_changes_update_creator" ON public.ruleset_changes;
CREATE POLICY "ruleset_changes_update_creator" ON public.ruleset_changes
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.rulesets AS r
      WHERE r.id = ruleset_changes.ruleset_id
        AND r.source = 'user'
        AND r.creator = (select auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.rulesets AS r
      WHERE r.id = ruleset_changes.ruleset_id
        AND r.source = 'user'
        AND r.creator = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "ruleset_changes_delete_creator" ON public.ruleset_changes;
CREATE POLICY "ruleset_changes_delete_creator" ON public.ruleset_changes
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.rulesets AS r
      WHERE r.id = ruleset_changes.ruleset_id
        AND r.source = 'user'
        AND r.creator = (select auth.uid())
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ruleset_changes TO authenticated;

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
  -- silently overwrite the newer state.
  IF v_updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'the ruleset changed; try again'
      USING ERRCODE = '40001';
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
    UPDATE public.builder_messages SET proposal_state = 'applied' WHERE id = p_proposal_message_id;
  END IF;

  RETURN QUERY SELECT v_change_id, v_ruleset_updated_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_ruleset_change(text, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_ruleset_change(text, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz, uuid, uuid) TO authenticated;

COMMIT;
