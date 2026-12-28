-- Location GM details merge in the database (#988, formerly the
-- client read-merge-upsert of #700): saving one GM field used to
-- read the stored row from the browser, merge the saved field over
-- it there, and upsert the whole row back, so two GMs editing
-- different details of one location at the same moment each read
-- the row before the other's save landed and the later upsert
-- silently dropped the earlier edit. This file adds one database
-- function that merges a partial save over the stored row in a
-- single upsert statement: an unmentioned field (null) keeps its
-- stored value, a mentioned one wins (alone, an empty string
-- clears), and fields merge key by key over the stored jsonb, so
-- concurrent saves of different fields keep both.
--
-- The function runs as the signed-in caller (security invoker, the
-- default), so the GM-only row rules on world_location_gm_details
-- still decide who may write; a refused save raises instead of
-- matching no row.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the
-- world_location_gm_details table; the guards below keep it safe
-- to re-run by hand.

BEGIN;

CREATE OR REPLACE FUNCTION public.update_world_location_gm_details(
  p_location_id uuid,
  p_fields jsonb DEFAULT NULL,
  p_descriptor text DEFAULT NULL,
  p_trouble text DEFAULT NULL,
  p_location_features text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_location_gm_details AS details (
    location_id,
    fields,
    descriptor,
    trouble,
    location_features
  )
  VALUES (
    p_location_id,
    p_fields,
    p_descriptor,
    p_trouble,
    p_location_features
  )
  ON CONFLICT (location_id) DO UPDATE SET
    fields = CASE
      WHEN p_fields IS NULL THEN details.fields
      ELSE COALESCE(details.fields, '{}'::jsonb) || p_fields
    END,
    descriptor = COALESCE(p_descriptor, details.descriptor),
    trouble = COALESCE(p_trouble, details.trouble),
    location_features = COALESCE(p_location_features, details.location_features);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_world_location_gm_details(uuid, jsonb, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_world_location_gm_details(uuid, jsonb, text, text, text) TO authenticated;

COMMIT;
