-- rollback: add-only
-- DG-521: stored request answers (idempotency_results) are kept for a replay
-- window of 7 days, then deleted (docs/managed-repeated-requests.md).
--
-- Until now the table was permanent: the shared immutable_record trigger
-- refused every UPDATE and DELETE. This migration gives it its own triggers
-- (the shared forbid_immutable_change(), which migration 124 redefined for
-- the Trash purge, is unchanged and still refuses UPDATE here):
-- - UPDATE and TRUNCATE stay refused for every role.
-- - A DELETE passes only for a row older than 7 days, for every role, the
--   owner included. A younger answer, which a retry may still need, can
--   never be deleted.
--
-- The one delete path is prune_idempotency_results(batch): SECURITY DEFINER,
-- owned by the migrator, with the 7-day window fixed inside it and the batch
-- clamped to 1..1000. atlas_runtime holds no DELETE on the table; it may only
-- EXECUTE this function (infra/azure/sql/20-runtime-grants.sql), which the
-- daily job "request-answers" calls in bounded batches
-- (server/managed/request-answer-prune.mjs). There is no separate jobs
-- database role: the daily jobs run in the server as atlas_runtime.
--
-- Additive for older releases: they never delete or update these rows, and
-- the replay reads are unchanged. Rollback: deploy the previous release;
-- answers deleted after 7 days stay deleted (a repeat of one is a new
-- request, as the contract states).
DROP TRIGGER immutable_record ON public.idempotency_results;
CREATE TRIGGER immutable_record BEFORE UPDATE ON public.idempotency_results
 FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.idempotency_results
 FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();

-- Runs with the caller's rights and only as a trigger: no role needs
-- EXECUTE on it.
CREATE FUNCTION public.guard_idempotency_result_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF OLD.created_at < clock_timestamp() - interval '7 days' THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'immutable record' USING ERRCODE='23514';
END $$;
CREATE TRIGGER expiry_guard BEFORE DELETE ON public.idempotency_results
 FOR EACH ROW EXECUTE FUNCTION public.guard_idempotency_result_delete();
REVOKE ALL ON FUNCTION public.guard_idempotency_result_delete() FROM PUBLIC;

CREATE INDEX idempotency_results_expiry ON public.idempotency_results(created_at);

-- Deletes up to `batch` (clamped to 1..1000) answers older than 7 days, the
-- oldest first, skipping rows another transaction holds, and returns how
-- many it deleted.
CREATE FUNCTION public.prune_idempotency_results(batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE deleted integer; BEGIN
 DELETE FROM public.idempotency_results r USING (
  SELECT tenant_id,actor_id,operation,key FROM public.idempotency_results
  WHERE created_at < clock_timestamp() - interval '7 days'
  ORDER BY created_at
  LIMIT greatest(1, least(coalesce(batch, 1), 1000))
  FOR UPDATE SKIP LOCKED) old
 WHERE r.tenant_id=old.tenant_id AND r.actor_id=old.actor_id
  AND r.operation=old.operation AND r.key=old.key;
 GET DIAGNOSTICS deleted = ROW_COUNT;
 RETURN deleted;
END $$;
REVOKE ALL ON FUNCTION public.prune_idempotency_results(integer) FROM PUBLIC;
