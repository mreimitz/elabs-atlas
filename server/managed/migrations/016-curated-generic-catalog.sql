-- One-time owner-authorized consolidation of the imported Generic catalog.
-- Startup records exact before/after sources in hosted_catalog_history atomically.
ALTER TABLE public.hosted_catalog_versions
  ADD COLUMN curated_generic_v2_at timestamptz;
