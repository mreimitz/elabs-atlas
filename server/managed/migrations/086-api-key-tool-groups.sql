-- DG-334: the MCP tool groups a personal API key lists (owner decision
-- 2026-11-11: "tool groups are remembered per personal API key").
--
-- tools/list offers the groups stored on the key the request acts as,
-- unless the request's Atlas-Tool-Groups header names others; tools_enable
-- stores a new selection on that key. Keys that exist at release keep
-- listing every tool (all groups); keys created afterwards start with the
-- core group. The groups shape the listing only: they grant nothing, and
-- every tool still authorizes its action in its own service.
--
-- The column is added with every group as its default, which fills every
-- existing key, and the default then becomes core for new keys. Changing
-- the selection is not a revocation, so the key's version stays (the guard
-- of migration 010 allows it). No other row changes.
ALTER TABLE public.api_keys
  ADD COLUMN tool_groups text[] NOT NULL
  DEFAULT ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories']::text[];
ALTER TABLE public.api_keys ALTER COLUMN tool_groups SET DEFAULT ARRAY['core']::text[];
-- Every name is a known group and appears once, core always (a CHECK takes
-- no subquery, so each known name's positions are counted instead).
ALTER TABLE public.api_keys ADD CONSTRAINT api_keys_tool_groups_shape CHECK (
  tool_groups <@ ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories']::text[]
  AND cardinality(tool_groups) BETWEEN 1 AND 9
  AND array_position(tool_groups, NULL) IS NULL
  AND cardinality(array_positions(tool_groups, 'core')) = 1
  AND cardinality(array_positions(tool_groups, 'documents')) <= 1
  AND cardinality(array_positions(tool_groups, 'diagrams')) <= 1
  AND cardinality(array_positions(tool_groups, 'catalog')) <= 1
  AND cardinality(array_positions(tool_groups, 'projects')) <= 1
  AND cardinality(array_positions(tool_groups, 'products')) <= 1
  AND cardinality(array_positions(tool_groups, 'comments')) <= 1
  AND cardinality(array_positions(tool_groups, 'admin')) <= 1
  AND cardinality(array_positions(tool_groups, 'stories')) <= 1
);
