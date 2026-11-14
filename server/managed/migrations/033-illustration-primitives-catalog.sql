-- One owner-authorized exception to seed-once catalog content (DG-171): an
-- already seeded tenant gains the Illustration Primitives folder once. Startup
-- adds the release's illustration-primitives vendor file when the tenant has
-- none and the folder's root and label to the hierarchy when they are missing,
-- records exact before/after sources in hosted_catalog_history atomically and
-- sets this receipt, so later administrator edits survive every restart.
ALTER TABLE public.hosted_catalog_versions
  ADD COLUMN illustration_primitives_v1_at timestamptz;
