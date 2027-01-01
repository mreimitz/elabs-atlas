-- RS-53, measurement 1: the shape of reuse on one installation.
--
-- What it is: one read-only statement that returns ONE JSON value of counts.
-- It returns no id, no title and no name, so the result is safe to share.
-- What it is for: how thin is the graph, how deep, how much crosses owners,
-- how much new work already builds on existing work (the reuse rate), and
-- whether edges can point at a copy instead of the published asset.
--
-- Run it as a read-only role, off-peak:
--   psql "$DATABASE_URL" -X -At -f lineage-baseline.sql > baseline.json
--
-- Written against schema 180 (server/managed/migrations). Tested on an empty
-- and on a synthetic database of that schema with PostgreSQL 16. Not yet run
-- on a real installation.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '120s';
WITH RECURSIVE
design_kinds(k) AS (VALUES ('theme'), ('story-template'), ('document-design'), ('design-package'), ('catalog-entry')),
docs AS (SELECT * FROM public.documents WHERE deleted_at IS NULL),
-- One row per pair: the source's current publication uses the target.
pub_edges AS (
  SELECT e.source_document_id AS s, e.target_document_id AS t
    FROM public.reference_edges e
    JOIN docs sd ON sd.id = e.source_document_id
    JOIN docs td ON td.id = e.target_document_id
   WHERE e.role = 'publication' AND e.publication_id = sd.publication_id
     AND e.source_document_id <> e.target_document_id
   GROUP BY 1, 2),
live AS (SELECT p.* FROM pub_edges p JOIN docs td ON td.id = p.t WHERE td.kind NOT IN (SELECT k FROM design_kinds)),
-- The same for the latest saved version, published or not.
head AS (
  SELECT e.source_document_id AS s, e.target_document_id AS t
    FROM public.reference_edges e
    JOIN docs sd ON sd.id = e.source_document_id
    JOIN docs td ON td.id = e.target_document_id
   WHERE e.role = 'head' AND e.revision_id = sd.head_revision_id
     AND e.source_document_id <> e.target_document_id
     AND td.kind NOT IN (SELECT k FROM design_kinds)
   GROUP BY 1, 2),
indeg  AS (SELECT t AS id, count(*)::int AS n FROM live GROUP BY t),
outdeg AS (SELECT s AS id, count(*)::int AS n FROM live GROUP BY s),
lvl(id, depth) AS (
  SELECT i.id, 0 FROM indeg i WHERE NOT EXISTS (SELECT 1 FROM live l WHERE l.s = i.id)
  UNION
  SELECT l.s, lvl.depth + 1 FROM lvl JOIN live l ON l.t = lvl.id WHERE lvl.depth < 32),
-- Who made the first version: a person in the browser, or an assistant over MCP.
born AS (
  SELECT d.id, d.kind, d.created_at,
         (SELECT r.revision_kind FROM public.revisions r
           WHERE r.document_id = d.id ORDER BY r.created_at, r.id LIMIT 1) AS first_kind
    FROM docs d
   WHERE d.kind NOT IN (SELECT k FROM design_kinds) AND d.kind NOT IN ('project', 'product', 'image')),
recent AS (SELECT b.*, EXISTS (SELECT 1 FROM head h WHERE h.s = b.id) AS reuses
             FROM born b WHERE b.created_at > now() - interval '90 days'),
copies AS (SELECT c.source_document_id AS origin, count(*)::int AS n
             FROM public.copy_origins c JOIN docs d ON d.id = c.document_id GROUP BY 1),
titles AS (SELECT t.title_text, count(*)::int AS n
             FROM public.document_search_text t JOIN docs d ON d.id = t.document_id
            WHERE t.source = 'head' AND d.kind NOT IN (SELECT k FROM design_kinds)
            GROUP BY 1 HAVING count(*) > 1)
SELECT json_build_object(
  'assets_live',         (SELECT count(*) FROM docs),
  'assets_published',    (SELECT count(*) FROM docs WHERE publication_id IS NOT NULL),
  'assets_by_kind',      (SELECT json_object_agg(kind, c) FROM (SELECT kind, count(*) AS c FROM docs GROUP BY kind) k),
  'folders',             (SELECT count(*) FROM public.folders WHERE deleted_at IS NULL),
  'edge_rows',           (SELECT count(*) FROM public.reference_edges),
  'edges_live',          (SELECT count(*) FROM live),
  'edges_latest',        (SELECT count(*) FROM head),
  'edges_to_designs',    (SELECT count(*) FROM pub_edges) - (SELECT count(*) FROM live),
  'edges_across_owners', (SELECT count(*) FROM live l JOIN docs a ON a.id = l.s JOIN docs b ON b.id = l.t
                           WHERE a.owner_id IS DISTINCT FROM b.owner_id),
  'assets_used',         (SELECT count(*) FROM indeg),
  'assets_that_use',     (SELECT count(*) FROM outdeg),
  'in_degree',           (SELECT json_build_object(
                            'p50', percentile_disc(0.5)  WITHIN GROUP (ORDER BY n),
                            'p90', percentile_disc(0.9)  WITHIN GROUP (ORDER BY n),
                            'p99', percentile_disc(0.99) WITHIN GROUP (ORDER BY n),
                            'max', max(n)) FROM indeg),
  'out_degree',          (SELECT json_build_object(
                            'p50', percentile_disc(0.5)  WITHIN GROUP (ORDER BY n),
                            'p99', percentile_disc(0.99) WITHIN GROUP (ORDER BY n),
                            'max', max(n)) FROM outdeg),
  'hubs_over_10',        (SELECT count(*) FROM indeg WHERE n > 10),
  'hubs_over_100',       (SELECT count(*) FROM indeg WHERE n > 100),
  'hubs_over_1000',      (SELECT count(*) FROM indeg WHERE n > 1000),
  'top_20_by_kind',      (SELECT json_agg(x) FROM (
                            SELECT d.kind, i.n FROM indeg i JOIN docs d ON d.id = i.id
                             ORDER BY i.n DESC LIMIT 20) x),
  'max_depth',           (SELECT max(depth) FROM lvl),
  'assets_per_depth',    (SELECT json_object_agg(depth, c) FROM (
                            SELECT depth, count(*) AS c FROM (
                              SELECT id, max(depth) AS depth FROM lvl GROUP BY id) m GROUP BY depth) h),
  -- The number of the concept: of the assets made in the last 90 days, how many build on another asset.
  'reuse_rate_90d',      (SELECT json_build_object(
                            'made',                   count(*),
                            'build_on_something',     count(*) FILTER (WHERE reuses),
                            'made_by_assistant',      count(*) FILTER (WHERE first_kind = 'mcp'),
                            'assistant_builds_on',    count(*) FILTER (WHERE first_kind = 'mcp' AND reuses)) FROM recent),
  'copies',              (SELECT json_build_object('copies', coalesce(sum(n), 0), 'origins', count(*), 'max_per_origin', max(n)) FROM copies),
  'same_title_groups',   (SELECT json_build_object('groups', count(*), 'assets', coalesce(sum(n), 0), 'largest', max(n)) FROM titles),
  -- Edge identity (backend design N2): can an edge point at a copy instead of the published asset?
  'edge_identity',       (SELECT json_build_object(
                            'publications_whose_revision_is_in_another_asset',
                              (SELECT count(*) FROM public.publications p WHERE p.revision_document_id <> p.document_id),
                            'live_edges_to_an_asset_published_as_another',
                              (SELECT count(*) FROM live l JOIN docs td ON td.id = l.t WHERE td.published_as IS NOT NULL))),
  'published_not_changed', (SELECT json_build_object(
                            'over_180_days', count(*) FILTER (WHERE updated_at < now() - interval '180 days'),
                            'over_365_days', count(*) FILTER (WHERE updated_at < now() - interval '365 days'))
                            FROM docs WHERE publication_id IS NOT NULL),
  'views_90d',           (SELECT json_build_object(
                            'presentations', count(*) FILTER (WHERE source = 'presentation'),
                            'as_a_part_of_another_asset', count(*) FILTER (WHERE source LIKE 'embed:%'),
                            'by_assistants', count(*) FILTER (WHERE channel = 'mcp'))
                            FROM public.asset_views WHERE started_at > now() - interval '90 days')
) AS lineage_baseline;
ROLLBACK;
