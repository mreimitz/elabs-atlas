-- rollback: add-only
-- Workbooks (DG-587; RS-45 contract, sections 3.2 and 4.1): additive.
--
-- The kind 'workbook' is admitted where 'table' is. A table can now belong to
-- a workbook, document, story or whiteboard, as a chart can to the last three
-- (136): the same column, the same comparison at commit, one level. A chart
-- still never belongs to a workbook.
--
-- One difference: a table may go to the Trash alone, while its parent stays
-- (documents.trashed_alone). It keeps its parent's folder, owner and
-- visibility there, so it can come back. An owned chart still cannot.
--
-- One new way in: a table of the library may enter a workbook that was made in
-- the same transaction ("Add a table beside it" makes the workbook around it).
-- No other document ever gets a parent after it was made, and none changes
-- parents.
--
-- documents.position orders the tables of one parent; null for everything
-- that has no parent. Readers order by (position, id).
--
-- guard_document_published_as() (148) lets a table that belongs to a document
-- be published as the table of its other version, as a chart is.
-- search_text_closure() (153) passes a workbook as it passes a table: neither
-- names another revision.
--
-- Older code keeps working: it never writes a workbook, an owned table or a
-- position, and what it does to a parent alone is refused by the check, never
-- half done. Checksums 001-172 are unchanged.
LOCK TABLE public.documents, public.proposal_display_metadata, public.publication_display_metadata, public.reference_edges IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.documents
  DROP CONSTRAINT documents_kind_check,
  ADD CONSTRAINT documents_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table','workbook'));
ALTER TABLE public.proposal_display_metadata
  DROP CONSTRAINT proposal_display_metadata_submitted_kind_check,
  ADD CONSTRAINT proposal_display_metadata_submitted_kind_check CHECK (submitted_kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table','workbook'));
ALTER TABLE public.publication_display_metadata
  DROP CONSTRAINT publication_display_metadata_kind_check,
  ADD CONSTRAINT publication_display_metadata_kind_check CHECK (kind IN ('diagram','component','catalog-entry','doc','image','story','story-template','project','product','theme','document-design','whiteboard','chart','design-package','table','workbook'));
ALTER TABLE public.reference_edges
  DROP CONSTRAINT reference_edges_kind_check,
  ADD CONSTRAINT reference_edges_kind_check CHECK (kind IN ('diagram','doc','image','project','story','product','whiteboard','chart','catalog-entry','story-template','theme','document-design','design-package','table','workbook'));

ALTER TABLE public.documents
  ADD COLUMN position integer,
  ADD COLUMN trashed_alone boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT document_parent_shape,
  ADD CONSTRAINT document_parent_shape CHECK(parent_document_id IS NULL OR (kind IN ('chart','table') AND parent_document_id<>id)),
  ADD CONSTRAINT document_position_shape CHECK(position IS NULL OR (parent_document_id IS NOT NULL AND position BETWEEN 0 AND 1000000)),
  ADD CONSTRAINT document_trashed_alone_shape CHECK(NOT trashed_alone OR (kind='table' AND parent_document_id IS NOT NULL AND deleted_at IS NOT NULL AND deleted_with_folder_id IS NULL));

CREATE OR REPLACE FUNCTION public.guard_document_parent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='UPDATE' AND NEW.parent_document_id IS NOT DISTINCT FROM OLD.parent_document_id THEN RETURN NEW; END IF;
 IF NEW.parent_document_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NOT (OLD.parent_document_id IS NULL AND NEW.kind='table' AND EXISTS(SELECT 1 FROM public.documents w WHERE w.id=NEW.parent_document_id AND w.kind='workbook' AND w.creation_xid=pg_current_xact_id())) THEN
  RAISE EXCEPTION 'document parent is set at creation' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM public.documents WHERE id=NEW.parent_document_id FOR SHARE;
 IF NOT EXISTS(SELECT 1 FROM public.documents p WHERE p.id=NEW.parent_document_id AND (p.kind IN ('doc','story','whiteboard') OR (p.kind='workbook' AND NEW.kind='table')) AND p.deleted_at IS NULL) THEN RAISE EXCEPTION 'document parent invalid' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
-- 136's comparison; a table trashed alone is compared in place, owner and
-- visibility only.
CREATE OR REPLACE FUNCTION public.check_document_parent() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.documents c JOIN public.documents p ON p.id=c.parent_document_id
  WHERE (c.id=NEW.id OR c.parent_document_id=NEW.id)
   AND (c.folder_id<>p.folder_id OR c.owner_id<>p.owner_id OR c.visibility<>p.visibility
    OR (NOT c.trashed_alone AND ((c.deleted_at IS NULL)<>(p.deleted_at IS NULL)
     OR c.deleted_with_folder_id IS DISTINCT FROM p.deleted_with_folder_id)))) THEN
  RAISE EXCEPTION 'owned document differs from its parent' USING ERRCODE='23514';
 END IF;
 RETURN NULL; END $$;
DROP TRIGGER document_parent_agrees ON public.documents;
CREATE CONSTRAINT TRIGGER document_parent_agrees AFTER INSERT OR UPDATE OF folder_id,owner_id,visibility,deleted_at,deleted_with_folder_id,parent_document_id,trashed_alone ON public.documents DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('chart','table','doc','story','whiteboard','workbook')) EXECUTE FUNCTION public.check_document_parent();

-- 148's function with a table beside the chart, never one for the other.
CREATE OR REPLACE FUNCTION public.guard_document_published_as() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.published_as IS NOT NULL THEN RAISE EXCEPTION 'publication link written by approval only' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.published_as IS NOT DISTINCT FROM OLD.published_as THEN RETURN NEW; END IF;
 IF OLD.published_as IS NOT NULL OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=NEW.id)
  OR (NOT (NEW.visibility='shared' AND EXISTS(SELECT 1 FROM public.proposals p JOIN public.publications pub ON pub.proposal_id=p.id AND pub.document_id=p.created_document_id WHERE p.submitted_document_id=NEW.id AND p.created_document_id=NEW.published_as AND p.status='approved'))
   AND NOT (NEW.visibility IN ('shared','private') AND EXISTS(SELECT 1 FROM public.folder_publication_items i JOIN public.folder_publications f ON f.id=i.folder_publication_id WHERE i.source_document_id=NEW.id AND i.public_document_id=NEW.published_as AND i.action='create' AND (f.status='approved' OR (f.status='publishing' AND i.position<f.published_count)) AND EXISTS(SELECT 1 FROM public.publications pub WHERE pub.document_id=i.public_document_id)))
   AND NOT (NEW.parent_document_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.documents c JOIN public.documents p ON p.id=NEW.parent_document_id WHERE c.id=NEW.published_as AND c.kind IN ('chart','table') AND c.kind=NEW.kind AND c.visibility='shared'
    AND (c.publication_id IS NOT NULL OR (EXISTS(SELECT 1 FROM public.chart_conversions m WHERE m.chart_id=NEW.id AND m.document_id=p.id) AND EXISTS(SELECT 1 FROM public.chart_conversions m WHERE m.chart_id=c.id AND m.document_id=c.parent_document_id)))
    AND c.parent_document_id IS NOT NULL AND c.parent_document_id<>p.id AND (c.parent_document_id=p.published_as OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=p.id AND o.source_document_id=c.parent_document_id))))) THEN
  RAISE EXCEPTION 'publication link written once by approval' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.guard_document_published_as() FROM PUBLIC;

-- 153's function with 'workbook' among the passed kinds. A search row of
-- such a kind stored with a closure deeper than its own revision is computed
-- anew below, as 153 did.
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
            AND wd.kind IN ('image', 'story-template', 'theme', 'document-design', 'whiteboard', 'chart', 'design-package', 'table', 'workbook')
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

UPDATE public.document_search_text s SET closure_revision_id = NULL
  FROM public.documents d
 WHERE d.id = s.document_id AND s.closure_depth > 1
   AND d.kind IN ('image', 'story-template', 'theme', 'document-design', 'whiteboard', 'chart', 'design-package', 'table', 'workbook');

-- The nightly backup records the order of a workbook's tables. The same column
-- is in infra/azure/sql/30-backup-role.sql; a database without the
-- atlas_backup role skips it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='atlas_backup') THEN
  GRANT SELECT (position) ON public.documents TO atlas_backup;
 END IF;
END $$;
