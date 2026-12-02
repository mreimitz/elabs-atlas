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
-- key order. Additive: no existing row or object changes. Grants unchanged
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
CREATE INDEX documents_folder_title_scan ON public.documents(folder_id, (lower(title) COLLATE public.atlas_title), id) WHERE deleted_at IS NULL;
CREATE INDEX documents_visibility_title_scan ON public.documents(visibility, (lower(title) COLLATE public.atlas_title), id) WHERE deleted_at IS NULL;
