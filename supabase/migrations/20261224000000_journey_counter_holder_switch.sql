-- The journey counter respects the token movement switch (ticket #600).

-- The original journey counter (#341) let the party token holder
-- advance the counter through public.advance_journey_counter whenever
-- they held the token and were still a member. That left a hole in
-- the GM's switch (#387) that stops players moving tokens: the switch
-- gates the token policies, but this SECURITY DEFINER function is
-- granted to authenticated, so with the switch off the holder could
-- still call it directly, advance the counter and trigger a journey
-- prompt despite being unable to move the token itself.
--
-- This migration restates the function with the holder branch gated
-- on private.players_can_move_tokens(p_campaign_id), the same check
-- the holder policy uses. The GM branch stays ungated: GMs advance
-- the counter either way, as they move tokens either way. The
-- refusal keeps the original 42501 error, and every other behaviour
-- of the function (the counter arithmetic, the 'prompt now' signal
-- and the trigger that keeps only this function writing the counter)
-- is unchanged from 20261222000000_journey_counter.sql.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the journey counter and the
-- token movement switch. Never edit an applied migration; add a new
-- file instead.

BEGIN;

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
    OR (
      private.players_can_move_tokens(p_campaign_id)
      AND EXISTS (
        SELECT 1 FROM public.tokens t
        WHERE t.campaign_id = p_campaign_id
          AND t.kind = 'party'
          AND t.holder_id = caller
          AND private.is_campaign_member_as(p_campaign_id, caller)
      )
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
