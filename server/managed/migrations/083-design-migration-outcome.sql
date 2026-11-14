-- DG-326: what a design's major did to each follower, kept with its diagnostics
-- row. `follows` takes the new version at once (no approval holds it on the old
-- major); `stays` is held on the old major by an approval. The approval knows
-- this; nothing can work it out later, because a follower may have changed
-- since. The inbox says it, so nobody who stays is told it moved or the other
-- way round. Additive: checksums 001-082 and every existing row are unchanged.
-- NULL means nothing was recorded: every row written before this migration and
-- every story checked against a story design, whose line names its problems.
ALTER TABLE public.template_migration_diagnostics
  ADD COLUMN outcome text CHECK (outcome IN ('follows', 'stays'));
