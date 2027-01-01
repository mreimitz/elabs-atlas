-- rollback: add-only
-- Forms (DG-590; RS-45 contract, sections 3.3 and 4.2): additive.
--
-- The kind 'form' is admitted where 'workbook' is (173). A form never belongs
-- to another document and holds none. search_text_closure() (173) passes a
-- form as it passes a table: its revisions pin nothing. No form exists yet, so
-- no search row is worked out again.
--
-- published_forms: a form as it was sent out, which is all an answer is checked
--   against and all a respondent is shown. At most one row a form, written when
--   the form is published or sent to chosen people (DG-590 slice 590-C; until
--   then nothing writes it) and read by server/managed/published-forms.mjs.
-- form_id: the document people open, and the form its answers name
--   (form_answers.form_id, 179). The row goes with the document when the Trash
--   is purged.
-- publication_id: the publication the form went out with; null when it went to
--   the people named on the form. No foreign key: it is evidence for the right
--   to answer, compared with the form's own current publication on every call.
-- table_id: the table's document when the form was published. No foreign key:
--   a form whose table was purged stays and takes no answers, and the purge of
--   the table is not held back.
-- form, questions, fixed_names: the source as plain data, the questions as
--   published, and for a link question with fixed names the names one may pick
--   with the rows they mean. The row ids, like the table, never leave the server.
-- closed: the owner's "Close form", which is not in the source.
--
-- It holds no answer and nobody's name or id as a respondent. A row says
-- nothing of who published it; the audit does.
--
-- Older code keeps working: it never writes a form and never reads this table.
LOCK TABLE public.documents, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  DROP CONSTRAINT documents_kind_check,
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table','workbook','form'));
ALTER TABLE public.proposal_display_metadata
  DROP CONSTRAINT proposal_display_metadata_submitted_kind_check,
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table','workbook','form'));
ALTER TABLE public.publication_display_metadata
  DROP CONSTRAINT publication_display_metadata_kind_check,
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table','workbook','form'));
ALTER TABLE public.reference_edges
  DROP CONSTRAINT reference_edges_kind_check,
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product','whiteboard','chart','catalog-entry','story-template','theme','document-design','design-package','table','workbook','form'));

CREATE OR REPLACE FUNCTION public.search_text_closure() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  root_document uuid;
  root_valid boolean;
  steps bigint;
BEGIN
  NEW.closure_revision_id := NEW.revision_id;
  NEW.closure_denied := false;
  NEW.closure_depth := 0;
  NEW.closure_nodes := 0;
  NEW.closure_bytes := 0;
  NEW.closure_documents := '{}';
  NEW.closure_revisions := '{}';
  NEW.closure_targets := '{}';
  NEW.closure_sources := '{}';
  SELECT r.document_id, r.valid INTO root_document, root_valid
    FROM public.revisions r WHERE r.id = NEW.revision_id;
  -- The revision is a foreign key: only a row loaded without triggers
  -- lacks it, and the policy step denies such a row.
  IF root_document IS NULL THEN RETURN NEW; END IF;
  WITH RECURSIVE walk(document_id, revision_id, publication_id, target_id, depth, bad, passed) AS (
    SELECT root_document, NEW.revision_id,
           CASE WHEN NEW.source = 'publication' THEN NEW.publication_id END,
           CASE WHEN NEW.source = 'publication' THEN NEW.document_id END,
           0,
           NEW.source = 'publication' AND NOT root_valid,
           false
    UNION
    SELECT e.document_id, e.revision_id, e.publication_id, e.target_id, w.depth + 1,
           e.bad OR er.id IS NULL OR e.revision_id = w.revision_id
             OR (e.publication_id IS NOT NULL AND NOT er.valid),
           e.passed
    FROM walk w
    JOIN public.documents wd ON wd.id = w.document_id
    CROSS JOIN LATERAL (
      SELECT s.document_id, s.revision_id, s.publication_id, s.target_id, false AS bad, s.passed
      FROM public.copy_origins o
      CROSS JOIN LATERAL (
        WITH RECURSIVE run AS (
          SELECT p.id, p.document_id, p.revision_document_id, p.revision_id, p.proposal_id,
                 p.author_id, n.source_publication_id AS next_id, 1 AS n
          FROM public.publications p
          LEFT JOIN public.copy_origins n
            ON n.document_id = p.revision_document_id AND n.source_document_id = p.document_id
          WHERE p.id = o.source_publication_id
          UNION ALL
          SELECT p.id, p.document_id, p.revision_document_id, p.revision_id, p.proposal_id,
                 p.author_id, n.source_publication_id, run.n + 1
          FROM run
          JOIN public.publications p ON p.id = run.next_id AND p.document_id = run.document_id
          LEFT JOIN public.copy_origins n
            ON n.document_id = p.revision_document_id AND n.source_document_id = p.document_id
          WHERE run.n < 10000
            AND wd.kind IN ('image', 'story-template', 'theme', 'document-design', 'whiteboard', 'chart', 'design-package', 'table', 'workbook', 'form')
        ),
        -- The release the walk goes on at: the first, when every release
        -- before it in the walk is proven; else the source itself.
        goes AS (
          SELECT CASE WHEN (array_agg(run.next_id ORDER BY run.n DESC))[1] IS NULL
                   AND coalesce(bool_and(coalesce(
                     v.valid AND v.actor_id = run.author_id
                     AND v.review_base_publication_id IS NOT DISTINCT FROM q.expected_publication_id
                     AND d.visibility = 'private' AND d.kind = t.kind
                     AND d.parent_document_id IS NULL
                     AND EXISTS (SELECT 1 FROM public.revisions f
                                  WHERE f.document_id = d.id AND f.parent_revision_id IS NULL
                                    AND f.actor_id = q.author_id)
                     AND q.status = 'approved' AND q.author_id = run.author_id
                     AND q.target_document_id = run.document_id
                     AND q.submitted_document_id = run.revision_document_id
                     AND q.submitted_revision_id = run.revision_id
                     AND q.approved_revision_id IS NULL
                     AND q.expected_publication_id IS DISTINCT FROM run.id
                     AND (q.expected_publication_id IS NULL
                          OR EXISTS (SELECT 1 FROM public.publications b
                                      WHERE b.id = q.expected_publication_id
                                        AND b.document_id = run.document_id))
                     AND NOT EXISTS (SELECT 1 FROM public.revision_dependencies x
                                      WHERE x.revision_id = run.revision_id)
                     AND NOT EXISTS (SELECT 1 FROM public.revision_catalog_snapshots x
                                      WHERE x.revision_id = run.revision_id),
                     false)) FILTER (WHERE run.next_id IS NOT NULL), true)
                 THEN max(run.n) ELSE 1 END AS n
          FROM run
          LEFT JOIN public.documents t ON t.id = run.document_id
          LEFT JOIN public.documents d ON d.id = run.revision_document_id
          LEFT JOIN public.revisions v
            ON v.id = run.revision_id AND v.document_id = run.revision_document_id
          LEFT JOIN public.proposals q ON q.id = run.proposal_id
        )
        SELECT run.revision_document_id AS document_id, run.revision_id,
               run.id AS publication_id, run.document_id AS target_id,
               run.n < goes.n AS passed
        FROM run CROSS JOIN goes WHERE run.n <= goes.n
      ) s
      WHERE o.document_id = w.document_id
      UNION ALL
      SELECT rd.document_id, rd.dependency_revision_id, rd.source_publication_id,
             rd.source_target_document_id,
             rd.kind <> 'diagram' OR rd.hash_meaning <> 'yaml-bytes'
               OR x.kind NOT IN ('diagram', 'component')
               OR (rd.source_publication_id IS NOT NULL AND t.kind IS DISTINCT FROM x.kind),
             false
      FROM public.revision_dependencies rd
      JOIN public.documents x ON x.id = rd.document_id
      LEFT JOIN public.documents t ON t.id = rd.source_target_document_id
      WHERE rd.revision_id = w.revision_id
        AND wd.kind NOT IN ('doc', 'story', 'project', 'product')
      UNION ALL
      SELECT cs.document_id, cs.source_revision_id, cs.source_publication_id,
             cs.source_target_document_id,
             x.kind <> 'catalog-entry'
               OR (cs.source_publication_id IS NOT NULL AND t.kind IS DISTINCT FROM x.kind),
             false
      FROM public.revision_catalog_sources cs
      JOIN public.documents x ON x.id = cs.document_id
      LEFT JOIN public.documents t ON t.id = cs.source_target_document_id
      WHERE cs.revision_id = w.revision_id
    ) e
    LEFT JOIN public.revisions er ON er.id = e.revision_id
    WHERE w.depth < 129 AND NOT w.bad AND NOT w.passed
  ),
  bounded AS MATERIALIZED (SELECT * FROM walk LIMIT 200001),
  nodes AS MATERIALIZED (
    SELECT DISTINCT document_id, revision_id, publication_id, target_id FROM bounded
    WHERE NOT passed
  ),
  revs AS MATERIALIZED (SELECT DISTINCT document_id, revision_id FROM nodes)
  SELECT
    (SELECT count(*) FROM bounded),
    (SELECT coalesce(bool_or(bad), false) FROM bounded)
      OR EXISTS (
        SELECT 1 FROM revs v JOIN public.documents vd ON vd.id = v.document_id
        JOIN public.revision_dependencies rd ON rd.revision_id = v.revision_id
        WHERE vd.kind IN ('doc', 'story', 'project', 'product')
          AND (rd.kind NOT IN ('diagram', 'doc', 'image', 'project', 'story', 'product', 'chart', 'whiteboard')
               OR rd.hash_meaning <> 'yaml-bytes')),
    (SELECT max(depth) FROM bounded),
    greatest(
      (SELECT count(*) FROM nodes),
      (SELECT coalesce(max(n), 0) FROM (
         SELECT count(*) AS n FROM revs v JOIN public.revision_dependencies rd
           ON rd.revision_id = v.revision_id GROUP BY v.revision_id) a),
      (SELECT coalesce(max(n), 0) FROM (
         SELECT count(*) AS n FROM revs v JOIN public.revision_assets l
           ON l.revision_id = v.revision_id GROUP BY v.revision_id) a)),
    (SELECT coalesce(sum(octet_length(r.source_bytes)), 0)
       FROM nodes k JOIN public.revisions r ON r.id = k.revision_id)
      + (SELECT coalesce(sum(octet_length(s.canonical_metadata)
                             + octet_length(canonical_catalog_json(s.requested_references))), 0)
           FROM revs v JOIN public.revision_catalog_snapshots s ON s.revision_id = v.revision_id)
      + (SELECT coalesce(sum(a.byte_length), 0) FROM public.asset_objects a
           WHERE a.id IN (SELECT l.asset_id FROM revs v JOIN public.revision_assets l
                            ON l.revision_id = v.revision_id)),
    (SELECT coalesce(array_agg(document_id ORDER BY document_id, revision_id), '{}')
       FROM (SELECT DISTINCT document_id, revision_id FROM bounded
             WHERE depth > 0 AND publication_id IS NULL) a),
    (SELECT coalesce(array_agg(revision_id ORDER BY document_id, revision_id), '{}')
       FROM (SELECT DISTINCT document_id, revision_id FROM bounded
             WHERE depth > 0 AND publication_id IS NULL) a),
    (SELECT coalesce(array_agg(DISTINCT target_id), '{}') FROM bounded
       WHERE publication_id IS NOT NULL),
    (SELECT coalesce(array_agg(DISTINCT document_id), '{}') FROM bounded
       WHERE publication_id IS NOT NULL AND document_id IS DISTINCT FROM target_id)
  INTO steps, NEW.closure_denied, NEW.closure_depth, NEW.closure_nodes, NEW.closure_bytes,
       NEW.closure_documents, NEW.closure_revisions, NEW.closure_targets, NEW.closure_sources;
  IF steps > 200000 THEN
    NEW.closure_depth := 129;
    NEW.closure_nodes := 2147483647;
    NEW.closure_documents := '{}';
    NEW.closure_revisions := '{}';
    NEW.closure_targets := '{}';
    NEW.closure_sources := '{}';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE public.published_forms (
  form_id uuid PRIMARY KEY REFERENCES public.documents(id) ON DELETE CASCADE,
  publication_id uuid,
  table_id uuid NOT NULL,
  form jsonb NOT NULL CHECK (jsonb_typeof(form) = 'object'),
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
  fixed_names jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fixed_names) = 'object'),
  closed boolean NOT NULL DEFAULT false,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (form_id <> table_id)
);
REVOKE ALL ON TABLE public.published_forms FROM PUBLIC;
