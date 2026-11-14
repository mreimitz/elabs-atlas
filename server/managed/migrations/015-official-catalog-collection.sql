-- The complete official Qlik collection is a separate, owner-authorized
-- correction. Keep migration 014 and its receipt intact for deployed tenants.
-- Startup imports the release collection and placements atomically, then
-- records this receipt so subsequent custom edits survive restarts.
ALTER TABLE public.hosted_catalog_versions
  ADD COLUMN official_qlik_collection_v1_at timestamptz;
