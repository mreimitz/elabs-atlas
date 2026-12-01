-- rollback: add-only
-- DG-499: the administrators' audit record export reads `audit` by time
-- range, oldest first, in (created_at, id) order; an action prefix or a
-- person narrows the rows of that scan. Built inside the migration's
-- transaction (no CONCURRENTLY here), so audited writes wait while it builds:
-- seconds at pilot size.
CREATE INDEX audit_created ON public.audit(created_at,id);
