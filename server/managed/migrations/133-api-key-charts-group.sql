-- rollback: add-only
-- DG-554: an API key can hold the charts MCP tool group (the tool groups of
-- DG-334, migration 086; "all stays all").
--
-- The groups check of migration 131 admits the ten groups known then; it is
-- replaced by the same shape that also admits charts, at most once
-- (cardinality 1 to 11, core always). A key whose stored groups name every
-- one of those ten groups lists every tool, as migrations 086 and 131
-- promised, so it gains charts and keeps listing every tool. Every other key
-- keeps its selection: charts stays opt-in for a narrower one, and a new key
-- still starts with core. A revoked key is left alone (migration 010 makes a
-- revocation final, and a revoked key lists nothing). Changing the selection
-- is not a revocation, so the key's version stays (the guard of migration 010
-- allows it). No other row or column changes. Older code keeps working: it
-- stores only the ten groups it knows and ignores a stored group it does not
-- know when it lists tools.
-- Checksums 001-132 are unchanged.
ALTER TABLE public.api_keys
  DROP CONSTRAINT api_keys_tool_groups_shape,
  ADD CONSTRAINT api_keys_tool_groups_shape CHECK (
    tool_groups <@ ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories','whiteboards','charts']::text[]
    AND cardinality(tool_groups) BETWEEN 1 AND 11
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
    AND cardinality(array_positions(tool_groups, 'whiteboards')) <= 1
    AND cardinality(array_positions(tool_groups, 'charts')) <= 1
  );
UPDATE public.api_keys
  SET tool_groups = tool_groups || ARRAY['charts']::text[]
  WHERE revoked_at IS NULL
    AND tool_groups @> ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories','whiteboards']::text[]
    AND NOT tool_groups @> ARRAY['charts']::text[];
