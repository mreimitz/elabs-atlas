-- rollback: add-only
-- DG-533: an API key can hold the whiteboards MCP tool group (the tool
-- groups of DG-334, migration 086; "all stays all").
--
-- The groups check of migration 086 admits the nine groups known then; it is
-- replaced by the same shape that also admits whiteboards, at most once
-- (cardinality 1 to 10, core always). A key whose stored groups name every
-- one of those nine groups lists every tool, as migration 086 promised the
-- keys that existed at its release, so it gains whiteboards and keeps listing
-- every tool. Every other key keeps its selection: whiteboards stays opt-in
-- for a narrower one, and a new key still starts with core. A revoked key is
-- left alone (migration 010 makes a revocation final, and a revoked key lists
-- nothing). Changing the selection is not a revocation, so the key's version
-- stays (the guard of migration 010 allows it). No other row or column
-- changes. Older code keeps working: it stores only the nine groups it knows
-- and ignores a stored group it does not know when it lists tools.
-- Checksums 001-130 are unchanged.
ALTER TABLE public.api_keys
  DROP CONSTRAINT api_keys_tool_groups_shape,
  ADD CONSTRAINT api_keys_tool_groups_shape CHECK (
    tool_groups <@ ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories','whiteboards']::text[]
    AND cardinality(tool_groups) BETWEEN 1 AND 10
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
  );
UPDATE public.api_keys
  SET tool_groups = tool_groups || ARRAY['whiteboards']::text[]
  WHERE revoked_at IS NULL
    AND tool_groups @> ARRAY['core','documents','diagrams','catalog','projects','products','comments','admin','stories']::text[]
    AND NOT tool_groups @> ARRAY['whiteboards']::text[];
