-- Announcement emails (DG-312, owner decision 2026-11-03). An administrator
-- writes an announcement and sends it from their own mailbox to every Atlas
-- user (signed in at least once or invited, and not suspended), after an
-- optional test to themselves.
--
-- Additive: three new tables, no existing table changes, so migrations
-- 001-069 keep their checksums and no lock on existing tables is needed.
--
-- `announcements`: one row per sent announcement, as the services validated
-- it: the subject (at most 255 code points), the text in the announcement
-- text style (at most 10000 code points, server/managed/announcement-text.mjs)
-- and the release whose notes it includes (or null). (`sender_id`,
-- `idempotency_key`) makes a retried POST answer the row it already made;
-- `fingerprint` (SHA-256 of subject, text and release) tells a retry from a
-- different draft under the same key. `recipient_count` counts every person
-- it was addressed to when it was created, the sender included. `sent_at` is
-- set once every batch has left.
CREATE TABLE public.announcements (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  sender_id uuid NOT NULL REFERENCES public.subjects(id),
  idempotency_key uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  release_version text CHECK (release_version ~ '^[a-zA-Z0-9._+-]{1,128}$'),
  recipient_count integer NOT NULL CHECK (recipient_count BETWEEN 1 AND 1000000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at timestamptz,
  UNIQUE (sender_id, idempotency_key),
  CHECK (sent_at IS NULL OR sent_at >= created_at)
);
CREATE INDEX announcements_history ON public.announcements(tenant_id, created_at DESC, id DESC);
CREATE INDEX announcements_fingerprint ON public.announcements(tenant_id, fingerprint, created_at DESC);

-- `announcement_batches`: the people of one announcement, at most 99 other
-- people per message (BCC; the sender is the To of every message, so no
-- message has more than 100 recipients). Batch 0 also counts the sender.
-- `recipient_ids` are subject ids, never addresses; the directory resolves
-- each when the batch is sent. A batch is claimed (`pending` or `failed` to
-- `sending`, `attempts` + 1) before its email is sent and ends `sent`,
-- `failed` (certainly not sent: `reason` says why, a retry may claim it
-- again) or `uncertain` (Graph did not answer clearly: never sent again).
-- `addressed` and `skipped` count the BCC people the directory did and did
-- not give an address for.
CREATE TABLE public.announcement_batches (
  announcement_id uuid NOT NULL REFERENCES public.announcements(id),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 99999),
  recipient_ids uuid[] NOT NULL CHECK (cardinality(recipient_ids) <= 99),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','uncertain')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 1000),
  addressed integer CHECK (addressed >= 0),
  skipped integer CHECK (skipped >= 0),
  reason text CHECK (reason IN ('unavailable','refused','no-address','consent-required','directory-sign-in-required')),
  claimed_by uuid REFERENCES public.subjects(id),
  claimed_at timestamptz,
  finished_at timestamptz,
  PRIMARY KEY (announcement_id, position),
  CHECK ((status = 'failed') = (reason IS NOT NULL)),
  CHECK ((claimed_by IS NULL) = (claimed_at IS NULL))
);

-- `announcement_tests`: each test an administrator sent themselves, by the
-- draft's fingerprint, so the confirmation can say whether this exact draft
-- was tested, and the hourly test limit counts across replicas.
CREATE TABLE public.announcement_tests (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  sender_id uuid NOT NULL REFERENCES public.subjects(id),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','failed','uncertain')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX announcement_tests_recent ON public.announcement_tests(tenant_id, sender_id, created_at DESC);

REVOKE ALL ON public.announcements FROM PUBLIC;
REVOKE ALL ON public.announcement_batches FROM PUBLIC;
REVOKE ALL ON public.announcement_tests FROM PUBLIC;
