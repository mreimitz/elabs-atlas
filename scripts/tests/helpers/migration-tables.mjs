import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The tables and columns the migrations create, read from their text: for the
 * checks that need a written decision per table (the database grants, the
 * backup register) without a running PostgreSQL. `root` is the repository.
 */
function migrationText(root) {
  const dir = join(root, "server/managed/migrations");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join(dir, name), "utf8"))
    .join("\n");
}

/** Every table of schema public, with schema_migrations, sorted. */
export function migrationTables(root) {
  return [
    ...new Set(
      [
        ...migrationText(root).matchAll(
          /CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?([a-z_]+)/g,
        ),
      ].map((m) => m[1]),
    ),
    "schema_migrations",
  ].sort();
}

/** Every table of schema auth (the sign-in engine's quoted names), sorted. */
export function authTables(root) {
  return [
    ...new Set(
      [
        ...migrationText(root).matchAll(/CREATE TABLE "auth"\."([A-Za-z_]+)"/g),
      ].map((m) => m[1]),
    ),
  ].sort();
}

/**
 * Columns of every table, from the migrations' CREATE TABLE bodies and ADD
 * COLUMN clauses, plus schema_migrations from scripts/migrate-managed.mjs.
 */
export function tableColumns(root) {
  const text = [
    migrationText(root),
    readFileSync(join(root, "scripts/migrate-managed.mjs"), "utf8"),
  ]
    .join("\n")
    .replace(/--.*$/gm, "");
  const columns = {};
  const add = (table, name) => (columns[table] ??= new Set()).add(name);
  for (const m of text.matchAll(
    /CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?([a-z_]+)\s*\(/g,
  )) {
    const parts = [];
    let depth = 1;
    let current = "";
    for (let i = m.index + m[0].length; depth > 0; i++) {
      const ch = text[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (depth === 1 && ch === ",") {
        parts.push(current);
        current = "";
      } else if (depth > 0) current += ch;
    }
    parts.push(current);
    for (const part of parts) {
      const word = part.trim().match(/^([a-z_][a-z0-9_]*)\s/)?.[1];
      if (word) add(m[1], word);
    }
  }
  for (const m of text.matchAll(
    /ALTER TABLE (?:ONLY )?(?:public\.)?([a-z_]+)([^;]*);/g,
  ))
    for (const c of m[2].matchAll(/ADD COLUMN (?:IF NOT EXISTS )?([a-z_]+)/g))
      add(m[1], c[1]);
  return columns;
}
