-- DG-109 step 2b (owner decisions 2026-10-10, second round). Additive: one more
-- grant principal type and the lasting starter content marker. Checksums 001-017
-- and every existing row are unchanged.
LOCK TABLE public.folder_grants IN SHARE ROW EXCLUSIVE MODE;
-- "Everyone signed in to Atlas": the built-in principal names the tenant itself
-- as its object and carries the reader role only. Existing user and group grants
-- satisfy both new checks unchanged.
ALTER TABLE public.folder_grants DROP CONSTRAINT folder_grants_principal_type_check;
ALTER TABLE public.folder_grants
  ADD CONSTRAINT folder_grants_principal_type_check CHECK (principal_type IN ('user','group','everyone-signed-in')),
  ADD CONSTRAINT folder_grants_everyone_signed_in CHECK (principal_type<>'everyone-signed-in' OR (object_id=tenant_id AND role='reader'));
-- The starter content of a tenant (Examples, Templates, Components): one row,
-- claimed by the administrator who runs it (owner_id; that person owns the
-- folders and approves the starters). 'running' holds a lease so concurrent
-- requests start one run; once a running row's lease has ended another
-- administrator may take the run over, so owner_id may change while it runs
-- (the services check the lease under the row lock and audit the takeover).
-- 'complete' is permanent, so a starter the owner later deleted or renamed
-- never comes back. run_token binds the lease to one run: only the run that
-- claimed it renews, records, completes or releases it (null once released or
-- complete). folder_ids names the folders the runs created, by group
-- (components, templates, examples); the seed reuses only those, never a
-- folder found by name.
CREATE TABLE public.starter_content (
  tenant_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES public.subjects(id),
  state text NOT NULL CHECK (state IN ('running','complete')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  run_token uuid,
  folder_ids jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(folder_ids)='object'),
  CHECK ((state='complete') = (completed_at IS NOT NULL)),
  CHECK (state='running' OR run_token IS NULL)
);
CREATE FUNCTION public.guard_starter_content() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'starter content marker is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'running' THEN RAISE EXCEPTION 'starter content starts running' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF OLD.state='complete' OR (NEW.tenant_id,NEW.started_at) IS DISTINCT FROM (OLD.tenant_id,OLD.started_at)
    OR (NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NEW.state<>'running') THEN
  RAISE EXCEPTION 'starter content marker is permanent' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER starter_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.starter_content FOR EACH ROW EXECUTE FUNCTION public.guard_starter_content();
REVOKE ALL ON public.starter_content FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_starter_content() FROM PUBLIC;
