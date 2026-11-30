-- Grants of the read-only audit role `atlas_audit_reader` (DG-81, supervisor
-- decision 2026-11-30).
--
-- Applied by `node scripts/db-roles-managed.mjs --phase grants` after every
-- migration, as atlas_migrator, in one transaction with the other files of
-- this directory. The script creates the role first (NOLOGIN: no password,
-- no secret); this file neither creates it nor sets attributes. The owner
-- grants the role to a named person's own database login
-- (docs/managed-runbooks.md, "Read the audit record"); that person then
-- reads the audit table and nothing else.
--
-- Idempotent: it first removes every table, sequence and function privilege
-- the role holds in schema public (column privileges go with REVOKE ... ON
-- TABLE) and CREATE on the schema, then grants USAGE on the schema and
-- SELECT on public.audit. Nothing else: no INSERT, UPDATE, DELETE or
-- TRUNCATE anywhere, no function, no schema auth, no other table. The grants
-- phase checks exactly that before it commits.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM atlas_audit_reader;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM atlas_audit_reader;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM atlas_audit_reader;
REVOKE CREATE ON SCHEMA public FROM atlas_audit_reader;
GRANT USAGE ON SCHEMA public TO atlas_audit_reader;
GRANT SELECT ON public.audit TO atlas_audit_reader;
