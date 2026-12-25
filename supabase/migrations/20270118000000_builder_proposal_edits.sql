-- The creator's edited version of a builder proposal (ticket #381,
-- part of spec #250): beside the proposal a builder reply saved,
-- its creator may save an edited version while the proposal is
-- still pending, and a reload then shows -- and Apply sends -- the
-- edited version. Editing covers playset proposals in the builder
-- UI (decision #483); this column is on the builder message row
-- either way, and the save call is what the playset cards use.
--
-- `edited_proposal` is NULL until the creator saves an edit, and
-- only an assistant reply carrying a proposal may carry one. Who
-- may write it is unchanged: the messages table's owner policies
-- already admit only the conversation's creator-owner, so another
-- user's update matches no row. When it may be written is the
-- trigger's business, mirroring the proposal state lifecycle
-- (decision #330): an edit lands only while the proposal is
-- pending -- never on an applied or dismissed one, and never on an
-- invalid one. Moving the state out of pending leaves a saved edit
-- in place, so an applied card still shows the version that was
-- applied.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once in filename order against a database that already has the
-- builder messages table; its guards keep it safe to re-run by
-- hand. Applied migrations are never edited.

BEGIN;

ALTER TABLE public.builder_messages
  ADD COLUMN IF NOT EXISTS edited_proposal jsonb NULL;

ALTER TABLE public.builder_messages
  DROP CONSTRAINT IF EXISTS builder_messages_edited_proposal_valid;
ALTER TABLE public.builder_messages
  ADD CONSTRAINT builder_messages_edited_proposal_valid CHECK (
    edited_proposal IS NULL OR proposal IS NOT NULL
  );

-- An edited version may be saved only while its proposal is
-- pending: an insert carrying one must land pending, and an update
-- changing it must find the proposal pending still. An update that
-- leaves the edited version alone (the state move to applied or
-- dismissed included) is untouched.
CREATE OR REPLACE FUNCTION private.builder_proposal_edit_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.edited_proposal IS NOT NULL
       AND NEW.proposal_state IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'An edited builder proposal can only be saved while its proposal is pending (got %)',
        NEW.proposal_state
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.edited_proposal IS DISTINCT FROM OLD.edited_proposal
     AND OLD.proposal_state IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'An edited builder proposal can only be saved while its proposal is pending (got %)',
      OLD.proposal_state
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS builder_messages_proposal_edit_guard ON public.builder_messages;
CREATE TRIGGER builder_messages_proposal_edit_guard
  BEFORE INSERT OR UPDATE OF edited_proposal ON public.builder_messages
  FOR EACH ROW EXECUTE FUNCTION private.builder_proposal_edit_guard();

COMMIT;
