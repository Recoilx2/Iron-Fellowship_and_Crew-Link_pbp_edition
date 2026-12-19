-- Journey prompt posts: the move id a prompt asks the party to roll
-- (ticket #346, spec #249).
--
-- When the journey counter (#341) reaches the ruleset setting's N, the
-- mover's client posts one journey prompt to the campaign's starting
-- in-character channel naming the setting's move. This migration adds
-- the structured field that post carries: `journey_prompt_move_id`,
-- the move id from the setting, so the roll-button ticket (#342)
-- renders from the field rather than parsing the post text. Ordinary
-- posts carry null; a journey prompt post never carries a roll (the
-- client posts text only, and the prompt never rolls).
--
-- The move id is pinned at insert by the trigger below, like a posted
-- roll: the mover may still edit the text or soft-delete their own
-- prompt through the existing post rules, but the prompt cannot
-- quietly become a prompt for a different move — nor can an ordinary
-- post become a journey prompt after the fact. A separate trigger
-- pins only this column, leaving the roll lock (and its momentum
-- burns) untouched.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the chat posts table. Never
-- edit an applied migration; add a new file instead.

BEGIN;

ALTER TABLE public.chat_posts
  ADD COLUMN IF NOT EXISTS journey_prompt_move_id text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chat_posts_journey_prompt_move_id_nonblank'
  ) THEN
    ALTER TABLE public.chat_posts
      ADD CONSTRAINT chat_posts_journey_prompt_move_id_nonblank
      CHECK (
        journey_prompt_move_id IS NULL
        OR char_length(trim(journey_prompt_move_id)) > 0
      );
  END IF;
END $$;

-- The journey prompt's move id never changes after posting: an edit
-- may touch the words around it, and a soft delete clears the text
-- and stamps deleted_at, but the structured field stays as posted.
CREATE OR REPLACE FUNCTION public.keep_chat_journey_prompt_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.journey_prompt_move_id IS DISTINCT FROM NEW.journey_prompt_move_id THEN
    RAISE EXCEPTION 'Chat journey prompts are immutable: only the post text may change.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chat_posts_journey_prompt_immutable ON public.chat_posts;
CREATE TRIGGER chat_posts_journey_prompt_immutable
  BEFORE UPDATE ON public.chat_posts
  FOR EACH ROW EXECUTE FUNCTION public.keep_chat_journey_prompt_immutable();

COMMIT;
