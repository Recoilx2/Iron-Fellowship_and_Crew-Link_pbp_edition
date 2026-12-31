-- Threats with a menace track (#817, spec #708): a danger with its
-- own goal -- a cult, a demon or a rival -- in adventures and in
-- campaigns, with GM-only details and a copy at start. Each threat
-- has a name, a rank (troublesome, dangerous, formidable, extreme
-- or epic; dangerous by default), menace ticks (0 to 40: ten boxes
-- of four, nothing outside that fence is stored), what players see
-- (Markdown), an ordered list of picture ids, the hidden flag
-- (shared_with_players, false by default: a threat is hidden until
-- a GM reveals it) and an order. World threats add a status --
-- active (the default), defeated, or goal achieved. Mirroring the
-- package format's threat fields (docs/adventure-package.md 5.9):
-- description is what players see, menace_ticks is menaceTicks.
--
-- GM details live one row per threat in playset_threat_gm_details
-- and world_threat_gm_details, mirroring NPCs' GM details: the
-- threat's goal, what happens when the track fills (Markdown) and
-- notes (Markdown).
--
-- Access (decision #358 for adventures, ADR 0002 for worlds):
-- adventure threats and their GM details are the creator's alone,
-- reads and writes. World threats are GMs' to read and write every
-- row; a campaign member reads only revealed rows. World threat GM
-- details are GMs only, revealed or not. Signed out, nothing is
-- readable or writable: no grant or policy names the anon role.
-- A threat never moves adventure or world by a direct update.
--
-- Copy at start (#799's step list): private.copy_playset_threats
-- runs at position 70, copying threats and their GM details into
-- the new world under the deterministic copy id (kind 'threat'),
-- keeping menace, rank, the hidden flag and the order, starting
-- every copied threat active, and remapping its picture ids to
-- their copies in order -- a picture id naming no picture of this
-- adventure drops out.
--
-- Live updates (#800's registry): world_threats registers with the
-- players_see_revealed rule (family 'threats') -- revealed rows
-- publish to players, every row to GMs, and a row hidden again
-- leaves the shared topic at once by key. world_threat_gm_details
-- registers as GMs only (family 'world', as the other GM-details
-- tables do), reaching its world through its threat: the generic
-- broadcast function gains a threat_id branch for that, copied
-- whole from 20270301010000_world_broadcast_registry.sql with the
-- one branch added, behaviour otherwise unchanged.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the playsets, worlds
-- and playset_pictures tables, the copy-step list, the broadcast
-- registry and its trigger function; the guards below keep it safe
-- to re-run by hand. Applied migrations are never edited.

BEGIN;

CREATE TABLE IF NOT EXISTS public.playset_threats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  rank text NOT NULL DEFAULT 'dangerous',
  menace_ticks integer NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  picture_ids uuid[] NOT NULL DEFAULT '{}',
  shared_with_players boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playset_threats_rank_known CHECK (rank IN ('troublesome', 'dangerous', 'formidable', 'extreme', 'epic')),
  CONSTRAINT playset_threats_menace_fenced CHECK (menace_ticks >= 0 AND menace_ticks <= 40)
);

CREATE INDEX IF NOT EXISTS playset_threats_by_playset
  ON public.playset_threats (playset_id, sort_order);

ALTER TABLE public.playset_threats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_threats_select_creator" ON public.playset_threats;
CREATE POLICY "playset_threats_select_creator" ON public.playset_threats
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_threats_insert_creator" ON public.playset_threats;
CREATE POLICY "playset_threats_insert_creator" ON public.playset_threats
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_threats_update_creator" ON public.playset_threats;
CREATE POLICY "playset_threats_update_creator" ON public.playset_threats
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_threats_delete_creator" ON public.playset_threats;
CREATE POLICY "playset_threats_delete_creator" ON public.playset_threats
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_threats TO authenticated;

DROP TRIGGER IF EXISTS playset_threats_updated_at ON public.playset_threats;
CREATE TRIGGER playset_threats_updated_at
  BEFORE UPDATE ON public.playset_threats
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A threat never moves adventures by a direct update: its GM
-- details hang off it, so a moved threat would strand them.
CREATE OR REPLACE FUNCTION private.reject_playset_threat_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a playset threat cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_threats_playset_immutable ON public.playset_threats;
CREATE TRIGGER playset_threats_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_threats
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_threat_playset_change();

-- One GM-details row per adventure threat, mirroring
-- playset_npc_gm_details.
CREATE TABLE IF NOT EXISTS public.playset_threat_gm_details (
  threat_id uuid PRIMARY KEY REFERENCES public.playset_threats (id) ON DELETE CASCADE,
  goal text NULL,
  when_full text NULL,
  notes text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.playset_threat_gm_details ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_threat_gm_details_select_creator" ON public.playset_threat_gm_details;
CREATE POLICY "playset_threat_gm_details_select_creator" ON public.playset_threat_gm_details
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_threats n
      WHERE n.id = threat_id AND private.is_playset_creator(n.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_threat_gm_details_insert_creator" ON public.playset_threat_gm_details;
CREATE POLICY "playset_threat_gm_details_insert_creator" ON public.playset_threat_gm_details
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_threats n
      WHERE n.id = threat_id AND private.is_playset_creator(n.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_threat_gm_details_update_creator" ON public.playset_threat_gm_details;
CREATE POLICY "playset_threat_gm_details_update_creator" ON public.playset_threat_gm_details
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.playset_threats n
      WHERE n.id = threat_id AND private.is_playset_creator(n.playset_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_threats n
      WHERE n.id = threat_id AND private.is_playset_creator(n.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_threat_gm_details_delete_creator" ON public.playset_threat_gm_details;
CREATE POLICY "playset_threat_gm_details_delete_creator" ON public.playset_threat_gm_details
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_threats n
      WHERE n.id = threat_id AND private.is_playset_creator(n.playset_id)
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_threat_gm_details TO authenticated;

DROP TRIGGER IF EXISTS playset_threat_gm_details_updated_at ON public.playset_threat_gm_details;
CREATE TRIGGER playset_threat_gm_details_updated_at
  BEFORE UPDATE ON public.playset_threat_gm_details
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- World threats, mirroring playset_threats column for column with
-- world_id in place of playset_id, plus their play status.
CREATE TABLE IF NOT EXISTS public.world_threats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id uuid NOT NULL REFERENCES public.worlds (id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  rank text NOT NULL DEFAULT 'dangerous',
  menace_ticks integer NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  picture_ids uuid[] NOT NULL DEFAULT '{}',
  shared_with_players boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT world_threats_rank_known CHECK (rank IN ('troublesome', 'dangerous', 'formidable', 'extreme', 'epic')),
  CONSTRAINT world_threats_menace_fenced CHECK (menace_ticks >= 0 AND menace_ticks <= 40),
  CONSTRAINT world_threats_status_known CHECK (status IN ('active', 'defeated', 'goal_achieved'))
);

CREATE INDEX IF NOT EXISTS world_threats_by_world
  ON public.world_threats (world_id, sort_order);

ALTER TABLE public.world_threats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_threats_select_gm_or_revealed" ON public.world_threats;
CREATE POLICY "world_threats_select_gm_or_revealed" ON public.world_threats
  FOR SELECT TO authenticated USING (
    private.is_world_gm(world_id)
    OR (shared_with_players AND private.is_world_viewer(world_id))
  );

DROP POLICY IF EXISTS "world_threats_insert_gm" ON public.world_threats;
CREATE POLICY "world_threats_insert_gm" ON public.world_threats
  FOR INSERT TO authenticated WITH CHECK (
    private.is_world_gm(world_id)
  );

DROP POLICY IF EXISTS "world_threats_update_gm" ON public.world_threats;
CREATE POLICY "world_threats_update_gm" ON public.world_threats
  FOR UPDATE TO authenticated
  USING (private.is_world_gm(world_id))
  WITH CHECK (private.is_world_gm(world_id));

DROP POLICY IF EXISTS "world_threats_delete_gm" ON public.world_threats;
CREATE POLICY "world_threats_delete_gm" ON public.world_threats
  FOR DELETE TO authenticated USING (
    private.is_world_gm(world_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.world_threats TO authenticated;

DROP TRIGGER IF EXISTS world_threats_updated_at ON public.world_threats;
CREATE TRIGGER world_threats_updated_at
  BEFORE UPDATE ON public.world_threats
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

-- A world threat never moves worlds by a direct update.
CREATE OR REPLACE FUNCTION private.reject_world_threat_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.world_id IS DISTINCT FROM NEW.world_id THEN
    RAISE EXCEPTION 'a world threat cannot move to another world' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS world_threats_world_immutable ON public.world_threats;
CREATE TRIGGER world_threats_world_immutable
  BEFORE UPDATE OF world_id ON public.world_threats
  FOR EACH ROW EXECUTE FUNCTION private.reject_world_threat_world_change();

-- One GM-details row per world threat, mirroring
-- world_npc_gm_details.
CREATE TABLE IF NOT EXISTS public.world_threat_gm_details (
  threat_id uuid PRIMARY KEY REFERENCES public.world_threats (id) ON DELETE CASCADE,
  goal text NULL,
  when_full text NULL,
  notes text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.world_threat_gm_details ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "world_threat_gm_details_select_gm" ON public.world_threat_gm_details;
CREATE POLICY "world_threat_gm_details_select_gm" ON public.world_threat_gm_details
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.world_threats t
      WHERE t.id = threat_id AND private.is_world_gm(t.world_id)
    )
  );

DROP POLICY IF EXISTS "world_threat_gm_details_insert_gm" ON public.world_threat_gm_details;
CREATE POLICY "world_threat_gm_details_insert_gm" ON public.world_threat_gm_details
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.world_threats t
      WHERE t.id = threat_id AND private.is_world_gm(t.world_id)
    )
  );

DROP POLICY IF EXISTS "world_threat_gm_details_update_gm" ON public.world_threat_gm_details;
CREATE POLICY "world_threat_gm_details_update_gm" ON public.world_threat_gm_details
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.world_threats t
      WHERE t.id = threat_id AND private.is_world_gm(t.world_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.world_threats t
      WHERE t.id = threat_id AND private.is_world_gm(t.world_id)
    )
  );

DROP POLICY IF EXISTS "world_threat_gm_details_delete_gm" ON public.world_threat_gm_details;
CREATE POLICY "world_threat_gm_details_delete_gm" ON public.world_threat_gm_details
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.world_threats t
      WHERE t.id = threat_id AND private.is_world_gm(t.world_id)
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.world_threat_gm_details TO authenticated;

DROP TRIGGER IF EXISTS world_threat_gm_details_updated_at ON public.world_threat_gm_details;
CREATE TRIGGER world_threat_gm_details_updated_at
  BEFORE UPDATE ON public.world_threat_gm_details
  FOR EACH ROW EXECUTE FUNCTION public.handle_world_updated_at();

-- Live updates through the registry (#800): revealed threat rows
-- to players, every row to GMs, a row hidden again dropped for
-- players by key at once; GM details to GMs only.
INSERT INTO private.world_broadcast_registry (table_name, family, rule) VALUES
  ('world_threats', 'threats', 'players_see_revealed'),
  ('world_threat_gm_details', 'world', 'gm_only')
ON CONFLICT (table_name) DO UPDATE
  SET family = EXCLUDED.family, rule = EXCLUDED.rule;

DROP TRIGGER IF EXISTS realtime_broadcast_world_threats ON public.world_threats;
CREATE TRIGGER realtime_broadcast_world_threats
  AFTER INSERT OR UPDATE OR DELETE ON public.world_threats
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('threats', 'players_see_revealed');

DROP TRIGGER IF EXISTS realtime_broadcast_world_threat_gm_details ON public.world_threat_gm_details;
CREATE TRIGGER realtime_broadcast_world_threat_gm_details
  AFTER INSERT OR UPDATE OR DELETE ON public.world_threat_gm_details
  FOR EACH ROW EXECUTE FUNCTION private.broadcast_world_change('world', 'gm_only');

-- The generic broadcast trigger, copied whole from
-- 20270301010000_world_broadcast_registry.sql with one branch
-- added: a GM-details row naming a threat_id reaches its world
-- through that threat and deletes are keyed by threat_id, exactly
-- as npc_id rows already resolved through their NPC.
CREATE OR REPLACE FUNCTION private.broadcast_world_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  family text := TG_ARGV[0];
  rule text := TG_ARGV[1];
  wid uuid;
  cid uuid;
  was_visible boolean;
  is_visible boolean;
  key_name text := 'id';
  key_value jsonb;
  row_data jsonb;
BEGIN
  IF TG_NARGS <> 2 THEN
    RAISE EXCEPTION 'world broadcast needs a family and a rule argument' USING ERRCODE = '23514';
  END IF;

  IF rule = 'players_see_revealed' THEN
    IF TG_OP = 'DELETE' THEN
      wid := COALESCE(
        (to_jsonb(OLD) ->> 'world_id')::uuid,
        (to_jsonb(OLD) ->> 'id')::uuid
      );
      was_visible := COALESCE(
        (to_jsonb(OLD) ->> 'shared_with_players')::boolean,
        NOT COALESCE((to_jsonb(OLD) ->> 'gm_only')::boolean, false),
        true
      );
      is_visible := false;
    ELSE
      wid := COALESCE(
        (to_jsonb(NEW) ->> 'world_id')::uuid,
        (to_jsonb(NEW) ->> 'id')::uuid
      );
      was_visible := COALESCE(
        (to_jsonb(OLD) ->> 'shared_with_players')::boolean,
        NOT COALESCE((to_jsonb(OLD) ->> 'gm_only')::boolean, false),
        true
      );
      is_visible := COALESCE(
        (to_jsonb(NEW) ->> 'shared_with_players')::boolean,
        NOT COALESCE((to_jsonb(NEW) ->> 'gm_only')::boolean, false),
        true
      );
      -- An INSERT has no readable OLD row: the visibility it was
      -- compared against is the new row's own, so nothing is dropped.
      IF TG_OP = 'INSERT' THEN
        was_visible := is_visible;
      END IF;
    END IF;

    FOR cid IN SELECT id FROM public.campaigns WHERE world_id = wid LOOP
      IF TG_OP = 'DELETE' THEN
        IF was_visible THEN
          PERFORM realtime.broadcast_changes(
            'campaign-shared:' || cid || ':' || family, TG_OP, TG_OP,
            TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
          );
        END IF;
        -- Key only, GM topic only: even a hidden row's id stays with GMs.
        PERFORM private.broadcast_realtime_key_delete(
          'campaign-gm:' || cid || ':' || family, 'id',
          to_jsonb(OLD) -> 'id', TG_TABLE_NAME, TG_TABLE_SCHEMA
        );
      -- The row was readable and stops being: players drop it by
      -- key on the shared topic, while GMs still find it through
      -- their own fetch.
      ELSIF TG_OP = 'UPDATE' AND was_visible AND NOT is_visible THEN
        PERFORM private.broadcast_realtime_key_delete(
          'campaign-shared:' || cid || ':' || family, 'id',
          to_jsonb(OLD) -> 'id', TG_TABLE_NAME, TG_TABLE_SCHEMA
        );
        PERFORM realtime.broadcast_changes(
          'campaign-gm:' || cid || ':' || family, TG_OP, TG_OP,
          TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
        );
      ELSIF is_visible THEN
        PERFORM realtime.broadcast_changes(
          'campaign-shared:' || cid || ':' || family, TG_OP, TG_OP,
          TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
        );
      ELSE
        PERFORM realtime.broadcast_changes(
          'campaign-gm:' || cid || ':' || family, TG_OP, TG_OP,
          TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
        );
      END IF;
    END LOOP;
  ELSIF rule = 'gm_only' THEN
    IF TG_OP = 'DELETE' THEN
      row_data := to_jsonb(OLD);
    ELSE
      row_data := to_jsonb(NEW);
    END IF;
    key_value := row_data -> 'id';

    IF row_data ? 'world_id' THEN
      wid := (row_data ->> 'world_id')::uuid;
    ELSIF row_data ? 'location_id' THEN
      SELECT world_id INTO wid FROM public.world_locations
      WHERE id = (row_data ->> 'location_id')::uuid;
      key_name := 'location_id';
      key_value := row_data -> 'location_id';
    ELSIF row_data ? 'npc_id' THEN
      SELECT world_id INTO wid FROM public.world_npcs
      WHERE id = (row_data ->> 'npc_id')::uuid;
      key_name := 'npc_id';
      key_value := row_data -> 'npc_id';
    ELSIF row_data ? 'threat_id' THEN
      SELECT world_id INTO wid FROM public.world_threats
      WHERE id = (row_data ->> 'threat_id')::uuid;
      key_name := 'threat_id';
      key_value := row_data -> 'threat_id';
    END IF;

    FOR cid IN SELECT id FROM public.campaigns WHERE world_id = wid LOOP
      IF TG_OP = 'DELETE' THEN
        PERFORM private.broadcast_realtime_key_delete(
          'campaign-gm:' || cid || ':' || family, key_name, key_value,
          TG_TABLE_NAME, TG_TABLE_SCHEMA
        );
      ELSE
        PERFORM realtime.broadcast_changes(
          'campaign-gm:' || cid || ':' || family, TG_OP, TG_OP,
          TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD, TG_LEVEL
        );
      END IF;
    END LOOP;
  ELSE
    RAISE EXCEPTION 'unknown world broadcast rule %', rule USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- The start copy (#799's step list, position 70): threats and
-- their GM details into the new world under their deterministic
-- threat ids, menace, rank, description, hidden flag and order
-- kept, every copied threat starting active, and picture ids
-- remapped to their copies in order (an id naming no picture of
-- this adventure drops out). Private with no grants, like the
-- other copy functions: the caller check stays in the start
-- function, and the copies execute only inside its definer context.
DROP FUNCTION IF EXISTS private.copy_playset_threats(text, uuid);

CREATE FUNCTION private.copy_playset_threats(pid text, new_world_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.world_threats (
    id, world_id, name, rank, menace_ticks, description, picture_ids,
    shared_with_players, sort_order, status
  )
  SELECT
    private.playset_copy_id(new_world_id, 'threat', src.id),
    new_world_id,
    src.name,
    src.rank,
    src.menace_ticks,
    src.description,
    COALESCE((
      SELECT array_agg(private.playset_copy_id(new_world_id, 'picture', named.id) ORDER BY wanted.ord)
        FROM unnest(src.picture_ids) WITH ORDINALITY AS wanted(pic_id, ord)
        JOIN public.playset_pictures named
          ON named.id = wanted.pic_id
         AND named.playset_id = pid
    ), '{}'::uuid[]),
    src.shared_with_players,
    src.sort_order,
    'active'
    FROM public.playset_threats src
   WHERE src.playset_id = pid;

  INSERT INTO public.world_threat_gm_details (
    threat_id, goal, when_full, notes
  )
  SELECT private.playset_copy_id(new_world_id, 'threat', src.threat_id),
         src.goal, src.when_full, src.notes
    FROM public.playset_threat_gm_details src
    JOIN public.playset_threats item ON item.id = src.threat_id
   WHERE item.playset_id = pid;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.copy_playset_threats(text, uuid) FROM PUBLIC, anon, authenticated;

INSERT INTO private.playset_copy_steps (position, kind, function_name) VALUES
  (70, 'threats', 'copy_playset_threats')
ON CONFLICT (position) DO UPDATE
  SET kind = EXCLUDED.kind,
      function_name = EXCLUDED.function_name;

COMMIT;
