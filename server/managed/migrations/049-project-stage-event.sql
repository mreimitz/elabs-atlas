-- DG-261 (RS-23 contract §5): the `project-stage` inbox event. A stage
-- change of a published project (PUT /api/v1/projects/{id}/stage, which
-- publishes the moved stage in its own transaction) notifies the project's
-- members, except the person who moved it. The entry names the project
-- (`document_id`), the publication the move created (`publication_id`, the
-- inbox reads the stage from it and checks `publication.read` on it) and the
-- mover (`actor_id`); it has no part, thread or proposal. The publication is
-- the project's own, not a part's: `part_document_id` stays NULL, so the
-- composite key of 027 (part_document_id, publication_id) does not apply.
--
-- Additive: the event check gains 'project-stage' and the shape check its one
-- branch; every existing event keeps its exact shape, so every existing row
-- satisfies both unchanged and migrations 001-048 keep their checksums. The
-- switchable events of notification_settings (045) are unchanged: a member
-- cannot switch this event off yet, only mute the project.
--
-- DG-262 adds the other project events (applications, releases) and the
-- followers as recipients.
ALTER TABLE public.notification_entries
  DROP CONSTRAINT notification_entries_event_check,
  DROP CONSTRAINT notification_entries_event_shape,
  ADD CONSTRAINT notification_entries_event_check CHECK (event IN (
    'part-republished','part-withdrawn','override-source-changed',
    'comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened',
    'lock-takeover-request','review-requested','review-decided',
    'project-stage')),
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
    WHEN event = 'project-stage'
      THEN actor_id IS NOT NULL AND publication_id IS NOT NULL
        AND part_document_id IS NULL AND thread_id IS NULL AND proposal_id IS NULL
    ELSE proposal_id IS NOT NULL AND actor_id IS NOT NULL
      AND part_document_id IS NULL AND publication_id IS NULL AND thread_id IS NULL
  END);
