-- Feedback fixes announced (DG-309). A release note names the feedback it
-- fixed (src/settings/release-notes.ts `fixedFeedback`); the first start of
-- that release marks those rows fixed and tells each submitter in the inbox,
-- and an administrator may later email each submitter once.
--
-- `feedback` gains `fixed_in_version` (the ATLAS_RELEASE_VERSION that fixed
-- it) and `fixed_at` (when that release first started), set once together,
-- never changed afterwards; `fix_emailed_at`/`fix_emailed_by` record the fix
-- notice email (the administrator whose mailbox sent it), so a row is
-- emailed at most once.
--
-- `notification_entries` gains the `feedback-fixed` event: one entry per
-- submitter and release, naming the release (`release_version`) and no
-- document (`document_id` becomes nullable for this event only; every
-- earlier event still requires it). The entry's items are read back from
-- `feedback` at read time.
--
-- Existing rows are unchanged: the new columns are NULL, every existing
-- notification names a document, and migrations 001-066 keep their
-- checksums.
ALTER TABLE public.feedback
  ADD COLUMN fixed_in_version text CHECK (fixed_in_version ~ '^[a-zA-Z0-9._+-]{1,128}$'),
  ADD COLUMN fixed_at timestamptz,
  ADD COLUMN fix_emailed_at timestamptz,
  ADD COLUMN fix_emailed_by uuid REFERENCES public.subjects(id),
  ADD CONSTRAINT feedback_fixed_pair CHECK ((fixed_in_version IS NULL) = (fixed_at IS NULL)),
  ADD CONSTRAINT feedback_fix_emailed_pair CHECK ((fix_emailed_at IS NULL) = (fix_emailed_by IS NULL)),
  ADD CONSTRAINT feedback_fix_emailed_fixed CHECK (fix_emailed_at IS NULL OR fixed_in_version IS NOT NULL);
CREATE INDEX feedback_fixed ON public.feedback(tenant_id, submitter_id, fixed_in_version) WHERE fixed_in_version IS NOT NULL;
CREATE INDEX feedback_fix_pending ON public.feedback(tenant_id, fixed_in_version) WHERE fixed_in_version IS NOT NULL AND fix_emailed_at IS NULL;

ALTER TABLE public.notification_entries
  ADD COLUMN release_version text CHECK (release_version ~ '^[a-zA-Z0-9._+-]{1,128}$'),
  ALTER COLUMN document_id DROP NOT NULL,
  DROP CONSTRAINT notification_entries_event_check,
  DROP CONSTRAINT notification_entries_event_shape,
  ADD CONSTRAINT notification_entries_event_check CHECK (event IN (
    'part-republished','part-withdrawn','override-source-changed',
    'comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened',
    'lock-takeover-request','review-requested','review-decided',
    'project-stage','project-application','project-application-approved',
    'project-application-declined','project-release','owner-handover',
    'feedback-fixed')),
  ADD CONSTRAINT notification_entries_release_shape CHECK (
    (event = 'feedback-fixed') = (document_id IS NULL)
    AND (event = 'feedback-fixed') = (release_version IS NOT NULL)),
  ADD CONSTRAINT notification_entries_event_shape CHECK (CASE
    WHEN event IN ('part-republished','part-withdrawn','override-source-changed')
      THEN part_document_id IS NOT NULL AND publication_id IS NOT NULL
        AND thread_id IS NULL AND proposal_id IS NULL AND application_id IS NULL
    WHEN event IN ('comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened')
      THEN thread_id IS NOT NULL AND actor_id IS NOT NULL
        AND part_document_id IS NULL AND publication_id IS NULL AND proposal_id IS NULL
        AND application_id IS NULL
    WHEN event IN ('lock-takeover-request','owner-handover')
      THEN actor_id IS NOT NULL AND part_document_id IS NULL AND publication_id IS NULL
        AND thread_id IS NULL AND proposal_id IS NULL AND application_id IS NULL
    WHEN event = 'project-stage'
      THEN actor_id IS NOT NULL AND publication_id IS NOT NULL
        AND part_document_id IS NULL AND thread_id IS NULL AND proposal_id IS NULL
        AND application_id IS NULL
    WHEN event IN ('project-application','project-application-approved','project-application-declined')
      THEN actor_id IS NOT NULL AND application_id IS NOT NULL
        AND part_document_id IS NULL AND publication_id IS NULL
        AND thread_id IS NULL AND proposal_id IS NULL
    WHEN event = 'project-release'
      THEN actor_id IS NOT NULL AND part_document_id IS NOT NULL AND publication_id IS NOT NULL
        AND thread_id IS NULL AND proposal_id IS NULL AND application_id IS NULL
    WHEN event = 'feedback-fixed'
      THEN actor_id IS NULL AND part_document_id IS NULL AND publication_id IS NULL
        AND thread_id IS NULL AND proposal_id IS NULL AND application_id IS NULL
    ELSE proposal_id IS NOT NULL AND actor_id IS NOT NULL
      AND part_document_id IS NULL AND publication_id IS NULL AND thread_id IS NULL
      AND application_id IS NULL
  END);
-- One entry per person and release: a second start of the same release, or
-- two replicas starting together, add nothing.
CREATE UNIQUE INDEX notification_entries_feedback_fixed
  ON public.notification_entries(recipient_id, release_version)
  WHERE event = 'feedback-fixed';
