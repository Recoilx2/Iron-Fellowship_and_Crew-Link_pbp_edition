-- Campaign content filter (ticket #374, spec #250): the filter hiding
-- matching ruleset assets from a campaign's pickers, stored as one
-- jsonb object on the campaign row -- { "presetId": string,
-- "lines": string[] }, empty by default so a campaign without a
-- filter changes nothing. A preset id the campaign's ruleset does not
-- offer is ignored (decision #396); characters' existing assets are
-- never filtered, so this column only ever narrows picker lists.
--
-- No policy changes: the column inherits the campaign row's rules.
-- Members read and write it through campaigns_select_members and
-- campaigns_update_members, and nobody outside the campaign reads the
-- row at all.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the campaigns table. Never edit
-- an applied migration; add a new file instead.

BEGIN;

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS content_filter jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMIT;
