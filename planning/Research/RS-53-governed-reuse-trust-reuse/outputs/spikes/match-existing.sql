-- RS-53, measurement 2: would "this already exists" have been right?
--
-- Atlas calls no model, so the offer can only match by words and structure.
-- This takes up to 500 assets made in the last 90 days and looks, for each,
-- for the closest asset that was already published when it was made:
--   * by title (trigram similarity of the folded titles), and
--   * by shared part labels (headings, scenes, slides), at least three.
-- It answers three questions.
--   1. How often is there a close match at all?      (result set 1, counts only)
--   2. When there was one, was it reused or rebuilt? (result set 1, counts only)
--   3. Are the matches right?                        (result set 2, with titles)
--   4. What does one lookup cost inside a write?     (result set 3, milliseconds)
--
-- Result sets 1 and 3 hold no id, title or name. Result set 2 shows 40 pairs
-- of titles for a person to judge: KEEP IT INSIDE THE INSTALLATION.
-- It ignores access on purpose: it measures the matching, not who may see what.
--
-- Run it as a read-only role, off-peak:
--   psql "$DATABASE_URL" -X -f match-existing.sql > match.txt
-- It creates nothing, not even a temporary table.
--
-- Written against schema 180. Tested on a synthetic database of that schema
-- with PostgreSQL 16. Not yet run on a real installation.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '300s';

\echo '--- 1. How often is there a close match, and was it reused? (counts only, safe to share)'
WITH
new_assets AS MATERIALIZED (
  SELECT d.id, d.owner_id, d.created_at, t.title_text
    FROM public.documents d
    JOIN public.document_search_text t ON t.document_id = d.id AND t.source = 'head'
   WHERE d.deleted_at IS NULL AND d.created_at > now() - interval '90 days'
     AND d.kind IN ('diagram','component','doc','story','whiteboard','chart','table') AND length(t.title_text) >= 4
   ORDER BY md5(d.id::text) LIMIT 500),
old_assets AS MATERIALIZED (
  SELECT d.id, d.owner_id, p.created_at AS published_at, t.title_text
    FROM public.documents d
    JOIN public.publications p ON p.id = d.publication_id
    JOIN public.document_search_text t ON t.document_id = d.id AND t.source = 'publication'
   WHERE d.deleted_at IS NULL AND d.kind IN ('diagram','component','doc','story','whiteboard','chart','table')),
best AS MATERIALIZED (
  SELECT n.id, n.owner_id, n.title_text,
         bt.id AS title_match, bt.sim, bt.title_text AS title_match_text, bt.owner_id AS title_match_owner,
         bl.id AS label_match, coalesce(bl.shared, 0) AS shared_labels
    FROM new_assets n
    LEFT JOIN LATERAL (
      SELECT o.id, o.owner_id, o.title_text, extensions.similarity(n.title_text, o.title_text) AS sim
        FROM old_assets o WHERE o.id <> n.id AND o.published_at < n.created_at
       ORDER BY sim DESC, o.id LIMIT 1) bt ON true
    LEFT JOIN LATERAL (
      SELECT op.document_id AS id, count(DISTINCT lower(op.label))::int AS shared
        FROM public.document_search_parts np
        JOIN public.document_search_parts op
          ON op.source = 'publication' AND lower(op.label) = lower(np.label) AND op.document_id <> n.id
        JOIN old_assets o ON o.id = op.document_id AND o.published_at < n.created_at
       WHERE np.document_id = n.id AND np.source = 'head' AND length(np.label) >= 4
       GROUP BY 1 HAVING count(DISTINCT lower(op.label)) >= 3
       ORDER BY shared DESC, op.document_id LIMIT 1) bl ON true),
result AS MATERIALIZED (
  SELECT b.*,
         CASE WHEN b.sim >= 0.9 THEN 'a: title nearly the same (0.9 and up)'
              WHEN b.sim >= 0.7 THEN 'b: title close (0.7 to 0.9)'
              WHEN b.shared_labels >= 3 THEN 'c: three or more part labels shared'
              WHEN b.sim >= 0.5 THEN 'd: title loosely alike (0.5 to 0.7)'
              ELSE 'e: nothing close' END AS bucket,
         EXISTS (SELECT 1 FROM public.reference_edges e
                  WHERE e.source_document_id = b.id AND e.role = 'head'
                    AND e.target_document_id IN (b.title_match, b.label_match)) AS reused_it,
         EXISTS (SELECT 1 FROM public.copy_origins c
                  WHERE c.document_id = b.id AND c.source_document_id IN (b.title_match, b.label_match)) AS copied_it
    FROM best b)
SELECT bucket, count(*) AS new_assets,
       count(*) FILTER (WHERE reused_it) AS referenced_the_match,
       count(*) FILTER (WHERE copied_it AND NOT reused_it) AS copied_the_match,
       count(*) FILTER (WHERE NOT reused_it AND NOT copied_it) AS built_beside_it,
       count(*) FILTER (WHERE owner_id = title_match_owner) AS same_owner
  FROM result GROUP BY bucket ORDER BY bucket;

\echo '--- 2. Up to forty pairs to judge by eye: is the match the same thing? (titles: keep inside the installation)'
WITH
new_assets AS MATERIALIZED (
  SELECT d.id, d.owner_id, d.created_at, t.title_text
    FROM public.documents d
    JOIN public.document_search_text t ON t.document_id = d.id AND t.source = 'head'
   WHERE d.deleted_at IS NULL AND d.created_at > now() - interval '90 days'
     AND d.kind IN ('diagram','component','doc','story','whiteboard','chart','table') AND length(t.title_text) >= 4
   ORDER BY md5(d.id::text) LIMIT 500),
old_assets AS MATERIALIZED (
  SELECT d.id, d.owner_id, p.created_at AS published_at, t.title_text
    FROM public.documents d
    JOIN public.publications p ON p.id = d.publication_id
    JOIN public.document_search_text t ON t.document_id = d.id AND t.source = 'publication'
   WHERE d.deleted_at IS NULL AND d.kind IN ('diagram','component','doc','story','whiteboard','chart','table')),
best AS MATERIALIZED (
  SELECT n.id, n.owner_id, n.title_text,
         bt.id AS title_match, bt.sim, bt.title_text AS title_match_text, bt.owner_id AS title_match_owner,
         bl.id AS label_match, coalesce(bl.shared, 0) AS shared_labels
    FROM new_assets n
    LEFT JOIN LATERAL (
      SELECT o.id, o.owner_id, o.title_text, extensions.similarity(n.title_text, o.title_text) AS sim
        FROM old_assets o WHERE o.id <> n.id AND o.published_at < n.created_at
       ORDER BY sim DESC, o.id LIMIT 1) bt ON true
    LEFT JOIN LATERAL (
      SELECT op.document_id AS id, count(DISTINCT lower(op.label))::int AS shared
        FROM public.document_search_parts np
        JOIN public.document_search_parts op
          ON op.source = 'publication' AND lower(op.label) = lower(np.label) AND op.document_id <> n.id
        JOIN old_assets o ON o.id = op.document_id AND o.published_at < n.created_at
       WHERE np.document_id = n.id AND np.source = 'head' AND length(np.label) >= 4
       GROUP BY 1 HAVING count(DISTINCT lower(op.label)) >= 3
       ORDER BY shared DESC, op.document_id LIMIT 1) bl ON true),
result AS MATERIALIZED (
  SELECT b.*,
         CASE WHEN b.sim >= 0.9 THEN 'a: title nearly the same (0.9 and up)'
              WHEN b.sim >= 0.7 THEN 'b: title close (0.7 to 0.9)'
              WHEN b.shared_labels >= 3 THEN 'c: three or more part labels shared'
              WHEN b.sim >= 0.5 THEN 'd: title loosely alike (0.5 to 0.7)'
              ELSE 'e: nothing close' END AS bucket,
         EXISTS (SELECT 1 FROM public.reference_edges e
                  WHERE e.source_document_id = b.id AND e.role = 'head'
                    AND e.target_document_id IN (b.title_match, b.label_match)) AS reused_it,
         EXISTS (SELECT 1 FROM public.copy_origins c
                  WHERE c.document_id = b.id AND c.source_document_id IN (b.title_match, b.label_match)) AS copied_it
    FROM best b)
SELECT left(bucket, 1) AS bucket, round(sim::numeric, 2) AS sim, shared_labels,
       left(title_text, 60) AS new_asset, left(title_match_text, 60) AS existing_asset,
       CASE WHEN reused_it THEN 'referenced' WHEN copied_it THEN 'copied' ELSE 'beside' END AS what_happened
  FROM (SELECT r.*, row_number() OVER (PARTITION BY bucket ORDER BY md5(id::text)) AS rn
          FROM result r WHERE bucket < 'e') x
 WHERE rn <= 10 ORDER BY bucket, sim DESC;

\echo '--- 3. What one lookup costs (milliseconds over 20 titles; counts only, safe to share)'
DO $$
DECLARE r record; t0 timestamptz; ms numeric; total numeric := 0; worst numeric := 0; n int := 0; dummy uuid; pool bigint;
BEGIN
  FOR r IN SELECT d.id, d.owner_id, d.created_at, t.title_text
    FROM public.documents d
    JOIN public.document_search_text t ON t.document_id = d.id AND t.source = 'head'
   WHERE d.deleted_at IS NULL AND d.created_at > now() - interval '90 days'
     AND d.kind IN ('diagram','component','doc','story','whiteboard','chart','table') AND length(t.title_text) >= 4
   ORDER BY md5(d.id::text) LIMIT 20 LOOP
    t0 := clock_timestamp();
    SELECT o.id INTO dummy FROM (SELECT d.id, d.owner_id, p.created_at AS published_at, t.title_text
    FROM public.documents d
    JOIN public.publications p ON p.id = d.publication_id
    JOIN public.document_search_text t ON t.document_id = d.id AND t.source = 'publication'
   WHERE d.deleted_at IS NULL AND d.kind IN ('diagram','component','doc','story','whiteboard','chart','table')) o
     ORDER BY extensions.similarity(r.title_text, o.title_text) DESC LIMIT 3;
    ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
    total := total + ms; worst := greatest(worst, ms); n := n + 1;
  END LOOP;
  SELECT count(*) INTO pool FROM (SELECT d.id, d.owner_id, p.created_at AS published_at, t.title_text
    FROM public.documents d
    JOIN public.publications p ON p.id = d.publication_id
    JOIN public.document_search_text t ON t.document_id = d.id AND t.source = 'publication'
   WHERE d.deleted_at IS NULL AND d.kind IN ('diagram','component','doc','story','whiteboard','chart','table')) o;
  RAISE NOTICE 'lookups: %, average ms: %, slowest ms: %, published assets searched: %',
    n, round(total / greatest(n, 1), 1), round(worst, 1), pool;
END $$;
ROLLBACK;
