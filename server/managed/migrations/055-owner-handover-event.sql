-- Owner handover notification (DG-276). A shared document's owner, or a
-- manager of its folder, may hand it to another person; the new owner gets an
-- inbox entry `owner-handover` naming who acted, shaped like
-- `lock-takeover-request` (an actor and the document, nothing else). This only
-- widens the event check and the event shape of 051; every other check,
-- trigger and existing row is unchanged, and checksums 001-054 are unchanged.
ALTER TABLE public.notification_entries
  DROP CONSTRAINT notification_entries_event_check,
  DROP CONSTRAINT notification_entries_event_shape,
  ADD CONSTRAINT notification_entries_event_check CHECK (event IN (
    'part-republished','part-withdrawn','override-source-changed',
    'comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened',
    'lock-takeover-request','review-requested','review-decided',
    'project-stage','project-application','project-application-approved',
    'project-application-declined','project-release','owner-handover')),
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
    ELSE proposal_id IS NOT NULL AND actor_id IS NOT NULL
      AND part_document_id IS NULL AND publication_id IS NULL AND thread_id IS NULL
      AND application_id IS NULL
  END);
