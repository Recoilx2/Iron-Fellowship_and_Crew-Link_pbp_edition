-- The journey counter (ticket #341, spec #249).
--
-- A ruleset setting (`journey prompt`, in the settings registry: every
-- N hexes, a move id; off by default) asks for a prompt every N hexes
-- the party token travels. This ticket is the counter only — posting
-- the prompt is #346. The counter lives on the campaign row, so two
-- campaigns on the same world count separately.
--
-- Only the client that made a party-token move advances the counter,
-- through public.advance_journey_counter below: it checks the caller
-- holds the campaign's party token (and is still a member of the
-- campaign, as in the #344 holder policy) or is a campaign GM, adds the
-- move's hex steps in one UPDATE statement, and when the total reaches
-- the setting's N it resets the counter to 0 and returns 'prompt now'
-- for the mover's client to post from. Nobody else writes the counter:
-- a trigger refuses any signed-in update that changes it outside that
-- function (service-key work with no signed-in person is not blocked,
-- as in the token guards) — the campaigns update policy alone would
-- let any member rewrite the column.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the campaigns table, the #335
-- tokens table and the campaign helpers. Never edit an applied
-- migration; add a new file instead.

BEGIN;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS journey_counter integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'campaigns_journey_counter_nonnegative'
  ) THEN
    ALTER TABLE public.campaigns
      ADD CONSTRAINT campaigns_journey_counter_nonnegative
      CHECK (journey_counter >= 0);
  END IF;
END $$;

-- Only the advance function writes the counter. It marks its own
-- update with a transaction-local setting the guard below accepts;
-- every other signed-in change to the column is refused.
CREATE OR REPLACE FUNCTION public.keep_journey_counter_function_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.journey_counter IS DISTINCT FROM OLD.journey_counter THEN
    IF (select auth.uid()) IS NULL THEN
      RETURN NEW;
    END IF;
    IF coalesce(current_setting('app.advance_journey_counter', true), '') <> 'journey' THEN
      RAISE EXCEPTION 'only the journey counter function writes the journey counter' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS campaigns_keep_journey_counter_function_only ON public.campaigns;
CREATE TRIGGER campaigns_keep_journey_counter_function_only
  BEFORE UPDATE ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.keep_journey_counter_function_only();

-- Adds one move's steps to a campaign's journey counter in a single
-- statement: at or past `p_hexes` the counter resets to 0 and the
-- caller sees 'prompt now', otherwise it sees null. RETURNING reads
-- the counter the statement just wrote, so a positive-steps advance
-- that lands on 0 is exactly the one that crossed N.
CREATE OR REPLACE FUNCTION public.advance_journey_counter(
  p_campaign_id uuid,
  p_steps integer,
  p_hexes integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  new_counter integer;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'only the party token holder or a campaign GM advances the journey counter' USING ERRCODE = '42501';
  END IF;
  IF p_steps IS NULL OR p_steps < 0 OR p_hexes IS NULL OR p_hexes <= 0 THEN
    RAISE EXCEPTION 'journey steps must not be negative and the prompt hex count must be positive' USING ERRCODE = '22023';
  END IF;
  IF NOT (
    private.is_campaign_gm(p_campaign_id)
    OR EXISTS (
      SELECT 1 FROM public.tokens t
      WHERE t.campaign_id = p_campaign_id
        AND t.kind = 'party'
        AND t.holder_id = caller
        AND private.is_campaign_member_as(p_campaign_id, caller)
    )
  ) THEN
    RAISE EXCEPTION 'only the party token holder or a campaign GM advances the journey counter' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.advance_journey_counter', 'journey', true);

  UPDATE public.campaigns
  SET journey_counter = CASE
    WHEN p_steps > 0 AND journey_counter + p_steps >= p_hexes THEN 0
    ELSE journey_counter + p_steps
  END
  WHERE id = p_campaign_id
  RETURNING journey_counter INTO new_counter;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'campaign not found';
  END IF;

  IF p_steps > 0 AND new_counter = 0 THEN
    RETURN 'prompt now';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.advance_journey_counter(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_journey_counter(uuid, integer, integer) TO authenticated;

COMMIT;
