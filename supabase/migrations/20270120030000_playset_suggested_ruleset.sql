-- Playset suggested ruleset (ticket #742, spec #707): the ruleset a
-- new campaign started from this adventure starts on by default. It
-- is a default, never binding -- players can still pick another --
-- so adventures stay system-agnostic. Nullable, so an adventure with
-- no suggestion (every existing one) suggests nothing. It references
-- the rulesets table, cleared when that ruleset is deleted
-- (`ON DELETE SET NULL`), so deleting a suggested ruleset reads as
-- no suggestion instead of being blocked by the adventure.
--
-- No policy changes: the column inherits the playset row's rules.
-- Every signed-in user reads it (playsets_select_signed_in), and only
-- the creator writes it (playsets_update_creator).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the playsets and rulesets
-- tables. Never edit an applied migration; add a new file instead.

BEGIN;

ALTER TABLE public.playsets
  ADD COLUMN IF NOT EXISTS suggested_ruleset_id text
    REFERENCES public.rulesets (id) ON DELETE SET NULL;

COMMIT;
