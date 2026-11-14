-- Template versions (DG-228 D5 phase 1, RS-18 P26 and P38, amendment S23):
-- the records the template pin, the template inbox events and the template
-- proposal review need. Additive: three new tables and two new inbox events;
-- no existing row changes and migrations 001-078 keep their checksums.
--
-- `story_publication_templates`: for an approved story publication, the
-- brand template publication its own source resolved at approval (the
-- template document, that publication, the template's manifest name and
-- version, and whether the story pinned that version with `template-version`
-- or followed the latest). Written by the approval in the publication's own
-- transaction (sealed like the other publication children) and immutable
-- afterwards, so the as-approved view resolves the recorded publication and
-- a later template publication changes only the live view. A publication
-- approved before this migration has no row; its reads keep resolving the
-- template as before. The story-level template (opening and ending page)
-- follows the brand template and is not recorded (lead default, DG-228).
CREATE TABLE public.story_publication_templates (
  publication_id uuid PRIMARY KEY,
  document_id uuid NOT NULL,
  template_document_id uuid NOT NULL,
  template_publication_id uuid NOT NULL,
  template_name text NOT NULL CHECK (template_name ~ '^[a-z][a-z0-9-]{0,63}$'),
  template_version text NOT NULL CHECK (
    length(template_version) BETWEEN 5 AND 64
    AND template_version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$'),
  pinned boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (document_id <> template_document_id),
  FOREIGN KEY (document_id, publication_id) REFERENCES public.publications(document_id, id),
  FOREIGN KEY (template_document_id, template_publication_id) REFERENCES public.publications(document_id, id)
);
CREATE INDEX story_publication_templates_template ON public.story_publication_templates(template_publication_id);
CREATE TRIGGER sealed_template BEFORE INSERT ON public.story_publication_templates FOR EACH ROW EXECUTE FUNCTION public.seal_publication_child();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.story_publication_templates FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.story_publication_templates FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.story_publication_templates FROM PUBLIC;

-- `template_migration_diagnostics`: for a template publication that is a
-- major step, one row per story that followed the template then (no
-- `template-version` pin) and was examined: the story head revision compiled
-- against the new version, whether it was valid, how many diagnostics it had
-- (`diagnostic_total`) and the first at most 100 of them (`diagnostics`, a
-- JSON array of objects, each naming its slide; the services group them per
-- slide). The services keep the 500-story cap of story-templates.mjs.
-- Append-only: a row is never changed or removed. No foreign key names the
-- story document itself (as for notification_entries, 027); its revision is
-- an immutable row.
CREATE TABLE public.template_migration_diagnostics (
  publication_id uuid NOT NULL,
  template_document_id uuid NOT NULL,
  document_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  valid boolean NOT NULL,
  diagnostic_total integer NOT NULL CHECK (diagnostic_total BETWEEN 0 AND 1000000),
  diagnostics jsonb NOT NULL CHECK (
    jsonb_typeof(diagnostics) = 'array'
    AND jsonb_array_length(diagnostics) <= 100
    AND octet_length(diagnostics::text) <= 262144
    AND NOT jsonb_path_exists(diagnostics, '$[*] ? (@.type() != "object")')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (publication_id, document_id),
  CHECK (document_id <> template_document_id),
  -- Guarded so a value that is no array fails the diagnostics check (23514)
  -- whatever order PostgreSQL evaluates the checks in.
  CHECK (jsonb_typeof(diagnostics) <> 'array' OR diagnostic_total >= jsonb_array_length(diagnostics)),
  FOREIGN KEY (template_document_id, publication_id) REFERENCES public.publications(document_id, id),
  FOREIGN KEY (document_id, revision_id) REFERENCES public.revisions(document_id, id)
);
CREATE INDEX template_migration_diagnostics_story ON public.template_migration_diagnostics(document_id, created_at DESC);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.template_migration_diagnostics FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.template_migration_diagnostics FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.template_migration_diagnostics FROM PUBLIC;

-- `template_review_stories`: the stories a template proposal's author chose
-- (at most 5, in order) for the proposal review under the current and the
-- proposed version (P38; lead default: without a choice the review shows the
-- 5 newest following stories the reviewer may read). Set once per proposal,
-- never changed. The story is checked readable again at every read.
CREATE TABLE public.template_review_stories (
  proposal_id uuid NOT NULL REFERENCES public.proposals(id),
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 4),
  document_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (proposal_id, position),
  UNIQUE (proposal_id, document_id)
);
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.template_review_stories FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.template_review_stories FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();
REVOKE ALL ON public.template_review_stories FROM PUBLIC;

-- Two inbox events with the part shape of 027 (the part columns name the
-- template document and the template publication; `document_id` names the
-- story): `template-published`, a new version of the template a story follows
-- or pins (one entry per story owner and story, minor and patch steps, and
-- major steps for pinned stories), and `template-migration`, a major version
-- the story followed (its diagnostics are the matching
-- template_migration_diagnostics row). Both are rechecked at read. Every
-- other event keeps its shape; `feedback-fixed` keeps its own (067).
ALTER TABLE public.notification_entries
  DROP CONSTRAINT notification_entries_event_check,
  DROP CONSTRAINT notification_entries_event_shape,
  ADD CONSTRAINT notification_entries_event_check CHECK (event IN (
    'part-republished','part-withdrawn','override-source-changed',
    'comment-new','comment-reply','comment-mention','comment-resolved','comment-reopened',
    'lock-takeover-request','review-requested','review-decided',
    'project-stage','project-application','project-application-approved',
    'project-application-declined','project-release','owner-handover',
    'feedback-fixed','template-published','template-migration')),
  ADD CONSTRAINT notification_entries_event_shape CHECK (CASE
    WHEN event IN ('part-republished','part-withdrawn','override-source-changed',
                   'template-published','template-migration')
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
-- One template entry per person, story, template publication and event: a
-- retried or replayed fan-out adds nothing.
CREATE UNIQUE INDEX notification_entries_template
  ON public.notification_entries(recipient_id, document_id, publication_id, event)
  WHERE event IN ('template-published','template-migration');
