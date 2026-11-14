-- Starter projects (DG-263): the starter content gains the group `projects`
-- (the Atlas project in Public › Projects), delivered once to a tenant like
-- every other starter, so its key `projects/<slug>/project.yaml` must pass the
-- release path check of starter_deliveries (migration 034). This only widens
-- that check by the group `projects`; the rest of the check is unchanged.
-- Checksums 001-051 and every existing row are unchanged.
ALTER TABLE public.starter_deliveries
  DROP CONSTRAINT starter_deliveries_item_key_check,
  ADD CONSTRAINT starter_deliveries_item_key_check CHECK (length(item_key) BETWEEN 1 AND 512 AND item_key ~ '^(components|templates|examples|projects)/[A-Za-z0-9][A-Za-z0-9 ._/-]*\.(yaml|md)$' AND item_key !~ '(^|/)\.' AND item_key !~ '//');
