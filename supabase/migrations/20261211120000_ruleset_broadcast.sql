-- Live ruleset updates (#290, decision #276): a change to a ruleset reaches
-- open campaigns and characters using it without a reload. Updating a row
-- (importing over a ruleset today, the builder spec's applied changes
-- later) publishes a refresh signal carrying only the ruleset id on that
-- ruleset's private broadcast topic, `ruleset:<id>`; clients that joined
-- the topic reload the ruleset through the catalogue and rebuild their
-- rules. Row contents never go on the wire, so this is not
-- realtime.broadcast_changes: it reuses the shared broadcasts' refresh
-- helper (private.broadcast_realtime_refresh, 20261128000002), whose
-- payload is the kind marker plus the id scope below.
--
-- The matching receive policy lives in
-- realtime-auth/20261211120100_realtime_ruleset_broadcast.sql: signed-in
-- users may receive, and no client send policy exists, so no client can
-- forge a reload signal for other campaigns. The trigger function is
-- SECURITY DEFINER with an empty search_path because it publishes as the
-- database owner, like the shared-broadcast helpers in
-- 20261128000002_realtime_shared_broadcasts.sql.
--
-- Conventions: see supabase/migrations/README.md. This file runs once in
-- filename order after the rulesets table exists; its DROP / CREATE OR
-- REPLACE guards keep it safe to re-run by hand. Applied migrations are
-- never edited.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.broadcast_ruleset_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.broadcast_realtime_refresh(
    'ruleset:' || NEW.id,
    jsonb_build_object('id', NEW.id)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS realtime_broadcast_ruleset_update ON public.rulesets;
CREATE TRIGGER realtime_broadcast_ruleset_update
  AFTER UPDATE ON public.rulesets
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_ruleset_update();

COMMIT;
