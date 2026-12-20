import { readFileSync } from "node:fs";

/**
 * Reads infra/azure/sql/20-runtime-grants.sql (atlas_runtime) and
 * infra/azure/sql/30-backup-role.sql (atlas_backup) into privilege maps, for
 * the static grant review (scripts/tests/managed-db-roles.test.mjs) and the
 * PostgreSQL suite that compares them with the catalog
 * (scripts/integration/managed-db-roles.test.mjs). The files are written in
 * a fixed, simple form; anything these readers do not recognize fails.
 */
export const RUNTIME_GRANTS_FILE = new URL(
  "../../../infra/azure/sql/20-runtime-grants.sql",
  import.meta.url,
);
export const BACKUP_GRANTS_FILE = new URL(
  "../../../infra/azure/sql/30-backup-role.sql",
  import.meta.url,
);

const TABLE_PRIVILEGES = new Set(["SELECT", "INSERT", "UPDATE", "DELETE"]);

export function parseRuntimeGrants(text) {
  const noGrant = [...text.matchAll(/^-- public\.([a-z_]+): no privilege\.$/gm)]
    .map((match) => match[1])
    .sort();
  const statements = text
    .replace(/--.*$/gm, "")
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const tables = {};
  const columns = {};
  const functions = [];
  const resets = [];
  let schemaUsage = false;
  // DG-397: the identity engine's schema "auth" (schema 105), kept apart so
  // the public maps stay what the PostgreSQL suite compares with schema
  // public; table grants and column UPDATE grants (the engine's quoted
  // camelCase names, kept as written), no sequence or function grant.
  const engine = {
    tables: {},
    columns: {},
    noGrant: [...text.matchAll(/^-- auth\.([a-z_]+): no privilege\.$/gm)]
      .map((match) => match[1])
      .sort(),
    resets: [],
    schemaUsage: false,
  };
  for (const statement of statements) {
    let match;
    if (
      (match = statement.match(
        /^REVOKE (ALL|CREATE) ON (ALL TABLES IN SCHEMA auth|ALL SEQUENCES IN SCHEMA auth|ALL FUNCTIONS IN SCHEMA auth|SCHEMA auth) FROM atlas_runtime$/,
      ))
    )
      engine.resets.push(`${match[1]} ${match[2]}`);
    else if (statement === "GRANT USAGE ON SCHEMA auth TO atlas_runtime")
      engine.schemaUsage = true;
    else if (
      (match = statement.match(
        /^GRANT UPDATE \(((?:"[A-Za-z]+", )*"[A-Za-z]+")\) ON auth\.(?:"([A-Za-z]+)"|([a-z_]+)) TO atlas_runtime$/,
      ))
    ) {
      const table = match[2] ?? match[3];
      for (const column of match[1]
        .split(",")
        .map((c) => c.trim().slice(1, -1)))
        (engine.columns[`${table}.${column}`] ??= new Set()).add("UPDATE");
    } else if (
      (match = statement.match(
        /^GRANT ([A-Z, ]+) ON auth\.(?:"([A-Za-z]+)"|([a-z_]+)) TO atlas_runtime$/,
      ))
    ) {
      const table = match[2] ?? match[3];
      const privileges = match[1].split(",").map((p) => p.trim());
      if (privileges.some((p) => !TABLE_PRIVILEGES.has(p)))
        throw new Error(`Unexpected table privilege in: ${statement}`);
      if (engine.tables[table])
        throw new Error(`Table granted twice: auth.${table}`);
      engine.tables[table] = new Set(privileges);
    } else if (
      (match = statement.match(
        /^REVOKE (ALL|CREATE) ON (ALL TABLES IN SCHEMA public|ALL SEQUENCES IN SCHEMA public|ALL FUNCTIONS IN SCHEMA public|SCHEMA public) FROM atlas_runtime$/,
      ))
    )
      resets.push(`${match[1]} ${match[2]}`);
    else if (statement === "GRANT USAGE ON SCHEMA public TO atlas_runtime")
      schemaUsage = true;
    else if (
      (match = statement.match(
        /^GRANT (INSERT|UPDATE) \(([a-z_, ]+)\) ON public\.([a-z_]+) TO atlas_runtime$/,
      ))
    )
      // Column UPDATE, and column INSERT (DG-401: setup_state's first row
      // names only the singleton and the token).
      for (const column of match[2].split(",").map((c) => c.trim()))
        (columns[`${match[3]}.${column}`] ??= new Set()).add(match[1]);
    else if (
      (match = statement.match(
        /^GRANT ([A-Z, ]+) ON public\.([a-z_]+) TO atlas_runtime$/,
      ))
    ) {
      const privileges = match[1].split(",").map((p) => p.trim());
      if (privileges.some((p) => !TABLE_PRIVILEGES.has(p)))
        throw new Error(`Unexpected table privilege in: ${statement}`);
      if (tables[match[2]]) throw new Error(`Table granted twice: ${match[2]}`);
      tables[match[2]] = new Set(privileges);
    } else if (
      (match = statement.match(
        /^GRANT EXECUTE ON FUNCTION public\.([a-z_]+)\(([a-z, [\]]*)\) TO atlas_runtime$/,
      ))
    )
      functions.push(`${match[1]}(${match[2].replace(/\s+/g, "")})`);
    else throw new Error(`Unrecognized statement: ${statement}`);
  }
  return {
    tables,
    columns,
    functions: functions.sort(),
    noGrant,
    resets,
    schemaUsage,
    engine,
  };
}

export function readRuntimeGrants() {
  return parseRuntimeGrants(readFileSync(RUNTIME_GRANTS_FILE, "utf8"));
}

/**
 * atlas_backup may only read and record its own runs: table-level SELECT and
 * INSERT, and column-level SELECT. Any other privilege, grantee or statement
 * fails the reader.
 */
const BACKUP_PRIVILEGES = new Set(["SELECT", "INSERT"]);

export function parseBackupGrants(text) {
  const statements = text
    .replace(/--.*$/gm, "")
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const tables = {};
  const columns = {};
  const resets = [];
  let schemaUsage = false;
  for (const statement of statements) {
    let match;
    if (
      (match = statement.match(
        /^REVOKE (ALL|CREATE) ON (ALL TABLES IN SCHEMA public|ALL SEQUENCES IN SCHEMA public|ALL FUNCTIONS IN SCHEMA public|SCHEMA public) FROM atlas_backup$/,
      ))
    )
      resets.push(`${match[1]} ${match[2]}`);
    else if (statement === "GRANT USAGE ON SCHEMA public TO atlas_backup")
      schemaUsage = true;
    else if (
      (match = statement.match(
        /^GRANT SELECT \(([a-z_, ]+)\) ON public\.([a-z_]+) TO atlas_backup$/,
      ))
    )
      for (const column of match[1].split(",").map((c) => c.trim())) {
        const key = `${match[2]}.${column}`;
        if (columns[key]) throw new Error(`Column granted twice: ${key}`);
        columns[key] = new Set(["SELECT"]);
      }
    else if (
      (match = statement.match(
        /^GRANT ([A-Z, ]+) ON public\.([a-z_]+) TO atlas_backup$/,
      ))
    ) {
      const privileges = match[1].split(",").map((p) => p.trim());
      if (privileges.some((p) => !BACKUP_PRIVILEGES.has(p)))
        throw new Error(`Unexpected backup privilege in: ${statement}`);
      if (tables[match[2]]) throw new Error(`Table granted twice: ${match[2]}`);
      tables[match[2]] = new Set(privileges);
    } else throw new Error(`Unrecognized statement: ${statement}`);
  }
  for (const key of Object.keys(columns))
    if (tables[key.split(".")[0]])
      throw new Error(`Table and column grants mixed: ${key}`);
  return { tables, columns, functions: [], resets, schemaUsage };
}

export function readBackupGrants() {
  return parseBackupGrants(readFileSync(BACKUP_GRANTS_FILE, "utf8"));
}

/** `{table: "DELETE,INSERT,SELECT", ...}`: the comparable form of the catalog query. */
export function tablePrivilegeStrings(grants) {
  return Object.fromEntries(
    Object.entries(grants.tables)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([table, privileges]) => [table, [...privileges].sort().join(",")]),
  );
}

export function columnPrivilegeStrings(grants) {
  return Object.fromEntries(
    Object.entries(grants.columns)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([column, privileges]) => [
        column,
        [...privileges].sort().join(","),
      ]),
  );
}
