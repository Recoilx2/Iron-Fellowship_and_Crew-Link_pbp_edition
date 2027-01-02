-- Advancing a character along a ruleset's paths (spec #1389, task 5).
--
-- A character that holds enough fully upgraded assets can advance into
-- another asset at an experience cost (the ruleset's `advancement`
-- setting, task 4). One advance, in one transaction:
--
-- - spends the experience (`characters.experience.spent`);
-- - adds the new asset with the abilities the browser says are marked by
--   default, as adding an asset does;
-- - marks each asset it advanced from as completed: the new
--   `character_assets.completed` flag. The row stays, with its abilities.
--   The flag is an ordinary column of a table whose policies already
--   cover it: the owner updates it, the owner and the campaign's members
--   read it. Old rows read false, so old characters load unchanged;
-- - posts a short note to the campaign's starting in-character channel
--   when the character plays in a campaign.
--
-- A campaign's GMs can undo an advance, and they cannot write another
-- person's character rows, so both the advance and the undo are database
-- functions that run as the database owner and check the caller first.
-- Each advance is remembered in `character_advances` (readable as the
-- character is; written only by these functions) so the undo knows which
-- rows to put back. The owner of a character outside any campaign has no
-- GM, so that owner undoes their own latest advance.
--
-- What the functions check is what the database can know: who is
-- calling, that the experience is there, that the new asset is not held,
-- and that the assets advanced from are held and not already completed.
-- Whether those assets are fully upgraded, and whether the ruleset has
-- the path at all, is the ruleset's business and is checked in the
-- browser; a character's owner can already edit their own sheet freely,
-- so the database adds nothing by re-deriving it.
--
-- Conventions: see supabase/migrations/README.md. Applied migrations are
-- never edited; add a new file instead.

BEGIN;

ALTER TABLE public.character_assets
  ADD COLUMN IF NOT EXISTS completed boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.character_advances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id uuid NOT NULL REFERENCES public.characters (id) ON DELETE CASCADE,
  -- The Datasworn id and name of the asset advanced into.
  asset_id text NOT NULL,
  asset_name text NOT NULL,
  -- The character_assets row it added, and the rows it marked completed.
  new_row_id uuid NULL,
  from_row_ids uuid[] NOT NULL DEFAULT '{}',
  xp integer NOT NULL CHECK (xp >= 0),
  advanced_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz NULL,
  undone_by uuid NULL
);

CREATE INDEX IF NOT EXISTS character_advances_by_character
  ON public.character_advances (character_id, created_at);

ALTER TABLE public.character_advances ENABLE ROW LEVEL SECURITY;

-- Whoever can read the character reads its advances. No insert, update or
-- delete policy and no such grant: the functions below are the only writers.
DROP POLICY IF EXISTS "character_advances_select_visible" ON public.character_advances;
CREATE POLICY "character_advances_select_visible" ON public.character_advances
  FOR SELECT TO authenticated USING (
    private.is_character_visible(character_id)
  );

GRANT SELECT ON public.character_advances TO authenticated;

-- Advances a character: the owner only. Returns the advance's id.
-- p_from_row_ids are the character_assets rows (not Datasworn ids) of the
-- assets advanced from.
CREATE OR REPLACE FUNCTION public.advance_character(
  p_character_id uuid,
  p_asset_id text,
  p_asset_name text,
  p_from_row_ids uuid[],
  p_xp integer,
  p_enabled_abilities jsonb,
  p_sort_order integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  v_owner uuid;
  v_campaign uuid;
  v_name text;
  v_experience jsonb;
  v_earned integer;
  v_spent integer;
  v_distinct integer;
  v_found integer;
  v_new uuid;
  v_advance uuid;
  v_channel uuid;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'only the owner of a character advances it' USING ERRCODE = '42501';
  END IF;

  IF p_character_id IS NULL
     OR p_asset_id IS NULL OR btrim(p_asset_id) = ''
     OR p_asset_name IS NULL OR btrim(p_asset_name) = '' OR char_length(p_asset_name) > 200
     OR p_from_row_ids IS NULL OR cardinality(p_from_row_ids) < 1
     OR p_xp IS NULL OR p_xp < 0 OR p_xp > 100 THEN
    RAISE EXCEPTION 'an advance needs a character, an asset, the assets it advances from and a cost from 0 to 100'
      USING ERRCODE = '23514';
  END IF;

  -- The character row is locked so two advances never spend the same
  -- experience.
  SELECT c.owner_id, c.campaign_id, c.name, c.experience
    INTO v_owner, v_campaign, v_name, v_experience
    FROM public.characters AS c
   WHERE c.id = p_character_id
     FOR UPDATE OF c;
  IF NOT FOUND OR v_owner IS DISTINCT FROM caller THEN
    RAISE EXCEPTION 'only the owner of a character advances it' USING ERRCODE = '42501';
  END IF;

  v_experience := COALESCE(v_experience, '{}'::jsonb);
  v_earned := COALESCE(floor((v_experience ->> 'earned')::numeric), 0)::integer;
  v_spent := COALESCE(floor((v_experience ->> 'spent')::numeric), 0)::integer;
  IF v_earned - v_spent < p_xp THEN
    RAISE EXCEPTION 'not enough unspent experience for this advance' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.character_assets AS a
     WHERE a.character_id = p_character_id AND a.datasworn_id = p_asset_id
  ) THEN
    RAISE EXCEPTION 'the character already holds this asset' USING ERRCODE = '23514';
  END IF;

  SELECT count(DISTINCT r) INTO v_distinct FROM unnest(p_from_row_ids) AS r;
  SELECT count(*) INTO v_found
    FROM public.character_assets AS a
   WHERE a.character_id = p_character_id
     AND a.id = ANY (p_from_row_ids)
     AND NOT a.completed;
  IF v_found <> v_distinct OR v_distinct <> cardinality(p_from_row_ids) THEN
    RAISE EXCEPTION 'every asset advanced from must be held and not already completed'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.character_assets (character_id, datasworn_id, enabled_abilities, sort_order)
  VALUES (
    p_character_id,
    p_asset_id,
    COALESCE(p_enabled_abilities, '{}'::jsonb),
    COALESCE(p_sort_order, 0)
  )
  RETURNING id INTO v_new;

  UPDATE public.character_assets AS a
     SET completed = true
   WHERE a.character_id = p_character_id
     AND a.id = ANY (p_from_row_ids);

  UPDATE public.characters AS c
     SET experience = jsonb_set(v_experience, '{spent}', to_jsonb(v_spent + p_xp), true)
   WHERE c.id = p_character_id;

  INSERT INTO public.character_advances
    (character_id, asset_id, asset_name, new_row_id, from_row_ids, xp, advanced_by)
  VALUES
    (p_character_id, p_asset_id, btrim(p_asset_name), v_new, p_from_row_ids, p_xp, caller)
  RETURNING id INTO v_advance;

  IF v_campaign IS NOT NULL THEN
    SELECT ch.id INTO v_channel
      FROM public.chat_channels AS ch
     WHERE ch.campaign_id = v_campaign
       AND ch.kind = 'IC'
       AND ch.is_starting
     LIMIT 1;
    IF v_channel IS NOT NULL THEN
      INSERT INTO public.chat_posts (channel_id, author_id, text)
      VALUES (
        v_channel,
        caller,
        v_name || ' advanced to ' || btrim(p_asset_name) || ' (' || p_xp || ' XP)'
      );
    END IF;
  END IF;

  RETURN v_advance;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.advance_character(uuid, text, text, uuid[], integer, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_character(uuid, text, text, uuid[], integer, jsonb, integer) TO authenticated;

-- Undoes an advance: the experience comes back, the asset it added goes,
-- the assets it marked completed are open again, and a note says so.
-- Allowed for a GM of the character's campaign. A character outside any
-- campaign has no GM: its owner undoes its own latest advance. Nobody
-- else, whatever the interface shows. An advance whose new asset has since
-- been advanced from cannot be undone before the later one is.
CREATE OR REPLACE FUNCTION public.undo_character_advance(p_advance_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller uuid := (select auth.uid());
  v_character uuid;
  v_asset_name text;
  v_new_row uuid;
  v_from uuid[];
  v_xp integer;
  v_created timestamptz;
  v_undone timestamptz;
  v_owner uuid;
  v_campaign uuid;
  v_name text;
  v_experience jsonb;
  v_spent integer;
  v_channel uuid;
BEGIN
  IF caller IS NULL OR p_advance_id IS NULL THEN
    RAISE EXCEPTION 'only a GM of the campaign undoes an advance' USING ERRCODE = '42501';
  END IF;

  SELECT d.character_id INTO v_character
    FROM public.character_advances AS d
   WHERE d.id = p_advance_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only a GM of the campaign undoes an advance' USING ERRCODE = '42501';
  END IF;

  -- The character row is locked first, as advance_character does, so an
  -- undo and an advance never interleave.
  SELECT c.owner_id, c.campaign_id, c.name, c.experience
    INTO v_owner, v_campaign, v_name, v_experience
    FROM public.characters AS c
   WHERE c.id = v_character
     FOR UPDATE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only a GM of the campaign undoes an advance' USING ERRCODE = '42501';
  END IF;

  IF v_campaign IS NOT NULL THEN
    IF NOT private.is_campaign_gm(v_campaign) THEN
      RAISE EXCEPTION 'only a GM of the campaign undoes an advance' USING ERRCODE = '42501';
    END IF;
  ELSIF v_owner IS DISTINCT FROM caller THEN
    RAISE EXCEPTION 'only the owner undoes the advance of a character outside a campaign'
      USING ERRCODE = '42501';
  END IF;

  SELECT d.asset_name, d.new_row_id, d.from_row_ids, d.xp, d.created_at, d.undone_at
    INTO v_asset_name, v_new_row, v_from, v_xp, v_created, v_undone
    FROM public.character_advances AS d
   WHERE d.id = p_advance_id
     FOR UPDATE OF d;
  IF v_undone IS NOT NULL THEN
    RAISE EXCEPTION 'this advance was already undone' USING ERRCODE = '23514';
  END IF;

  IF v_campaign IS NULL AND EXISTS (
    SELECT 1 FROM public.character_advances AS later
     WHERE later.character_id = v_character
       AND later.undone_at IS NULL
       AND later.id <> p_advance_id
       AND later.created_at >= v_created
  ) THEN
    RAISE EXCEPTION 'only the latest advance can be undone' USING ERRCODE = '23514';
  END IF;

  IF v_new_row IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.character_assets AS a
     WHERE a.id = v_new_row AND a.completed
  ) THEN
    RAISE EXCEPTION 'a later advance builds on this one: undo that first' USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.character_assets AS a
   WHERE a.id = v_new_row AND a.character_id = v_character;

  UPDATE public.character_assets AS a
     SET completed = false
   WHERE a.character_id = v_character
     AND a.id = ANY (v_from);

  v_experience := COALESCE(v_experience, '{}'::jsonb);
  v_spent := COALESCE(floor((v_experience ->> 'spent')::numeric), 0)::integer;
  UPDATE public.characters AS c
     SET experience = jsonb_set(v_experience, '{spent}', to_jsonb(GREATEST(v_spent - v_xp, 0)), true)
   WHERE c.id = v_character;

  UPDATE public.character_advances AS d
     SET undone_at = now(), undone_by = caller
   WHERE d.id = p_advance_id;

  IF v_campaign IS NOT NULL THEN
    SELECT ch.id INTO v_channel
      FROM public.chat_channels AS ch
     WHERE ch.campaign_id = v_campaign
       AND ch.kind = 'IC'
       AND ch.is_starting
     LIMIT 1;
    IF v_channel IS NOT NULL THEN
      INSERT INTO public.chat_posts (channel_id, author_id, text)
      VALUES (
        v_channel,
        caller,
        'The GM undid ' || v_name || '''s advance to ' || v_asset_name
          || ': ' || v_xp || ' XP returned'
      );
    END IF;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.undo_character_advance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_character_advance(uuid) TO authenticated;

COMMIT;
