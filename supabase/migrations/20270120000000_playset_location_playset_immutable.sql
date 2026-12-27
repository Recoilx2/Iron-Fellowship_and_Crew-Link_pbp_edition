-- A playset location never moves playsets by a direct update (#684,
-- spec #264): its notes carry their own playset_id (checked when the
-- note itself changes), so a moved location would leave them pointing
-- at the old playset, and NPCs whose last location names it would
-- point across playsets. The NPC (#364) and lore (#365) tables already
-- refuse the same move; this file adds the missing guard for
-- locations, mirroring their pattern exactly.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playset_locations table
-- (#363); the guards below keep it safe to re-run by hand.

BEGIN;

-- A location never moves playsets by a direct update: its notes carry
-- their own playset_id (checked when the note itself changes), so a
-- moved location would leave them pointing at the old playset.
CREATE OR REPLACE FUNCTION private.reject_playset_location_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset location cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_locations_playset_immutable ON public.playset_locations;
CREATE TRIGGER playset_locations_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_locations
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_location_playset_change();

COMMIT;
