-- Plot step reorders save all or nothing (#684, spec #264): the world
-- (#370) and playset (#367) plot step reorders used to send one update
-- per step from the browser, so a failure partway left steps with
-- clashing positions until the next reorder. This file adds one
-- database function per table that applies every new position in a
-- single statement inside one transaction: a list that omits a step,
-- names a stranger's step or repeats one fails before anything moves,
-- and any error rolls the whole reorder back.
--
-- Both functions run as the signed-in caller (security invoker, the
-- default), so row-level security still decides who may reorder: world
-- GMs for world_plot_steps, the playset's creator for
-- playset_plot_steps. The caller reads every step id the world or
-- playset holds before the single write, exactly as the browser module
-- did, so a list that does not name every step fails here too.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the world_plot_steps (#370) and
-- playset_plot_steps (#367) tables; the guards below keep it safe to
-- re-run by hand.

BEGIN;

-- Reorder a world's plot steps in one statement (#684): every id the
-- world holds must appear exactly once in p_ordered_ids, and each
-- step's new sort_order is its place in that list (the first id gets
-- 0, the next 1, and so on). The whole reorder applies or none of it
-- does: the validation reads and the single UPDATE run in this one
-- function call, so a failure rolls back every position.
CREATE OR REPLACE FUNCTION public.reorder_world_plot_steps(
  p_world_id uuid,
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  held_ids uuid[];
BEGIN
  SELECT COALESCE(array_agg(s.id), '{}'::uuid[])
    INTO held_ids
    FROM public.world_plot_steps s
   WHERE s.world_id = p_world_id;

  IF p_ordered_ids IS NULL
     OR array_length(p_ordered_ids, 1) IS DISTINCT FROM array_length(held_ids, 1)
     OR (SELECT count(DISTINCT id) FROM unnest(p_ordered_ids) AS id)
        IS DISTINCT FROM array_length(p_ordered_ids, 1)
     OR EXISTS (
       SELECT 1 FROM unnest(p_ordered_ids) AS id
       WHERE NOT (id = ANY(held_ids))
     )
  THEN
    RAISE EXCEPTION 'a reorder must name every plot step exactly once'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.world_plot_steps s
     SET sort_order = ord.n - 1
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(id, n)
   WHERE s.id = ord.id
     AND s.world_id = p_world_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reorder_world_plot_steps(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_world_plot_steps(uuid, uuid[]) TO authenticated;

-- Reorder a playset's plot steps in one statement (#684), mirroring
-- the world function: every id the playset holds must appear exactly
-- once, and the whole reorder applies or none of it does.
CREATE OR REPLACE FUNCTION public.reorder_playset_plot_steps(
  p_playset_id text,
  p_ordered_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  held_ids uuid[];
BEGIN
  SELECT COALESCE(array_agg(s.id), '{}'::uuid[])
    INTO held_ids
    FROM public.playset_plot_steps s
   WHERE s.playset_id = p_playset_id;

  IF p_ordered_ids IS NULL
     OR array_length(p_ordered_ids, 1) IS DISTINCT FROM array_length(held_ids, 1)
     OR (SELECT count(DISTINCT id) FROM unnest(p_ordered_ids) AS id)
        IS DISTINCT FROM array_length(p_ordered_ids, 1)
     OR EXISTS (
       SELECT 1 FROM unnest(p_ordered_ids) AS id
       WHERE NOT (id = ANY(held_ids))
     )
  THEN
    RAISE EXCEPTION 'a reorder must name every plot step exactly once'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.playset_plot_steps s
     SET sort_order = ord.n - 1
    FROM unnest(p_ordered_ids) WITH ORDINALITY AS ord(id, n)
   WHERE s.id = ord.id
     AND s.playset_id = p_playset_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reorder_playset_plot_steps(text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_playset_plot_steps(text, uuid[]) TO authenticated;

COMMIT;
