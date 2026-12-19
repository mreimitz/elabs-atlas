-- rollback: add-only
-- DG-584: an API key can hold the tables MCP tool group (the tool groups of
-- DG-334, migration 086; "all stays all").
--
-- The groups check of migration 133 admits the eleven groups known then; it
-- is replaced by the same shape that also admits tables, at most once
-- (cardinality 1 to 12, core always). A key whose stored groups name every
-- one of those eleven groups lists every tool, as migrations 086, 131 and 133
-- promised, so it gains tables and keeps listing every tool. Every other key
-- keeps its selection: tables stays opt-in for a narrower one, and a new key
-- still starts with core. A revoked key is left alone (migration 010 makes a
-- revocation final, and a revoked key lists nothing). Changing the selection
-- is not a revocation, so the key's version stays (the guard of migration 010
-- allows it). No other row or column changes. Older code keeps working: it
-- stores only the eleven groups it knows and ignores a stored group it does
-- not know when it lists tools.
-- Checksums 001-151 are unchanged.
ALTER TABLE public.api_keys
  DROP CONSTRAINT api_keys_tool_groups_shape,
  ADD CONSTRAINT api_keys_tool_groups_shape CHECK (
    tool_groups <@ ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories','whiteboards','charts','tables']::text[]
    AND cardinality(tool_groups) BETWEEN 1 AND 12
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
    AND cardinality(array_positions(tool_groups, 'tables')) <= 1
  );
UPDATE public.api_keys
  SET tool_groups = tool_groups || ARRAY['tables']::text[]
  WHERE revoked_at IS NULL
    AND tool_groups @> ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories','whiteboards','charts']::text[]
    AND NOT tool_groups @> ARRAY['tables']::text[];
