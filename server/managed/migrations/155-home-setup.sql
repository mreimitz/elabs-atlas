-- rollback: add-only
-- DG-491: Home's "Get set up" list for a person new to Atlas. Its four steps
-- (signed in, has a personal API key, owns a document, follows a project or
-- watches a document) are derived at read time from existing tables; the one
-- stored fact is that the person hid the list. One row per person who did:
-- only POST /api/v1/me/setup/hide writes it, once, and nothing updates or
-- deletes it (there is no "show again").
--
-- Additive: one new table. Every existing table and checksum is unchanged,
-- and an older release never reads it, so it keeps running on the migrated
-- database.
--
-- Rollback: deploy the previous release; then, as the migrator, DROP TABLE
-- public.home_setup_hidden and delete this migration's schema_migrations
-- row. The choices are lost by that: the list shows again for everyone who
-- has not finished all four steps.
CREATE TABLE public.home_setup_hidden (
  subject_id uuid PRIMARY KEY REFERENCES public.subjects(id),
  hidden_at timestamptz NOT NULL
);
REVOKE ALL ON public.home_setup_hidden FROM PUBLIC;
