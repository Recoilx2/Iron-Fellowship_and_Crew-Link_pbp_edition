-- World NPC voice (ticket #360, spec #250): a free-text note on how an
-- NPC talks, kept on the NPC row beside its other public columns
-- (pronouns, species, callsign) so the GM stays consistent in play.
--
-- No policy changes: the column inherits the table's rules. Players
-- read it only on NPCs shared with players
-- (world_npcs_select_shared_or_gm), and only world GMs write it
-- (world_npcs_insert_gm / world_npcs_update_gm).
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the world_npcs table. Never edit
-- an applied migration; add a new file instead.

BEGIN;

ALTER TABLE public.world_npcs
  ADD COLUMN IF NOT EXISTS voice text NULL;

COMMIT;
