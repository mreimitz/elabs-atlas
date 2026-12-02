-- rollback: add-only
-- DG-494: the publications an administrator features on Home, first in
-- New in Public. At most two, ordered by `position` (1 first). Each row
-- names the featured document; the Home read shows that document's current
-- publication, and drops a row whose document is deleted, has no current
-- publication, or no longer sits in the Public tree (home-featured-services.mjs).
--
-- Only PUT /api/v1/admin/home/featured writes it: in one transaction it
-- deletes every row and inserts the new list, audited
-- `admin.home-featured.set`. Nothing else writes it and nothing deletes a
-- document because of it.
--
-- Additive: one new table. Every existing table and checksum is unchanged,
-- and an older release never reads it, so it keeps running on the migrated
-- database.
--
-- Rollback: deploy the previous release; then, as the migrator, DROP TABLE
-- public.home_featured and delete this migration's schema_migrations row.
-- Home then shows no featured publications until an administrator sets them
-- again.
CREATE TABLE public.home_featured (
  position smallint PRIMARY KEY CHECK (position BETWEEN 1 AND 2),
  document_id uuid NOT NULL UNIQUE REFERENCES public.documents(id),
  featured_by uuid NOT NULL REFERENCES public.subjects(id),
  featured_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON public.home_featured FROM PUBLIC;
