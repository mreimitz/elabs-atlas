-- rollback: add-only
-- Whiteboard scenes (DG-539): a story's `type: whiteboard` scene with
-- `ref: ws/<id>` pins the board's revision as a dependency of kind
-- 'whiteboard', as a chart scene pins a chart's (134). Additive: the two
-- dependency kind checks admit 'whiteboard'; check_dependency_source() and
-- reference_edges_of() of 134 are replaced in place (same names, signatures,
-- owners and privileges) with a 'whiteboard' pin naming an exact revision of
-- a document of kind 'whiteboard'; the two pin triggers of the reference
-- index are recreated with 'whiteboard' in their condition, so a board's
-- used-in reads list the stories that show it (reference_edges already
-- admits the target kind 'whiteboard', migration 135); and
-- search_text_closure() of 139 is replaced in place with 'whiteboard' among
-- the pin kinds a followed kind (a story) may hold, so a story that shows a
-- board stays searchable. The export part check is unchanged: a story's
-- exports record no parts. A board itself still pins nothing. No column is
-- added and no row changes: no whiteboard pin exists before this migration.
-- Older code keeps working: it never writes a 'whiteboard' pin, and its
-- story envelope refuses the scene type.
-- Checksums 001-140 are unchanged.
LOCK TABLE public.revision_dependencies, public.publication_dependencies IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE public.revision_dependencies
  DROP CONSTRAINT revision_dependencies_kind_check,
  ADD CONSTRAINT revision_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project','story','product','chart','whiteboard'));
ALTER TABLE public.publication_dependencies
  DROP CONSTRAINT publication_dependencies_kind_check,
  ADD CONSTRAINT publication_dependencies_kind_check CHECK (kind IN ('diagram','catalog','doc','image','project','story','product','chart','whiteboard'));

-- The exact-source trigger function of 134: a 'whiteboard' pin names an
-- exact revision of a document of kind 'whiteboard'.
CREATE OR REPLACE FUNCTION public.check_dependency_source() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE source_revision uuid; BEGIN
 IF TG_TABLE_NAME='revision_dependencies' THEN source_revision:=NEW.dependency_revision_id; ELSE source_revision:=NEW.revision_id; END IF;
 IF NEW.kind IN('diagram','doc','image','project','story','product','chart','whiteboard') AND NOT EXISTS(SELECT 1 FROM revisions r JOIN documents d ON d.id=r.document_id WHERE r.id=source_revision AND r.document_id=NEW.document_id AND r.content_hash=NEW.content_hash AND NEW.content_hash='sha256:'||encode(sha256(r.source_bytes),'hex') AND NEW.hash_meaning='yaml-bytes' AND ((NEW.kind='diagram' AND d.kind IN('diagram','component')) OR (NEW.kind='doc' AND d.kind='doc') OR (NEW.kind='image' AND d.kind='image') OR (NEW.kind='project' AND d.kind='project') OR (NEW.kind='story' AND d.kind='story') OR (NEW.kind='product' AND d.kind='product') OR (NEW.kind='chart' AND d.kind='chart') OR (NEW.kind='whiteboard' AND d.kind='whiteboard'))) THEN RAISE EXCEPTION 'dependency exact source mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.reference_edges_of(document uuid) RETURNS TABLE(source_document_id uuid, role text, target_document_id uuid, kind text, revision_id uuid, publication_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT d.id, 'head'::text, p.document_id, min(p.kind), d.head_revision_id, NULL::uuid
   FROM public.documents d JOIN public.revision_dependencies p ON p.revision_id=d.head_revision_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project','story','product','chart','whiteboard')
  GROUP BY d.id, p.document_id, d.head_revision_id
 UNION ALL
 SELECT d.id, 'publication'::text, p.document_id, min(p.kind), NULL::uuid, d.publication_id
   FROM public.documents d JOIN public.publication_dependencies p ON p.publication_id=d.publication_id
  WHERE d.id=$1 AND p.kind IN ('diagram','doc','image','project','story','product','chart','whiteboard')
  GROUP BY d.id, p.document_id, d.publication_id
$$;

DROP TRIGGER refresh_reference_edges ON public.revision_dependencies;
DROP TRIGGER refresh_reference_edges ON public.publication_dependencies;
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.revision_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project','story','product','chart','whiteboard')) EXECUTE FUNCTION public.refresh_reference_edges();
CREATE CONSTRAINT TRIGGER refresh_reference_edges AFTER INSERT ON public.publication_dependencies DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind IN ('diagram','doc','image','project','story','product','chart','whiteboard')) EXECUTE FUNCTION public.refresh_reference_edges();

-- The search closure of 139 with 'whiteboard' among a followed kind's pin
-- kinds (policy.mjs `followedPin`; scripts/tests/search-closure.test.mjs
-- reads the newest migration that defines this function).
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
            AND wd.kind IN ('image', 'story-template', 'theme', 'document-design', 'whiteboard', 'chart', 'design-package')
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
