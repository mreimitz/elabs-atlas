-- Starter items delivered to a tenant, one row per item (owner decision
-- 2026-10-19, "add missing ones on update"). Additive: checksums 001-033 and
-- every existing row are unchanged.
--
-- item_key is the starter's release path (`templates/whitepaper.md`). A row
-- is 'delivering' while one server creates the item (run_token and lease, so
-- concurrent servers create it once; a lease that ended may be claimed again,
-- and document_id names the document an interrupted attempt created) and
-- 'delivered' for good once the item exists in the tenant: published by the
-- seed or a later delivery, found there already, or ('baseline') a starter of
-- the first release that a tenant seeded before this table existed no longer
-- holds. A delivered row is permanent, so a starter the owner later deleted or
-- renamed is never created again.
CREATE TABLE public.starter_deliveries (
  tenant_id uuid NOT NULL,
  item_key text NOT NULL CHECK (length(item_key) BETWEEN 1 AND 512 AND item_key ~ '^(components|templates|examples)/[A-Za-z0-9][A-Za-z0-9 ._/-]*\.(yaml|md)$' AND item_key !~ '(^|/)\.' AND item_key !~ '//'),
  state text NOT NULL CHECK (state IN ('delivering','delivered')),
  outcome text CHECK (outcome IN ('published','existing','baseline')),
  document_id uuid REFERENCES public.documents(id),
  run_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  PRIMARY KEY (tenant_id, item_key),
  CHECK ((state='delivered') = (delivered_at IS NOT NULL)),
  CHECK ((state='delivered') = (outcome IS NOT NULL)),
  CHECK (state='delivering' OR run_token IS NULL),
  CHECK (state='delivered' OR lease_expires_at IS NOT NULL)
);
CREATE FUNCTION public.guard_starter_deliveries() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'starter delivery is permanent' USING ERRCODE='23514'; END IF;
 IF OLD.state='delivered' OR (NEW.tenant_id,NEW.item_key,NEW.created_at) IS DISTINCT FROM (OLD.tenant_id,OLD.item_key,OLD.created_at) THEN
  RAISE EXCEPTION 'starter delivery is permanent' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER starter_deliveries_guard BEFORE UPDATE OR DELETE ON public.starter_deliveries FOR EACH ROW EXECUTE FUNCTION public.guard_starter_deliveries();
REVOKE ALL ON public.starter_deliveries FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_starter_deliveries() FROM PUBLIC;
