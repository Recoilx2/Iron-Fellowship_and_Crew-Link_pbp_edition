-- Receive policy for the per-ruleset private broadcast topic (#290,
-- decision #276): `ruleset:<rulesetId>`. A database trigger on ruleset
-- updates sends an id-only message there (see migrations
-- 20261211120000_ruleset_broadcast.sql); open campaigns using that
-- ruleset listen and reload it through the catalogue.
--
-- Any signed-in user may receive: the message carries only the ruleset
-- id, and the rulesets table's own read rule already lets every signed-in
-- user read every ruleset, so joining exposes nothing. There is
-- deliberately no INSERT policy: clients only listen, and granting a
-- client send would let anyone make other campaigns reload.
--
-- ADR 0002: topic matching uses current_setting('realtime.topic', true)
-- so the file parses before the tenant setup creates realtime.topic();
-- a missing setting matches nothing (deny by default). Runs after
-- realtime boots (see supabase/docker-compose.yml, realtime-auth
-- service). Safe to re-run: the policy is dropped before it is created.

BEGIN;

DROP POLICY IF EXISTS "realtime ruleset topics readable by signed-in listeners" ON realtime.messages;
CREATE POLICY "realtime ruleset topics readable by signed-in listeners"
  ON realtime.messages FOR SELECT TO authenticated
  USING (
    realtime.messages.extension IN ('broadcast', 'presence')
    AND current_setting('realtime.topic', true) ~ '^ruleset:[^:]+$'
  );

COMMIT;
