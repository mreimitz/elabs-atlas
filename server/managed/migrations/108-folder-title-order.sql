-- DG-477 (owner decision 2026-11-30): a folder's documents list A to Z by
-- title on every page, in the explorer, the tree, the reference picker and
-- MCP. The read services page a folder's documents (and its library items)
-- on the key (lower(title) COLLATE public.atlas_title, id) instead of id.
--
-- public.atlas_title orders as the browser's natural sort does
-- (Intl.Collator numeric, sensitivity base): ICU root with numeric ordering
-- (kn) at primary strength (ks-level1), so "Doc 2" comes before "Doc 10" and
-- case and accents do not decide the order. It is deterministic: two keys
-- ICU calls equal still compare by their bytes, and the id breaks every
-- remaining tie, so the keyset never repeats or skips a row. A server built
-- without ICU gets a copy of "C" instead (byte order of the lower-cased
-- title); the order is then case-blind but not natural.
--
-- The two partial indexes serve the folder listing (folder_id equal) and a
-- view's listing (visibility equal) of documents that are not deleted, in
-- key order. The key is the title's first 512 characters (DG-519): an index
-- row must fit in a btree page (2704 bytes), and documents.title has no
-- length bound in the database, so an older live title past the limit made
-- the whole index fail. 512 characters are at most 2048 bytes after lower(),
-- and every title Atlas writes is at most 512 characters, so its key is the
-- whole title. This file was changed once after it landed (DG-519, before
-- any release carried it): scripts/migrate-managed.mjs accepts the first
-- version's checksum, and the next migration rebuilds its indexes.
-- Additive: no existing row or object changes. Grants unchanged
-- (a collation has no privileges; the runtime role already uses schema
-- public).
DO $$
BEGIN
  BEGIN
    CREATE COLLATION public.atlas_title (provider = icu, locale = 'und-u-kn-ks-level1');
  EXCEPTION WHEN feature_not_supported OR invalid_parameter_value OR undefined_object THEN
    CREATE COLLATION public.atlas_title FROM "C";
  END;
END
$$;
CREATE INDEX documents_folder_title_scan ON public.documents(folder_id, (lower(left(title, 512)) COLLATE public.atlas_title), id) WHERE deleted_at IS NULL;
CREATE INDEX documents_visibility_title_scan ON public.documents(visibility, (lower(left(title, 512)) COLLATE public.atlas_title), id) WHERE deleted_at IS NULL;
