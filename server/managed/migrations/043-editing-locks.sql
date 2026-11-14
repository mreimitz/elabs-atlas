-- DG-204: the draft lock and presence. One row per document whose draft
-- someone holds: `holder_id` keeps it while their editor heartbeats every 20
-- seconds; `expires_at` is the last heartbeat plus 2 minutes, after which the
-- row counts as free (the service compares it with the database clock; the
-- table holds no timer). A takeover request (`takeover_requested_by`/`_at`)
-- is pending until the holder answers it or the lock changes hands. A row is
-- deleted when its holder releases it. `asset_presence` holds when each
-- person last had the asset open (one row per person and document, extended
-- in place); viewers are the rows seen in the last minute. Additive:
-- checksums 001-042 and every existing row are unchanged.
CREATE TABLE public.editing_locks (
  document_id uuid PRIMARY KEY REFERENCES public.documents(id),
  holder_id uuid NOT NULL REFERENCES public.subjects(id),
  acquired_at timestamptz NOT NULL,
  heartbeat_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  takeover_requested_by uuid REFERENCES public.subjects(id),
  takeover_requested_at timestamptz,
  CHECK (heartbeat_at >= acquired_at),
  CHECK (expires_at > heartbeat_at),
  CHECK ((takeover_requested_by IS NULL) = (takeover_requested_at IS NULL)),
  CHECK (takeover_requested_by IS NULL OR takeover_requested_by <> holder_id)
);
REVOKE ALL ON public.editing_locks FROM PUBLIC;
CREATE TABLE public.asset_presence (
  document_id uuid NOT NULL REFERENCES public.documents(id),
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  seen_at timestamptz NOT NULL,
  PRIMARY KEY (document_id, subject_id)
);
CREATE INDEX asset_presence_recent ON public.asset_presence(document_id, seen_at DESC);
REVOKE ALL ON public.asset_presence FROM PUBLIC;
