-- Each assistant reply records whether the model that wrote it takes
-- tools (#977, part of spec #251): the server writes the mark it used
-- for that turn beside the reply (chosen from GM_ASSISTANT_TOOL_MODELS,
-- #410), so the thread's no-tools notice stays on the replies a
-- no-tools model wrote after the GM switches the campaign's chat model,
-- instead of following whichever model is chosen now.
--
-- NULL on the GM's own messages (no model writes them) and on replies
-- saved before this column existed (what wrote them is no longer
-- recorded anywhere); those keep the thread's previous behaviour.
--
-- Who may read or write this column is unchanged: the messages table's
-- row policies from 20261121000004_assistant_conversations.sql already
-- admit only the owning GM, and only while still a GM of the campaign.
--
-- Conventions: see supabase/migrations/README.md. This file runs once in
-- filename order against a database that already has the assistant
-- messages table; its guards keep it safe to re-run by hand. Applied
-- migrations are never edited.

BEGIN;

ALTER TABLE public.assistant_messages
  ADD COLUMN IF NOT EXISTS model_takes_tools boolean NULL;

COMMIT;
