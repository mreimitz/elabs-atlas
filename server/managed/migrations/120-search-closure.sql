-- rollback: add-only
-- DG-500: each search row stores the closure the policy walks from its
-- revision, so the search scope can leave out every row whose closure the
-- caller cannot read, and counts, the timeline and tag counts are exact.
--
-- `document_search_text` gains:
--
-- - `closure_revision_id`: the revision the closure below was computed for.
--   A row whose value differs from `revision_id` (every existing row after
--   this migration, NULL) is stale: the search scope leaves it out until the
--   start-up repair (search-text.mjs, `backfillSearchText`) recomputes it.
-- - `closure_denied`: an immutable fact denies the closure for every caller:
--   a pin of a kind or hash meaning the policy refuses, a pin of a source
--   kind other than the registry's, a publication authority whose target
--   kind differs, an invalid revision reached through a publication, a
--   revision that pins itself.
-- - `closure_depth`, `closure_nodes`, `closure_bytes`: the longest path, the
--   distinct nodes (document, revision, publication; or the most pins or
--   images of one revision, when larger) and the bytes the policy charges
--   (each node's source bytes, each revision's catalog metadata, each
--   distinct image), compared with the policy's limits at query time. A
--   cycle walks to depth 129, past the largest depth limit (128), so it is
--   always left out; a walk of more than 200,000 steps stores depth 129.
-- - `closure_documents`, `closure_revisions`: the parts reached directly (a
--   pin or a catalog source without a publication authority), pairwise.
-- - `closure_targets`: the documents whose publication authorizes a part (a
--   copy's source, a pin or a catalog source through a publication); the
--   caller must read the target's folder.
-- - `closure_sources`: the documents those publications' revisions belong
--   to (they must exist and not be deleted), with the row's own revision
--   document when a publication row's revision is another document's.
--
-- Only immutable edges are stored: a revision's pins, catalog sources and
-- images, a document's copy origin and a publication's revision and target
-- never change, so the closure is a function of the row's revision and
-- source. Everything that can change (folders, grants, visibility,
-- deletion, drafts) is checked per caller by the search scope
-- (search-query.mjs, `closureSql`). The policy step still decides each page
-- row (A2); the scope only narrows.
--
-- The trigger is the migration owner's invoker function: it sets only NEW,
-- reads tables the runtime already reads, and needs no grant (column
-- UPDATE is not checked for columns a BEFORE trigger sets). It fires on
-- every insert and on every update that changes the revision or leaves the
-- closure stale, so older releases still write correct closures.
--
-- Additive: new columns with defaults, two indexes, one function, one
-- trigger. An older release never reads the columns and keeps running on
-- the migrated database. `parts_built_at` is cleared so the ranked search
-- waits (answering with the previous search) until the repair has given
-- every row its closure; the repair sets it again.
--
-- Rollback: deploy the previous release; then, as the migrator, DROP
-- TRIGGER search_text_closure ON public.document_search_text, DROP FUNCTION
-- public.search_text_closure(), DROP INDEX
-- public.document_search_text_closure_stale, DROP INDEX
-- public.publications_number, drop the nine columns and
-- delete the schema_migrations row of version 120.
ALTER TABLE public.document_search_text
  ADD COLUMN closure_revision_id uuid,
  ADD COLUMN closure_denied boolean NOT NULL DEFAULT false,
  ADD COLUMN closure_depth integer NOT NULL DEFAULT 0,
  ADD COLUMN closure_nodes integer NOT NULL DEFAULT 0,
  ADD COLUMN closure_bytes bigint NOT NULL DEFAULT 0,
  ADD COLUMN closure_documents uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN closure_revisions uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN closure_targets uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN closure_sources uuid[] NOT NULL DEFAULT '{}';

CREATE INDEX document_search_text_closure_stale
  ON public.document_search_text (document_id, source)
  WHERE closure_revision_id IS DISTINCT FROM revision_id;

-- The highest publication number of all, one index lookup: the search
-- scope bounds the publications the policy may load with it
-- (search-query.mjs, `closureSql`).
CREATE INDEX publications_number ON public.publications (number);

-- The walk (policy.mjs `traverse`): from the row's revision (direct for a
-- head row; through the row's publication for a publication row), over a
-- document's copy origin (through its source publication), a revision's
-- pins (none for a kind whose pins are followed references:
-- asset-kinds.mjs, `references: "follow"`) and its catalog sources.
-- Kind lists: closure-pin targets `dependencySource: "diagram"`, catalog
-- sources `dependencySource: "catalog"`, followed kinds `references:
-- "follow"`; scripts/tests/search-closure.test.mjs keeps them in step.
CREATE FUNCTION public.search_text_closure() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
  WITH RECURSIVE walk(document_id, revision_id, publication_id, target_id, depth, bad) AS (
    SELECT root_document, NEW.revision_id,
           CASE WHEN NEW.source = 'publication' THEN NEW.publication_id END,
           CASE WHEN NEW.source = 'publication' THEN NEW.document_id END,
           0,
           NEW.source = 'publication' AND NOT root_valid
    UNION
    SELECT e.document_id, e.revision_id, e.publication_id, e.target_id, w.depth + 1,
           e.bad OR er.id IS NULL OR e.revision_id = w.revision_id
             OR (e.publication_id IS NOT NULL AND NOT er.valid)
    FROM walk w
    JOIN public.documents wd ON wd.id = w.document_id
    CROSS JOIN LATERAL (
      SELECT p.revision_document_id AS document_id, p.revision_id, p.id AS publication_id,
             p.document_id AS target_id, false AS bad
      FROM public.copy_origins o JOIN public.publications p ON p.id = o.source_publication_id
      WHERE o.document_id = w.document_id
      UNION ALL
      SELECT rd.document_id, rd.dependency_revision_id, rd.source_publication_id,
             rd.source_target_document_id,
             rd.kind <> 'diagram' OR rd.hash_meaning <> 'yaml-bytes'
               OR x.kind NOT IN ('diagram', 'component')
               OR (rd.source_publication_id IS NOT NULL AND t.kind IS DISTINCT FROM x.kind)
      FROM public.revision_dependencies rd
      JOIN public.documents x ON x.id = rd.document_id
      LEFT JOIN public.documents t ON t.id = rd.source_target_document_id
      WHERE rd.revision_id = w.revision_id
        AND wd.kind NOT IN ('doc', 'story', 'project', 'product')
      UNION ALL
      SELECT cs.document_id, cs.source_revision_id, cs.source_publication_id,
             cs.source_target_document_id,
             x.kind <> 'catalog-entry'
               OR (cs.source_publication_id IS NOT NULL AND t.kind IS DISTINCT FROM x.kind)
      FROM public.revision_catalog_sources cs
      JOIN public.documents x ON x.id = cs.document_id
      LEFT JOIN public.documents t ON t.id = cs.source_target_document_id
      WHERE cs.revision_id = w.revision_id
    ) e
    LEFT JOIN public.revisions er ON er.id = e.revision_id
    WHERE w.depth < 129 AND NOT w.bad
  ),
  bounded AS MATERIALIZED (SELECT * FROM walk LIMIT 200001),
  nodes AS MATERIALIZED (
    SELECT DISTINCT document_id, revision_id, publication_id, target_id FROM bounded
  ),
  revs AS MATERIALIZED (SELECT DISTINCT document_id, revision_id FROM nodes)
  SELECT
    (SELECT count(*) FROM bounded),
    (SELECT coalesce(bool_or(bad), false) FROM bounded)
      OR EXISTS (
        SELECT 1 FROM revs v JOIN public.documents vd ON vd.id = v.document_id
        JOIN public.revision_dependencies rd ON rd.revision_id = v.revision_id
        WHERE vd.kind IN ('doc', 'story', 'project', 'product')
          AND (rd.kind NOT IN ('diagram', 'doc', 'image', 'project', 'story', 'product')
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

CREATE TRIGGER search_text_closure
  BEFORE INSERT OR UPDATE ON public.document_search_text
  FOR EACH ROW
  WHEN (NEW.closure_revision_id IS DISTINCT FROM NEW.revision_id)
  EXECUTE FUNCTION public.search_text_closure();

REVOKE ALL ON FUNCTION public.search_text_closure() FROM PUBLIC;

UPDATE public.search_index_state SET parts_built_at = NULL WHERE singleton;
