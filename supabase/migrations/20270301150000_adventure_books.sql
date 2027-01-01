-- Source books stored as heading sections (#834, spec #708): an
-- adventure's source book stays with the adventure as Markdown,
-- GM-only, split into sections by its headings (the split itself
-- is the book splitter's, #797; adding books is a later ticket's
-- apply step). One row per book in playset_books -- its key,
-- title, order and size in bytes -- and one row per heading
-- section in playset_book_sections -- its book, key, heading,
-- level, position and Markdown. A book key is unique within its
-- adventure and a section key within its book, both under the
-- package key rules (lowercase letters, digits and hyphens,
-- starting with a letter or digit, at most 64 characters; docs/
-- adventure-package.md section 4). Deleting an adventure deletes
-- its books and deleting a book deletes its sections, by cascade.
-- A book never moves adventures and a section never moves books
-- by a direct update (23514), as the other playset item tables
-- guard their parents.
--
-- Search: search_vector is a generated full-text column over the
-- section's heading (weight A) and its Markdown (weight B), so a
-- heading match outranks a text-only one, GIN-indexed for
-- public.search_adventure_books.
--
-- Access (decision #358 for adventures, ADR 0006 for the link):
-- only the adventure's creator writes books and sections.
-- The creator reads them, and so does a GM of any world whose
-- adventure link names the adventure
-- (private.is_gm_of_world_using_playset, #811 -- a link only the
-- start function sets, so a GM cannot point a world at another
-- adventure to unlock it). No player ever reads them, and nobody
-- else reads anything of a private adventure. Making a shared
-- adventure private again (#828) leaves linked GMs reading,
-- because the read rule keys off the link, not the shared switch.
-- Signed out, nothing is readable or writable: no grant or policy
-- names the anon role.
--
-- search_adventure_books(p_playset_id, p_query, p_limit) is
-- SECURITY INVOKER: it runs with the caller's own access, so the
-- row rules above decide what it sees, and a search by a player
-- of a campaign started from the adventure returns nothing.
-- It matches with the English configuration and web-search
-- syntax (websearch_to_tsquery), ranks with ts_rank over the
-- weighted vector (headings above body text), and returns a
-- plain-text snippet per hit -- a headline over the heading and
-- the Markdown together, so a heading-only match (the start
-- section's title) is marked too -- with matches marked by [[ and ]]
-- plain characters the client renders without raw HTML, never
-- HTML tags. The builder (Spec 3) and the GM assistant (Spec 4)
-- will call it with the GM's token; here the reader-to-be's
-- browser call does. Callers who are signed out are refused
-- (42501, the builder apply function's caller code); shapes
-- refuse with 23514.
--
-- Conventions: see supabase/migrations/README.md. This file runs
-- once against a database that already has the playsets and
-- worlds tables and the #811 link helper; the guards below keep
-- it safe to re-run by hand. Applied migrations are never edited.

BEGIN;

CREATE TABLE IF NOT EXISTS public.playset_books (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  playset_id text NOT NULL REFERENCES public.playsets (id) ON DELETE CASCADE,
  key text NOT NULL,
  title text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  size_bytes bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playset_books_key_once UNIQUE (playset_id, key),
  CONSTRAINT playset_books_key_shape CHECK (key ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  CONSTRAINT playset_books_size_fenced CHECK (size_bytes >= 0)
);

CREATE INDEX IF NOT EXISTS playset_books_by_playset
  ON public.playset_books (playset_id, sort_order);

ALTER TABLE public.playset_books ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_books_select_creator_or_linked_gm" ON public.playset_books;
CREATE POLICY "playset_books_select_creator_or_linked_gm" ON public.playset_books
  FOR SELECT TO authenticated USING (
    private.is_playset_creator(playset_id)
    OR private.is_gm_of_world_using_playset(playset_id)
  );

DROP POLICY IF EXISTS "playset_books_insert_creator" ON public.playset_books;
CREATE POLICY "playset_books_insert_creator" ON public.playset_books
  FOR INSERT TO authenticated WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_books_update_creator" ON public.playset_books;
CREATE POLICY "playset_books_update_creator" ON public.playset_books
  FOR UPDATE TO authenticated
  USING (
    private.is_playset_creator(playset_id)
  )
  WITH CHECK (
    private.is_playset_creator(playset_id)
  );

DROP POLICY IF EXISTS "playset_books_delete_creator" ON public.playset_books;
CREATE POLICY "playset_books_delete_creator" ON public.playset_books
  FOR DELETE TO authenticated USING (
    private.is_playset_creator(playset_id)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_books TO authenticated;

DROP TRIGGER IF EXISTS playset_books_updated_at ON public.playset_books;
CREATE TRIGGER playset_books_updated_at
  BEFORE UPDATE ON public.playset_books
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A book never moves adventures by a direct update: its sections
-- hang off it, so a moved book would strand them.
CREATE OR REPLACE FUNCTION private.reject_playset_book_playset_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.playset_id IS DISTINCT FROM NEW.playset_id THEN
    RAISE EXCEPTION 'a book cannot move to another playset' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_books_playset_immutable ON public.playset_books;
CREATE TRIGGER playset_books_playset_immutable
  BEFORE UPDATE OF playset_id ON public.playset_books
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_book_playset_change();

CREATE TABLE IF NOT EXISTS public.playset_book_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.playset_books (id) ON DELETE CASCADE,
  key text NOT NULL,
  heading text NOT NULL DEFAULT '',
  level integer NOT NULL DEFAULT 0,
  position integer NOT NULL DEFAULT 0,
  markdown text NOT NULL DEFAULT '',
  search_vector tsvector GENERATED ALWAYS AS (setweight(to_tsvector('english', heading), 'A') || setweight(to_tsvector('english', markdown), 'B')) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playset_book_sections_key_once UNIQUE (book_id, key),
  CONSTRAINT playset_book_sections_key_shape CHECK (key ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  CONSTRAINT playset_book_sections_level_fenced CHECK (level >= 0 AND level <= 6)
);

CREATE INDEX IF NOT EXISTS playset_book_sections_by_book
  ON public.playset_book_sections (book_id, position);

CREATE INDEX IF NOT EXISTS playset_book_sections_search
  ON public.playset_book_sections USING gin (search_vector);

ALTER TABLE public.playset_book_sections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "playset_book_sections_select_creator_or_linked_gm" ON public.playset_book_sections;
CREATE POLICY "playset_book_sections_select_creator_or_linked_gm" ON public.playset_book_sections
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_books b
      WHERE b.id = book_id
        AND (private.is_playset_creator(b.playset_id)
             OR private.is_gm_of_world_using_playset(b.playset_id))
    )
  );

DROP POLICY IF EXISTS "playset_book_sections_insert_creator" ON public.playset_book_sections;
CREATE POLICY "playset_book_sections_insert_creator" ON public.playset_book_sections
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_books b
      WHERE b.id = book_id AND private.is_playset_creator(b.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_book_sections_update_creator" ON public.playset_book_sections;
CREATE POLICY "playset_book_sections_update_creator" ON public.playset_book_sections
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.playset_books b
      WHERE b.id = book_id AND private.is_playset_creator(b.playset_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.playset_books b
      WHERE b.id = book_id AND private.is_playset_creator(b.playset_id)
    )
  );

DROP POLICY IF EXISTS "playset_book_sections_delete_creator" ON public.playset_book_sections;
CREATE POLICY "playset_book_sections_delete_creator" ON public.playset_book_sections
  FOR DELETE TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.playset_books b
      WHERE b.id = book_id AND private.is_playset_creator(b.playset_id)
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.playset_book_sections TO authenticated;

DROP TRIGGER IF EXISTS playset_book_sections_updated_at ON public.playset_book_sections;
CREATE TRIGGER playset_book_sections_updated_at
  BEFORE UPDATE ON public.playset_book_sections
  FOR EACH ROW EXECUTE FUNCTION public.handle_playset_updated_at();

-- A section never moves books by a direct update.
CREATE OR REPLACE FUNCTION private.reject_playset_book_section_book_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.book_id IS DISTINCT FROM NEW.book_id THEN
    RAISE EXCEPTION 'a section cannot move to another book' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS playset_book_sections_book_immutable ON public.playset_book_sections;
CREATE TRIGGER playset_book_sections_book_immutable
  BEFORE UPDATE OF book_id ON public.playset_book_sections
  FOR EACH ROW EXECUTE FUNCTION private.reject_playset_book_section_book_change();

-- One adventure's readable book sections matching a web search,
-- best rank first (a heading match above a text-only one, by the
-- weighted vector), each with a plain-text snippet whose matches
-- are marked [[like this]]. SECURITY INVOKER on purpose: the row
-- rules above are the one visibility rule, so the search sees
-- exactly what the caller may read -- the creator's and linked
-- GMs' sections, never a player's.
CREATE OR REPLACE FUNCTION public.search_adventure_books(
  p_playset_id text,
  p_query text,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (book_key text, section_key text, heading text, level integer, rank real, snippet text)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'must be signed in to search adventure books'
      USING ERRCODE = '42501';
  END IF;
  IF p_playset_id IS NULL OR pg_catalog.btrim(p_playset_id) = ''
     OR p_query IS NULL OR pg_catalog.btrim(p_query) = '' THEN
    RAISE EXCEPTION 'an adventure and some search words are required'
      USING ERRCODE = '23514';
  END IF;

  RETURN QUERY
  WITH q AS (
    SELECT pg_catalog.websearch_to_tsquery('english', coalesce(p_query, '')) AS query
  ),
  matches AS (
    SELECT
      b.key AS book_key,
      s.key AS section_key,
      s.heading AS heading,
      s.level AS level,
      pg_catalog.ts_rank(s.search_vector, q.query) AS rank,
      pg_catalog.ts_headline('english', s.heading || ' ' || s.markdown, q.query,
        'StartSel=[[, StopSel=]], MaxFragments=2, MaxWords=35, MinWords=7, ShortWord=0, FragmentDelimiter=" … "'
      ) AS snippet,
      b.sort_order AS book_order,
      s.position AS section_position
    FROM public.playset_book_sections AS s
    JOIN public.playset_books AS b ON b.id = s.book_id
    CROSS JOIN q
    WHERE b.playset_id = p_playset_id
      AND q.query <> ''::pg_catalog.tsquery
      AND s.search_vector @@ q.query
  )
  SELECT m.book_key, m.section_key, m.heading, m.level, m.rank, m.snippet
  FROM matches AS m
  ORDER BY m.rank DESC, m.book_order, m.section_position, m.book_key, m.section_key
  LIMIT least(greatest(coalesce(p_limit, 20), 1), 50);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.search_adventure_books(text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_adventure_books(text, text, integer) TO authenticated;

COMMIT;
