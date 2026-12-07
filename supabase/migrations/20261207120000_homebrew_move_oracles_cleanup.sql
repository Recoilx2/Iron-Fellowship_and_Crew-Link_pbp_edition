-- Remove linked oracles from homebrew moves (#255, part of spec #246).
--
-- Homebrew moves used to carry an `oracles` array linking ruleset oracles to
-- the move. The field is gone from the move type, the editor form and the
-- stored-move conversion, and nobody uses the app yet, so stored values are
-- dropped rather than migrated. Base-game (Datasworn) move oracles live in
-- rules data and are untouched: this only rewrites rows in
-- public.homebrew_moves.
--
-- Conventions: see supabase/migrations/README.md. This file runs once against
-- an empty database; the WHERE clause keeps it safe to re-run by hand.

BEGIN;

UPDATE public.homebrew_moves
SET data = data - 'oracles'
WHERE data ? 'oracles';

COMMIT;
