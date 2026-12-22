-- Playset copy ids with SHA-256 (ticket #649, spec #250): the helper
-- that derives each copied row's id when a campaign starts from a
-- playset (20270107000000_start_campaign_from_playset.sql) now reads
-- the first 128 bits of the SHA-256 digest of (new world, item kind,
-- old id) as a uuid, instead of hashing the whole digest text. The
-- signature, inputs and determinism are unchanged, so every remap in
-- the copy still recomputes the same new id and two starts from one
-- playset still never collide.
--
-- Conventions: see supabase/migrations/README.md. This file runs once
-- against a database that already has the start-from-playset helper;
-- never edit an applied migration, add a new file instead.

BEGIN;

-- Derives the copy id for one playset row in one new world: the first
-- 128 bits of the SHA-256 of the three parts, read as a uuid.
-- Deterministic per (world, kind, row), so the copy function can
-- remap a reference anywhere by recomputing it instead of keeping a
-- mapping table.
CREATE OR REPLACE FUNCTION private.playset_copy_id(copy_world uuid, item_kind text, old_id uuid)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = ''
AS $$
  SELECT (
    substr(digest_hex, 1, 8) || '-' ||
    substr(digest_hex, 9, 4) || '-' ||
    substr(digest_hex, 13, 4) || '-' ||
    substr(digest_hex, 17, 4) || '-' ||
    substr(digest_hex, 21, 12)
  )::uuid
  FROM (
    SELECT encode(
      substring(sha256(convert_to(copy_world::text || ':' || item_kind || ':' || old_id::text, 'UTF8')) FROM 1 FOR 16),
      'hex'
    ) AS digest_hex
  ) AS digest;
$$;

REVOKE EXECUTE ON FUNCTION private.playset_copy_id(uuid, text, uuid) FROM PUBLIC;

COMMIT;
