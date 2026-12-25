-- Playset content filter (ticket #375, spec #250): the filter its
-- creator picks for the playset -- at most one built-in preset id
-- and/or rule lines (decision #396) -- stored as one jsonb object on
-- the playset row: { "presetId": string, "lines": string[] }, empty by
-- default so a playset without a filter changes nothing. Starting a
-- campaign from the playset copies it onto the campaign (#488).
--
-- No policy changes: the column inherits the playset row's rules.
-- Every signed-in user reads it (playsets_select_signed_in), and only
-- the creator writes it (playsets_update_creator): the filter holds
-- no secrets, so signed-in readers may see it (decision #358).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets table. Never edit
-- an applied migration; add a new file instead.

BEGIN;

ALTER TABLE public.playsets
  ADD COLUMN IF NOT EXISTS content_filter jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMIT;
