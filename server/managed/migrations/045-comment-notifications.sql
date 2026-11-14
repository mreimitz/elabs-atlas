-- DG-210: comment and collaboration notifications. The inbox (schema 27)
-- gains the comment, take-over and review events beside the three part
-- events. A part event keeps its part document and publication; the new
-- events leave them NULL and name the thread (`thread_id`, comment events),
-- the entry that caused it (`comment_id`), the proposal (`proposal_id`,
-- review events) and the person who acted (`actor_id`). `burst_count` and
-- `updated_at` hold the burst collapse: a second event of the same kind on
-- the same thread for the same person within 10 minutes of the entry's
-- first one updates that entry instead of adding one.
--
-- asset_watches: one row per person and document they chose to hear about
-- (`watch`) or to stop hearing about (`mute`); no row is the default.
-- notification_settings: per person, the event kinds they switched off.
--
-- Changes no existing row: the part events keep their values and every
-- existing entry gets burst_count 1 and updated_at = created_at.
ALTER TABLE public.notification_entries
  DROP CONSTRAINT notification_entries_event_check,
  ALTER COLUMN part_document_id DROP NOT NULL,
  ALTER COLUMN publication_id DROP NOT NULL,
  ADD COLUMN thread_id uuid REFERENCES public.comment_threads(id) ON DELETE CASCADE,
  ADD COLUMN comment_id uuid REFERENCES public.comment_entries(id) ON DELETE SET NULL,
  ADD COLUMN proposal_id uuid REFERENCES public.proposals(id),
  ADD COLUMN actor_id uuid REFERENCES public.subjects(id),
  ADD COLUMN burst_count integer NOT NULL DEFAULT 1 CHECK (burst_count BETWEEN 1 AND 1000000),
  ADD COLUMN updated_at timestamptz;
UPDATE public.notification_entries SET updated_at = created_at;
ALTER TABLE public.notification_entries
  ALTER COLUMN updated_at SET NOT NULL,
  ALTER COLUMN updated_at SET DEFAULT clock_timestamp(),
  ADD CONSTRAINT notification_entries_event_check CHECK (event IN (
    'part-republished','part-withdrawn','override-source-changed',
    'comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened',
    'lock-takeover-request','review-requested','review-decided')),
  ADD CONSTRAINT notification_entries_event_shape CHECK (CASE
    WHEN event IN ('part-republished','part-withdrawn','override-source-changed')
      THEN part_document_id IS NOT NULL AND publication_id IS NOT NULL
        AND thread_id IS NULL AND proposal_id IS NULL
    WHEN event IN ('comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened')
      THEN thread_id IS NOT NULL AND actor_id IS NOT NULL
        AND part_document_id IS NULL AND publication_id IS NULL AND proposal_id IS NULL
    WHEN event = 'lock-takeover-request'
      THEN actor_id IS NOT NULL AND part_document_id IS NULL AND publication_id IS NULL
        AND thread_id IS NULL AND proposal_id IS NULL
    ELSE proposal_id IS NOT NULL AND actor_id IS NOT NULL
      AND part_document_id IS NULL AND publication_id IS NULL AND thread_id IS NULL
  END),
  ADD CONSTRAINT notification_entries_actor_not_recipient CHECK (actor_id IS NULL OR actor_id <> recipient_id);
-- The burst lookup: one person's latest entry of a kind on a thread.
CREATE INDEX notification_entries_burst
  ON public.notification_entries(recipient_id, thread_id, event, created_at DESC)
  WHERE thread_id IS NOT NULL;
CREATE TABLE public.asset_watches (
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  state text NOT NULL CHECK (state IN ('watch','mute')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (document_id, subject_id)
);
CREATE INDEX asset_watches_subject ON public.asset_watches(subject_id);
REVOKE ALL ON public.asset_watches FROM PUBLIC;
CREATE TABLE public.notification_settings (
  subject_id uuid PRIMARY KEY REFERENCES public.subjects(id),
  off_events text[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(off_events) <= 8 AND off_events <@ ARRAY[
      'comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened',
      'lock-takeover-request','review-requested','review-decided']::text[]),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.notification_settings FROM PUBLIC;
