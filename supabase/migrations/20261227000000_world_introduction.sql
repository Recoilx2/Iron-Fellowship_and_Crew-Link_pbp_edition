-- World introduction (ticket #368, spec #250): Markdown text on the
-- world row that everyone in a linked campaign can read. The GM edits
-- it on the world page; players read it on the campaign's world tab.
-- It is also where a playset's introduction lands when a campaign
-- starts from a playset (a later ticket fills it).
--
-- No policy changes: the column inherits the world row's rules.
-- Viewers (owners and members of linked campaigns) read it through
-- worlds_select_viewers, world GMs write it through worlds_update_gm,
-- and nobody outside the world's campaigns reads the row at all.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the worlds table. Never edit
-- an applied migration; add a new file instead.

BEGIN;

ALTER TABLE public.worlds
  ADD COLUMN IF NOT EXISTS introduction text NULL;

COMMIT;
