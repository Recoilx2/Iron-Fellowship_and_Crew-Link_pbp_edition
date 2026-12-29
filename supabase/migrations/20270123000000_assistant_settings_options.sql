-- The GM assistant's per-campaign options (#411, part of spec #251): the
-- options screen's two settings live on the GM's existing assistant
-- settings row, beside the model choice and saved context choice.
--
-- `approval_mode` is how proposals are approved: 'explicit' (the default,
-- and what every existing row keeps) means the GM applies or dismisses
-- each one; 'auto-apply' lets world proposals save straight away (read by
-- #412). `vision_model` is the model image input goes to (#414), NULL
-- until the GM picks one; the options screen offers only models the
-- server's model config marks as image-capable (#382).
--
-- Who may read or write these columns is unchanged: the settings table's
-- row policies from 20261121000004_assistant_conversations.sql already
-- admit only the owning GM, and only while still a GM of the campaign, so
-- another GM's options stay separate and a player reads and writes none.
--
-- Conventions: see supabase/migrations/README.md. This file runs once in
-- filename order against a database that already has the assistant
-- settings table; its guards keep it safe to re-run by hand. Applied
-- migrations are never edited.

BEGIN;

ALTER TABLE public.assistant_settings
  ADD COLUMN IF NOT EXISTS approval_mode text NOT NULL DEFAULT 'explicit';

ALTER TABLE public.assistant_settings
  ADD COLUMN IF NOT EXISTS vision_model text NULL;

ALTER TABLE public.assistant_settings
  DROP CONSTRAINT IF EXISTS assistant_settings_approval_mode_valid;
ALTER TABLE public.assistant_settings
  ADD CONSTRAINT assistant_settings_approval_mode_valid CHECK (
    approval_mode IN ('explicit', 'auto-apply')
  );

COMMIT;
