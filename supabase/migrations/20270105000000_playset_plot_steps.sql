-- A playset's plot steps (ticket #367, spec #250): an ordered list
-- of steps per playset -- a title, a summary, GM-only details and a
-- done flag -- so copying a playset into a world (a later ticket) is
-- a straight copy into the world's own plot steps (#370). Until that
-- copy ticket lands, rows arrive through the playset plot steps API
-- module. The done flag is stored here; ticking steps in play is the
-- world's business (#370), never the playset's.
--
-- Access (decision #358): everything here is creator-only. Signed-in
-- users read the playset row itself, but no other user reads its
-- plot steps, and only the creator inserts, updates or deletes them.
-- Signed out, nothing is readable or writable: no grant or policy
-- names anon.
--
-- Deleting a plot step removes just its row: it has no notes, GM
-- details or stored images.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets table; the guards
-- below keep it safe to re-run by hand.

BEGIN;

-- Plot steps: title, summary, GM-only details, story order and a
-- done flag.
CREATE TABLE IF NOT EXISTS public.playset_plot_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  details text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS playset_plot_steps_by_playset
  ON public.playset_plot_steps (playset_id, sort_order);

ALTER TABLE public.playset_plot_steps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_plot_steps_select_creator" ON public.playset_plot_steps;
CREATE POLICY "playset_plot_steps_select_creator" ON public.playset_plot_steps
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_plot_steps_insert_creator" ON public.playset_plot_steps;
CREATE POLICY "playset_plot_steps_insert_creator" ON public.playset_plot_steps
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_plot_steps_update_creator" ON public.playset_plot_steps;
CREATE POLICY "playset_plot_steps_update_creator" ON public.playset_plot_steps
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_plot_steps_delete_creator" ON public.playset_plot_steps;
CREATE POLICY "playset_plot_steps_delete_creator" ON public.playset_plot_steps
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_plot_steps TO authenticated;

DROP TRIGGER IF EXISTS playset_plot_steps_updated_at ON public.playset_plot_steps;
CREATE TRIGGER playset_plot_steps_updated_at
  BEFORE UPDATE ON public.playset_plot_steps
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A plot step never moves playsets by a direct update.
CREATE OR REPLACE FUNCTION private.reject_playset_plot_step_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset plot step cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_plot_steps_playset_immutable ON public.playset_plot_steps;
CREATE TRIGGER playset_plot_steps_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_plot_steps
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_plot_step_playset_change();

COMMIT;
