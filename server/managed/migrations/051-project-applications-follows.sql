-- DG-262 (RS-23 contract §4, §5): applications to contribute to a project,
-- follows, and the project inbox events beside DG-261's `project-stage`.
--
-- project_applications: one row per application, kept after its decision
-- (history). At most one `open` row per project and applicant (partial
-- unique index). A row leaves `open` once, to `approved`, `declined` or
-- `withdrawn`; the runtime updates only status, decided_by, decided_at and
-- comment (column grants), always `WHERE status='open'`, and the checks
-- below hold a decided row's decider and time, and an open row's lack of
-- them. `note` is the applicant's text, `comment` the decider's (a decline's
-- reason), each at most 1,000 characters.
--
-- project_follows: one row per person following a project. A project's
-- members (its owner and contributors) follow it implicitly and are not
-- stored here; the follower count is the union.
--
-- notification_entries gains `application_id` and four events:
-- `project-application` (to the owner and co-owners: the application,
-- actionable in the inbox), `project-application-approved` and
-- `project-application-declined` (to the applicant), each naming its
-- application and the person who acted; and `project-release` (a new
-- publication of the project's releases document, to the followers and
-- members except the publisher): the project (`document_id`), the releases
-- document (`part_document_id`) and its publication (`publication_id`,
-- under 027's composite key of the two), and the publisher.
--
-- Additive: the event check gains the four events and the shape check their
-- branches; every existing branch also requires `application_id IS NULL`,
-- which every existing row satisfies (the column is new), so migrations
-- 001-049 keep their checksums and no existing row changes.
--
-- Keys: the document, subject and application keys take share locks on
-- those rows. A save holds its document FOR UPDATE and the administration
-- aggregate its subjects FOR UPDATE; an application or follow insert waits
-- for them (or they for it), and neither locks a row the other holds next,
-- so this is a wait, not a deadlock.
CREATE TABLE public.project_applications (
  id uuid PRIMARY KEY,
  project_document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  applicant_subject_id uuid NOT NULL REFERENCES public.subjects(id),
  note text NOT NULL CHECK (length(note) <= 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','declined','withdrawn')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid REFERENCES public.subjects(id),
  decided_at timestamptz,
  comment text CHECK (comment IS NULL OR length(comment) <= 1000),
  CHECK ((status = 'open') = (decided_by IS NULL)),
  CHECK ((status = 'open') = (decided_at IS NULL)),
  CHECK (status <> 'open' OR comment IS NULL)
);
CREATE UNIQUE INDEX project_applications_one_open
  ON public.project_applications(project_document_id, applicant_subject_id)
  WHERE status = 'open';
CREATE INDEX project_applications_project
  ON public.project_applications(project_document_id, created_at DESC, id DESC);
CREATE INDEX project_applications_applicant
  ON public.project_applications(applicant_subject_id, created_at DESC);
REVOKE ALL ON public.project_applications FROM PUBLIC;

CREATE TABLE public.project_follows (
  project_document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_document_id, subject_id)
);
CREATE INDEX project_follows_subject ON public.project_follows(subject_id, project_document_id);
REVOKE ALL ON public.project_follows FROM PUBLIC;

ALTER TABLE public.notification_entries
  ADD COLUMN application_id uuid REFERENCES public.project_applications(id) ON DELETE CASCADE,
  DROP CONSTRAINT notification_entries_event_check,
  DROP CONSTRAINT notification_entries_event_shape,
  ADD CONSTRAINT notification_entries_event_check CHECK (event IN (
    'part-republished','part-withdrawn','override-source-changed',
    'comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened',
    'lock-takeover-request','review-requested','review-decided',
    'project-stage','project-application','project-application-approved',
    'project-application-declined','project-release')),
  ADD CONSTRAINT notification_entries_event_shape CHECK (CASE
    WHEN event IN ('part-republished','part-withdrawn','override-source-changed')
      THEN part_document_id IS NOT NULL AND publication_id IS NOT NULL
        AND thread_id IS NULL AND proposal_id IS NULL AND application_id IS NULL
    WHEN event IN ('comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened')
      THEN thread_id IS NOT NULL AND actor_id IS NOT NULL
        AND part_document_id IS NULL AND publication_id IS NULL AND proposal_id IS NULL
        AND application_id IS NULL
    WHEN event = 'lock-takeover-request'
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
