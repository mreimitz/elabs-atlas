-- User feedback filed as GitHub issues (DG-308, owner decisions
-- 2026-11-01). A signed-in person sends a marked-up screenshot as a bug or a
-- feature request; Atlas keeps it and a background worker files one GitHub
-- issue per submission in the repository an administrator configured.
--
-- Additive: no existing table changes, so migrations 001-065 keep their
-- checksums and no lock on content tables is needed.
--
-- `feedback`: one row per submission. `context` is the page the person was
-- on (URL, route, document, viewport, browser, theme, Atlas version) and
-- `marks` the numbered mark comments, both as the services validated them.
-- (`submitter_id`, `idempotency_key`) makes a retried POST answer the row it
-- already made; `fingerprint` (SHA-256 of the request) tells a retry from a
-- different request under the same key. Filing state: `screenshot_path` is
-- set once the PNG is committed to the repository, `issue_requested_at`
-- just before the issue is created, `issue_number`/`issue_url` once it
-- exists, so a retry never commits or files twice. `next_attempt_at` is when
-- the worker may try again (null: no further automatic attempt);
-- `lease_until` is how long a worker's claim holds: no other claim, resend or
-- settings change reschedules the row before it ends;
-- `last_error` is a fixed, secret-free description of the last failure.
-- `github_checked_at` is when a filed issue's state was last read.
CREATE TABLE public.feedback (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  submitter_id uuid NOT NULL REFERENCES public.subjects(id),
  idempotency_key uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('bug','feature')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  context jsonb NOT NULL CHECK (jsonb_typeof(context) = 'object' AND octet_length(context::text) <= 65536),
  marks jsonb NOT NULL CHECK (jsonb_typeof(marks) = 'array' AND jsonb_array_length(marks) <= 30),
  status text NOT NULL DEFAULT 'saved' CHECK (status IN ('saved','filed','failed','closed')),
  screenshot_path text CHECK (screenshot_path ~ '^feedback/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.png$'),
  repository text CHECK (length(repository) <= 140),
  issue_requested_at timestamptz,
  issue_number integer CHECK (issue_number > 0),
  issue_url text CHECK (length(issue_url) <= 400),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  lease_until timestamptz,
  last_error text CHECK (length(last_error) <= 200),
  github_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (submitter_id, idempotency_key),
  CHECK ((issue_number IS NULL) = (issue_url IS NULL)),
  CHECK (status NOT IN ('filed','closed') OR issue_number IS NOT NULL)
);
CREATE INDEX feedback_submitter ON public.feedback(tenant_id, submitter_id, created_at DESC, id DESC);
CREATE INDEX feedback_all ON public.feedback(tenant_id, created_at DESC, id DESC);
CREATE INDEX feedback_due ON public.feedback(tenant_id, next_attempt_at) WHERE status IN ('saved','failed') AND next_attempt_at IS NOT NULL;

-- The PNG of a submission, kept in Atlas whether or not it is ever filed
-- (served to its submitter and to administrators). At most 5 MiB.
CREATE TABLE public.feedback_screenshots (
  feedback_id uuid PRIMARY KEY REFERENCES public.feedback(id),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 8 AND 5242880)
);

-- The tenant's filing configuration: the repository (`owner/name`) and the
-- GitHub token as the server sealed it (server/managed/token-seal.mjs
-- createFeedbackTokenSeal: AES-256-GCM under a key derived from
-- ATLAS_CURSOR_KEYS with its own info string, bound to this tenant). The
-- database never holds the token in plain text; `token_hint` is its last
-- four characters only. `version` is the ETag of the settings routes.
CREATE TABLE public.feedback_settings (
  tenant_id uuid PRIMARY KEY,
  repository text CHECK (repository ~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$'),
  sealed_token text CHECK (length(sealed_token) BETWEEN 64 AND 22000 AND sealed_token ~ '^[A-Za-z0-9_-]+$'),
  token_hint text CHECK (length(token_hint) = 4),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid REFERENCES public.subjects(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((sealed_token IS NULL) = (token_hint IS NULL))
);

REVOKE ALL ON public.feedback FROM PUBLIC;
REVOKE ALL ON public.feedback_screenshots FROM PUBLIC;
REVOKE ALL ON public.feedback_settings FROM PUBLIC;
