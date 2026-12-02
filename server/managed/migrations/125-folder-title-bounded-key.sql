-- rollback: add-only
-- DG-519: the folder title indexes of migration 108 key on the title's first
-- 512 characters, lower(left(title, 512)) COLLATE public.atlas_title, so an
-- older live title past the btree row limit (2704 bytes) no longer fails the
-- index. A database that ran the first version of 108 (before DG-519; no
-- release carried it) holds the two indexes on the whole title; this
-- rebuilds each one whose definition does not bound the title, and leaves an
-- index that 108 already built bounded as it is. The read services' keyset
-- uses the same expression (server/managed/repositories/read-models.mjs,
-- titleKey). Add-only: an older build's title order still reads correctly
-- (it no longer matches these indexes, so it scans); no row changes; grants
-- unchanged.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('documents_folder_title_scan', 'folder_id'),
      ('documents_visibility_title_scan', 'visibility')
    ) AS v(name, leading_column)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = item.name AND c.relkind = 'i'
        AND pg_get_indexdef(c.oid) LIKE '%, 512)%'
    ) THEN
      EXECUTE format('DROP INDEX IF EXISTS public.%I', item.name);
      EXECUTE format(
        'CREATE INDEX %I ON public.documents(%I, (lower(left(title, 512)) COLLATE public.atlas_title), id) WHERE deleted_at IS NULL',
        item.name, item.leading_column);
    END IF;
  END LOOP;
END
$$;
