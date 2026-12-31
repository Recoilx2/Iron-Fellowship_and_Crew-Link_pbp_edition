-- Existing plot steps become scenes (#821, spec #708): each
-- adventure and each world that has plot steps gets one chapter,
-- "Story", holding one scene per step in story order -- the step's
-- title becomes the scene's title, its summary becomes the intent
-- and its GM-only details become the notes. On the world side a
-- step that was done becomes a scene that is done with no outcome
-- (done never said how it went); every other converted scene is
-- upcoming. The Story chapter is added after any chapters the
-- adventure or world already has.
--
-- Conversion only, never deletion (owner's Q28): the plot step
-- tables keep every row and stay writable. The ticket that makes
-- them read-only runs the conversion again before closing them, so
-- steps added in between still become scenes.
--
-- Ids are deterministic through the copy id helper
-- (private.playset_copy_id), so the conversion is idempotent:
-- each scene's id derives from its plot step's id (kind 'scene'),
-- scoped by its parent, and the Story chapter's id derives from
-- its parent alone (kind 'chapter'), so it stays the same chapter
-- even if the steps are later reordered. Running the conversion
-- again adds no chapter and no scene.
--
-- The public wrapper exists only so live and browser tests can run
-- the conversion on seeded plot steps; it is test scaffolding, not
-- an app entry point, and only the service role may execute it.
-- The conversion itself is private with no grants: the migration
-- runs it as the database owner, and the wrapper runs it in its
-- definer context, like the start copy's private steps.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the plot step tables
-- and the chapter and scene tables; applied migrations are never
-- edited.

BEGIN;

CREATE OR REPLACE FUNCTION private.convert_plot_steps_to_scenes()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Adventures: one Story chapter per adventure with plot steps,
  -- after the chapters it already has. An adventure's id is text,
  -- so its copy scope is the deterministic uuid of its namespaced
  -- id, in the same md5 form the copy helper itself derives from.
  INSERT INTO public.playset_chapters (
    id, playset_id, title, summary, sort_order
  )
  SELECT
    private.playset_copy_id(src.scope, 'chapter', src.scope),
    src.playset_id,
    'Story',
    '',
    COALESCE((
      SELECT MAX(src_chapter.sort_order)
        FROM public.playset_chapters src_chapter
       WHERE src_chapter.playset_id = src.playset_id
    ), -1) + 1
    FROM (
      SELECT DISTINCT
        playset_id,
        md5('playset:' || playset_id)::uuid AS scope
        FROM public.playset_plot_steps
    ) src
  ON CONFLICT (id) DO NOTHING;

  -- Adventure scenes: one per plot step, in the steps' order.
  INSERT INTO public.playset_scenes (
    id, playset_id, chapter_id, sort_order, title, opening, stakes,
    intent, win_outcome, lose_outcome, skip_outcome, notes
  )
  SELECT
    private.playset_copy_id(src.scope, 'scene', src.id),
    src.playset_id,
    private.playset_copy_id(src.scope, 'chapter', src.scope),
    src.sort_order,
    src.title,
    '',
    '',
    src.summary,
    '',
    '',
    '',
    src.details
    FROM (
      SELECT
        step.*,
        md5('playset:' || step.playset_id)::uuid AS scope
        FROM public.playset_plot_steps step
    ) src
  ON CONFLICT (id) DO NOTHING;

  -- Worlds: one Story chapter per world with plot steps, after
  -- the chapters it already has. A world's own id is the scope.
  INSERT INTO public.world_chapters (
    id, world_id, title, summary, sort_order
  )
  SELECT
    private.playset_copy_id(src.world_id, 'chapter', src.world_id),
    src.world_id,
    'Story',
    '',
    COALESCE((
      SELECT MAX(src_chapter.sort_order)
        FROM public.world_chapters src_chapter
       WHERE src_chapter.world_id = src.world_id
    ), -1) + 1
    FROM (
      SELECT DISTINCT world_id
        FROM public.world_plot_steps
    ) src
  ON CONFLICT (id) DO NOTHING;

  -- World scenes: one per plot step, in the steps' order; a done
  -- step is a done scene with no outcome, the rest upcoming.
  INSERT INTO public.world_scenes (
    id, world_id, chapter_id, sort_order, title, opening, stakes,
    intent, win_outcome, lose_outcome, skip_outcome, notes,
    status, outcome, outcome_note
  )
  SELECT
    private.playset_copy_id(src.world_id, 'scene', src.id),
    src.world_id,
    private.playset_copy_id(src.world_id, 'chapter', src.world_id),
    src.sort_order,
    src.title,
    '',
    '',
    src.summary,
    '',
    '',
    '',
    src.details,
    CASE WHEN src.done THEN 'done' ELSE 'upcoming' END,
    'none',
    ''
    FROM public.world_plot_steps src
  ON CONFLICT (id) DO NOTHING;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.convert_plot_steps_to_scenes() FROM PUBLIC, anon, authenticated;

-- Test scaffolding only (see the header): runs the private
-- conversion for the service role, which the live and browser
-- tests use on seeded rows. No signed-in or signed-out caller may
-- execute it.
CREATE OR REPLACE FUNCTION public.convert_plot_steps_to_scenes_for_tests()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.convert_plot_steps_to_scenes();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.convert_plot_steps_to_scenes_for_tests() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.convert_plot_steps_to_scenes_for_tests() TO service_role;

-- Convert the plot steps that already exist, once.
SELECT private.convert_plot_steps_to_scenes();

COMMIT;
