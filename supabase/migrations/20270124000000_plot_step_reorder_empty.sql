-- Plot step reorders accept an empty list on an empty table (#988):
-- the functions from 20270121000000_plot_step_reorder_functions.sql
-- counted the lists with array_length, which is NULL for an empty
-- array, so an empty reorder raised 'a reorder must name every
-- plot step exactly once' even when no step stood to reorder. The
-- browser code before those functions simply did nothing with an
-- empty list. This file redefines both functions counting with
-- cardinality instead, which is 0 for '{}': an empty list on a
-- world or playset holding no steps now passes and moves nothing,
-- while every other rule is unchanged (the list must still name
-- every step exactly once, and any failure moves nothing).
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has
-- 20270121000000_plot_step_reorder_functions.sql applied; it only
-- redefines the two functions, so it is safe to re-run by hand.

BEGIN;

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
     OR cardinality(p_ordered_ids) IS DISTINCT FROM cardinality(held_ids)
     OR (SELECT count(DISTINCT id) FROM unnest(p_ordered_ids) AS id)
        IS DISTINCT FROM cardinality(p_ordered_ids)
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
     OR cardinality(p_ordered_ids) IS DISTINCT FROM cardinality(held_ids)
     OR (SELECT count(DISTINCT id) FROM unnest(p_ordered_ids) AS id)
        IS DISTINCT FROM cardinality(p_ordered_ids)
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
