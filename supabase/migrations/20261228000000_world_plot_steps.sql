-- A world's plot steps (ticket #370, spec #250): an ordered list of
-- steps a GM works through in play -- a title, a summary everyone in
-- the GM team sees, GM-only details, and a done flag the GM ticks as
-- the story reaches each step. The copy ticket (#372) fills the table
-- when a campaign starts from a playset; until then rows arrive
-- through the world plot steps API module.
--
-- Access: the whole table is GM-only (decision #394). Only world GMs
-- (the world's owners and the GMs of campaigns linked to it -- see
-- private.is_world_gm) may read or write a row; players in a linked
-- campaign read no rows at all, and a tick by one GM shows to the
-- others because it is the same row. Signed out, nothing is readable
-- or writable: no grant or policy names the anon role.
--
-- Live updates ride the GM-only broadcast path, not
-- postgres_changes: policies do not filter DELETEs there, so a
-- player subscribing to this table would learn deleted row ids.
-- The REPLICA IDENTITY FULL and publication membership at the foot
-- of this file are removed again by
-- 20261229000000_world_plot_steps_broadcast.sql, which adds the
-- broadcast trigger instead.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the worlds table; the guards
-- below keep it safe to re-run by hand.

BEGIN;

CREATE TABLE IF NOT EXISTS public.world_plot_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES public.worlds (id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  details text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS world_plot_steps_by_world
  ON public.world_plot_steps (world_id, sort_order);

ALTER TABLE public.world_plot_steps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_plot_steps_select_gm" ON public.world_plot_steps;
CREATE POLICY "world_plot_steps_select_gm" ON public.world_plot_steps
  FOR SELECT TO authenticated USING (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_plot_steps_insert_gm" ON public.world_plot_steps;
CREATE POLICY "world_plot_steps_insert_gm" ON public.world_plot_steps
  FOR INSERT TO authenticated WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_plot_steps_update_gm" ON public.world_plot_steps;
CREATE POLICY "world_plot_steps_update_gm" ON public.world_plot_steps
  FOR UPDATE TO authenticated
  USING (
    private.is_world_gm(world_id)
  )
  WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_plot_steps_delete_gm" ON public.world_plot_steps;
CREATE POLICY "world_plot_steps_delete_gm" ON public.world_plot_steps
  FOR DELETE TO authenticated USING (
    private.is_world_gm(world_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.world_plot_steps TO authenticated;

DROP TRIGGER IF EXISTS world_plot_steps_updated_at ON public.world_plot_steps;
CREATE TRIGGER world_plot_steps_updated_at
  BEFORE UPDATE ON public.world_plot_steps
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

ALTER TABLE public.world_plot_steps REPLICA IDENTITY FULL;

DO $$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  FOREACH t IN ARRAY ARRAY[
    'world_plot_steps'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
