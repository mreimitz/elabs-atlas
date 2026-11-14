-- Database- and schema-level privileges of the Atlas application database.
--
-- Applied by `node scripts/db-roles-managed.mjs --phase grants` after every
-- migration, in one transaction with the other files of this directory, as
-- atlas_migrator: the owner of the database and therefore (PostgreSQL 15+,
-- pg_database_owner) of schema public. Every statement is idempotent.
--
-- PostgreSQL's remaining PUBLIC defaults stay: CONNECT on the database and
-- USAGE on schema public. Neither grants access to data on its own:
-- migration 001 revokes every table and function privilege from PUBLIC and
-- only the roles named in these files receive table privileges.

-- Nobody but the owner creates schemas or temporary tables. PUBLIC holds
-- TEMPORARY by default; atlas_runtime needs none (no temporary tables, no DDL).
DO $$
BEGIN
  EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO atlas_runtime', current_database());
END
$$;

-- Nobody but the owner creates objects in schema public (the PostgreSQL 15+
-- default, also revoked by migration 001; repeated as a guard).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Functions keep PostgreSQL's default PUBLIC EXECUTE unless a migration
-- revokes it; migrations 005 and 008 created trigger functions without
-- doing so. A trigger function cannot be called directly and EXECUTE is not
-- checked when a trigger fires, so this changes no behaviour: it only makes
-- EXECUTE an explicit grant everywhere (see 20-runtime-grants.sql).
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
