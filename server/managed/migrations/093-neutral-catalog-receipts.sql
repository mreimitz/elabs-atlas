-- DG-354 (open-source split, hosted vocabulary): the schema names no
-- organization in what the server reads and writes.
--
-- 1. Three hosted catalog receipts get neutral names. Migrations 014, 015
--    and 061 added them under an organization's name; those files stay
--    byte-identical (the runner compares checksums). The receipts are not
--    renamed in place: a release migrates the database while the previous
--    revision still serves, and the rollout switches traffic back to it when
--    a check after the switch fails, so a revision that reads the old names
--    must keep working. Each neutral column is therefore added beside its old
--    one, filled from it, and kept equal to it by a trigger in both
--    directions: whichever of the pair a statement changes is copied to the
--    other, and a new row takes whichever of the pair it sets. The server
--    reads and writes only the neutral columns; the old ones, and the trigger,
--    leave in a later migration once no revision that reads them can serve.
--
--      official_icons_v1_at        (beside the receipt of migration 014)
--      official_collection_v1_at   (beside the receipt of migration 015)
--      official_cloud_entry_v1_at  (beside the receipt of migration 061)
--
-- 2. The theme name check of content_theme_publications (migration 081)
--    keeps only the core's reserved name `base`. The organization pack's
--    reserved theme names (its theme.reservedNames) are refused by the server
--    (server/managed/theme.mjs) before any theme is stored. This only relaxes
--    the check: every existing row satisfies it.
--
-- No row changes meaning, no grant changes (atlas_runtime holds table-level
-- SELECT, INSERT, UPDATE on hosted_catalog_versions), and nothing here
-- depends on an organization pack.
ALTER TABLE public.hosted_catalog_versions
  ADD COLUMN official_icons_v1_at timestamptz,
  ADD COLUMN official_collection_v1_at timestamptz,
  ADD COLUMN official_cloud_entry_v1_at timestamptz;

UPDATE public.hosted_catalog_versions SET
  official_icons_v1_at = official_qlik_icons_v1_at,
  official_collection_v1_at = official_qlik_collection_v1_at,
  official_cloud_entry_v1_at = qlik_cloud_entry_v1_at
WHERE official_qlik_icons_v1_at IS NOT NULL
   OR official_qlik_collection_v1_at IS NOT NULL
   OR qlik_cloud_entry_v1_at IS NOT NULL;

CREATE FUNCTION public.mirror_catalog_receipts() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.official_icons_v1_at := COALESCE(NEW.official_icons_v1_at, NEW.official_qlik_icons_v1_at);
    NEW.official_qlik_icons_v1_at := NEW.official_icons_v1_at;
    NEW.official_collection_v1_at := COALESCE(NEW.official_collection_v1_at, NEW.official_qlik_collection_v1_at);
    NEW.official_qlik_collection_v1_at := NEW.official_collection_v1_at;
    NEW.official_cloud_entry_v1_at := COALESCE(NEW.official_cloud_entry_v1_at, NEW.qlik_cloud_entry_v1_at);
    NEW.qlik_cloud_entry_v1_at := NEW.official_cloud_entry_v1_at;
    RETURN NEW;
  END IF;
  IF NEW.official_icons_v1_at IS DISTINCT FROM OLD.official_icons_v1_at THEN
    NEW.official_qlik_icons_v1_at := NEW.official_icons_v1_at;
  ELSIF NEW.official_qlik_icons_v1_at IS DISTINCT FROM OLD.official_qlik_icons_v1_at THEN
    NEW.official_icons_v1_at := NEW.official_qlik_icons_v1_at;
  END IF;
  IF NEW.official_collection_v1_at IS DISTINCT FROM OLD.official_collection_v1_at THEN
    NEW.official_qlik_collection_v1_at := NEW.official_collection_v1_at;
  ELSIF NEW.official_qlik_collection_v1_at IS DISTINCT FROM OLD.official_qlik_collection_v1_at THEN
    NEW.official_collection_v1_at := NEW.official_qlik_collection_v1_at;
  END IF;
  IF NEW.official_cloud_entry_v1_at IS DISTINCT FROM OLD.official_cloud_entry_v1_at THEN
    NEW.qlik_cloud_entry_v1_at := NEW.official_cloud_entry_v1_at;
  ELSIF NEW.qlik_cloud_entry_v1_at IS DISTINCT FROM OLD.qlik_cloud_entry_v1_at THEN
    NEW.official_cloud_entry_v1_at := NEW.qlik_cloud_entry_v1_at;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.mirror_catalog_receipts() FROM PUBLIC;
CREATE TRIGGER mirror_catalog_receipts BEFORE INSERT OR UPDATE ON public.hosted_catalog_versions
  FOR EACH ROW EXECUTE FUNCTION public.mirror_catalog_receipts();

ALTER TABLE public.content_theme_publications
  DROP CONSTRAINT content_theme_publications_theme_name_check,
  ADD CONSTRAINT content_theme_publications_theme_name_check
    CHECK (theme_name ~ '^[a-z][a-z0-9-]{0,63}$' AND theme_name <> 'base');
