-- rollback: add-only
-- DG-494: an announcement shown on Home. An administrator marks an
-- announcement to show on Home until a time (`home_until`), either with its
-- email (POST /api/v1/admin/announcements with `homeUntil`) or without one,
-- as a Home-only announcement (POST /api/v1/admin/announcements/home),
-- which is offered on every server, email on or off, and sends nothing.
-- Home shows one at a time: the tenant's newest whose `home_until` is still
-- ahead, unless the reader dismissed it (announcement-services.mjs).
--
-- `home_announcements`: one row per announcement marked for Home, inserted
-- once and never updated or deleted. A marked email inserts one row that
-- names its `announcements` row (`announcement_id`), with the same sender,
-- idempotency key, draft fingerprint, subject and text; a Home-only save
-- inserts one with `announcement_id` null and no `announcements` row at
-- all. `fingerprint` and `idempotency_key` answer a repeated request with
-- the same key. The index serves the Home read, newest first.
--
-- `home_announcement_dismissals`: one row per person and Home announcement
-- they dismissed (POST /api/v1/home/announcement/{id}/dismiss). Inserted
-- once, never updated or deleted.
--
-- Additive: two new tables. `announcements`, its batches and every earlier
-- migration's checksum are unchanged, and nothing here adds a row an older
-- release reads, so an older release keeps running on the migrated database
-- and simply ignores both tables (its history, duplicate check and retry
-- see only emails, as before).
--
-- Rollback: deploy the previous release; nothing needs deleting. To remove
-- the migration entirely, as the migrator DROP TABLE
-- public.home_announcement_dismissals, DROP TABLE public.home_announcements
-- and delete the migration's schema_migrations row. Home then shows no
-- announcement.
CREATE TABLE public.home_announcements (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  sender_id uuid NOT NULL REFERENCES public.subjects(id),
  idempotency_key uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  home_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  announcement_id uuid UNIQUE REFERENCES public.announcements(id),
  UNIQUE (sender_id, idempotency_key),
  CHECK (home_until > created_at)
);
CREATE INDEX home_announcements_newest
  ON public.home_announcements (tenant_id, created_at DESC, id DESC);

CREATE TABLE public.home_announcement_dismissals (
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  home_announcement_id uuid NOT NULL REFERENCES public.home_announcements(id),
  dismissed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (subject_id, home_announcement_id)
);

REVOKE ALL ON public.home_announcements FROM PUBLIC;
REVOKE ALL ON public.home_announcement_dismissals FROM PUBLIC;
