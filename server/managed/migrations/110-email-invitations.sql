-- DG-397 B3 (owner decision 2026-11-30): on a personal sign-in deployment
-- (identity kind better-auth) an administrator invites a person by email
-- address before that person has any engine account. The engine creates a
-- user only for the owner claim or a Google sign-in whose verified email
-- matches an open invitation here (better-auth.mjs, the engine's
-- user.create.before hook); creating it consumes the invitation and records
-- the ordinary DG-130 subject invitation for the new person.
--
-- Additive: one new history table, its guard and indexes. Every existing
-- table and checksum is unchanged. Rows are history: an invitation starts
-- open, ends at most once (cancelled by an administrator or consumed by the
-- person's first sign-in), and is never deleted. At most one open
-- invitation per address and tenant.
--
-- Rollback: application code older than schema 110 never reads this table,
-- so undoing 110 needs no data change: deploy the previous release (it
-- refuses schema 110 at readiness, so the schema version must go back as
-- well) and, as the migrator, DROP TABLE public.email_invitations and DROP
-- FUNCTION public.guard_email_invitation(), then delete the schema_migrations
-- row of version 110. Open invitations are lost by that; consumed ones
-- already became subject invitations (schema 20), which stay.
LOCK TABLE public.subjects IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE public.email_invitations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  -- The address, lower case, as the administrator typed it (trimmed).
  email text NOT NULL CHECK (
    email = lower(email)
    AND length(email) BETWEEN 3 AND 254
    AND email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'
  ),
  invited_by uuid NOT NULL REFERENCES public.subjects(id),
  invited_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_by uuid REFERENCES public.subjects(id),
  cancelled_at timestamptz,
  -- The person whose first sign-in used the invitation.
  consumed_by uuid REFERENCES public.subjects(id),
  consumed_at timestamptz,
  creation_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  CHECK ((consumed_at IS NULL) = (consumed_by IS NULL)),
  CHECK (cancelled_at IS NULL OR consumed_at IS NULL),
  CHECK (cancelled_at IS NULL OR cancelled_at >= invited_at),
  CHECK (consumed_at IS NULL OR consumed_at >= invited_at)
);
CREATE UNIQUE INDEX email_invitations_open ON public.email_invitations(tenant_id,email) WHERE cancelled_at IS NULL AND consumed_at IS NULL;
CREATE INDEX email_invitations_history ON public.email_invitations(tenant_id,invited_at,id);
-- Insert open, in this transaction, by an unsuspended person of the tenant;
-- afterwards exactly one end: cancelled by a person of the tenant, or
-- consumed by a person of the tenant.
CREATE FUNCTION public.guard_email_invitation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'email invitation history is permanent' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.cancelled_at IS NOT NULL OR NEW.consumed_at IS NOT NULL OR NEW.creation_xid<>pg_current_xact_id() OR NOT EXISTS(SELECT 1 FROM public.subjects b WHERE b.id=NEW.invited_by AND b.tenant_id=NEW.tenant_id AND b.suspended_at IS NULL) THEN RAISE EXCEPTION 'email invitation must start open, by an active person of the tenant' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.tenant_id,NEW.email,NEW.invited_by,NEW.invited_at,NEW.creation_xid) IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.email,OLD.invited_by,OLD.invited_at,OLD.creation_xid)
   OR OLD.cancelled_at IS NOT NULL OR OLD.consumed_at IS NOT NULL
   OR (NEW.cancelled_at IS NULL) = (NEW.consumed_at IS NULL)
   OR NOT EXISTS(SELECT 1 FROM public.subjects s WHERE s.id=coalesce(NEW.cancelled_by,NEW.consumed_by) AND s.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'email invitation ends once' USING ERRCODE='23514';
 END IF;
 RETURN NEW; END $$;
CREATE TRIGGER email_invitation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.email_invitations FOR EACH ROW EXECUTE FUNCTION public.guard_email_invitation();
REVOKE ALL ON public.email_invitations FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_email_invitation() FROM PUBLIC;
