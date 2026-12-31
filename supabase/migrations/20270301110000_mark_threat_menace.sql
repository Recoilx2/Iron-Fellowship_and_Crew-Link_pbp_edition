-- Marking menace on a world threat (#818, spec #708): one mark adds
-- ticks by the threat's rank (troublesome 12, dangerous 8, formidable
-- 4, extreme 2, epic 1 -- the amounts in the shared module
-- supabase/functions/shared/menaceAmounts.ts, which the node migration
-- test pins to the SQL helper below), on the forty-tick track, unless
-- the caller gives a number of ticks. Marks are capped at forty, and
-- filling the track sets the status to goal achieved in the same
-- statement, so co-GMs never see a full track still marked active.
-- Nothing extra is posted anywhere by marking. Undoing a mark (a
-- later spec) is not part of this ticket: negative ticks are refused.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the world threats table
-- (20270301100000_threats.sql); the guards keep it safe to re-run by
-- hand. Applied migrations are never edited.

BEGIN;

-- The rank amounts in one SQL helper, matching the shared module.
-- Private with no grants, like the other helpers: it runs only inside
-- mark_threat_menace's definer context.
DROP FUNCTION IF EXISTS private.menace_ticks_for_rank(text);

CREATE FUNCTION private.menace_ticks_for_rank(p_rank text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_amount integer;
BEGIN
  v_amount := CASE p_rank
    WHEN 'troublesome' THEN 12
    WHEN 'dangerous' THEN 8
    WHEN 'formidable' THEN 4
    WHEN 'extreme' THEN 2
    WHEN 'epic' THEN 1
    ELSE NULL
  END;
  IF v_amount IS NULL THEN
    RAISE EXCEPTION 'unknown threat rank %', p_rank USING ERRCODE = '23514';
  END IF;
  RETURN v_amount;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.menace_ticks_for_rank(text) FROM PUBLIC, anon, authenticated;

-- Marks menace on one world threat and returns its new ticks and
-- status. The caller is checked from auth.uid() and must be a GM of
-- the threat's world; a signed-in player or stranger is refused with
-- 42501 and nothing is written. The threat row is locked so the
-- check, the cap and the goal-achieved status land together in the
-- one update below.
CREATE OR REPLACE FUNCTION public.mark_threat_menace(p_threat_id uuid, p_ticks integer DEFAULT NULL)
RETURNS TABLE (menace_ticks integer, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  v_world_id uuid;
  v_rank text;
  v_add integer;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'only a world GM marks menace on a threat' USING ERRCODE = '42501';
  END IF;

  IF p_threat_id IS NULL THEN
    RAISE EXCEPTION 'a threat to mark is required' USING ERRCODE = '23514';
  END IF;

  IF p_ticks < 0 THEN
    RAISE EXCEPTION 'marked ticks must not be negative' USING ERRCODE = '23514';
  END IF;

  SELECT t.world_id, t.rank
    INTO v_world_id, v_rank
    FROM public.world_threats AS t
   WHERE t.id = p_threat_id
     FOR UPDATE OF t;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'threat not found' USING ERRCODE = '23514';
  END IF;

  IF NOT private.is_world_gm(v_world_id) THEN
    RAISE EXCEPTION 'only a world GM marks menace on a threat' USING ERRCODE = '42501';
  END IF;

  -- Capped here as well as on the stored total, so a very large
  -- given tick count cannot overflow the addition on its way to
  -- the cap. Only an active threat's status moves: filling the
  -- track of a defeated threat never overwrites its defeat.
  v_add := LEAST(40, COALESCE(p_ticks, private.menace_ticks_for_rank(v_rank)));

  UPDATE public.world_threats AS t
     SET menace_ticks = LEAST(40, t.menace_ticks + v_add),
         status = CASE
           WHEN t.status = 'active' AND LEAST(40, t.menace_ticks + v_add) >= 40 THEN 'goal_achieved'
           ELSE t.status
         END
   WHERE t.id = p_threat_id
  RETURNING t.menace_ticks, t.status INTO menace_ticks, status;

  RETURN NEXT;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_threat_menace(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_threat_menace(uuid, integer) TO authenticated;

COMMIT;
