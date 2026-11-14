-- One owner-authorized exception to seed-once catalog content. The startup
-- upgrade changes only known Generic icon fields, and keeps the old YAML in
-- history. A receipt also covers fresh catalogs and catalogs with no matching
-- entries, so later administrator edits survive every restart.
ALTER TABLE public.hosted_catalog_versions
  ADD COLUMN official_qlik_icons_v1_at timestamptz;
ALTER TABLE public.hosted_catalog_history
  DROP CONSTRAINT hosted_catalog_history_action,
  ADD CONSTRAINT hosted_catalog_history_action CHECK (action IN ('seed', 'write', 'image', 'upgrade')),
  DROP CONSTRAINT hosted_catalog_history_actor,
  ADD CONSTRAINT hosted_catalog_history_actor CHECK ((action IN ('seed', 'upgrade')) = (actor_id IS NULL));
