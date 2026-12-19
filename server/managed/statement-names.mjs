// DG-584: named prepared statements for the constant SQL of hot paths.
//
// node-postgres sends a statement without a name as an unnamed one, which
// PostgreSQL parses and plans on every execution (about 2.7 ms of a 6 ms
// table row edit was planning). A statement sent with a name is parsed once
// per connection and planned by PostgreSQL's plan cache: five custom plans,
// then a generic one when it costs no more.
//
// A text is named only when its code marks it (`prepared`) and only while
// fewer than STATEMENT_NAME_LIMIT texts are named in the process, so no
// connection keeps an unbounded number of prepared statements. The name is
// `atlas_` and the first 32 hexadecimal digits (128 bits) of the text's
// SHA-256; a second text whose name is already taken stays unnamed, so two
// texts never share a name. The store sends the name only when its
// `namedStatements` setting is on (postgres.mjs, ATLAS_DATABASE_NAMED_STATEMENTS).
//
// Pure: no database, no filesystem.
import { createHash } from "node:crypto";

/** The most texts named in one process; a text past it is sent unnamed. */
export const STATEMENT_NAME_LIMIT = 512;

const sha256Name = (text) =>
  `atlas_${createHash("sha256").update(text).digest("hex").slice(0, 32)}`;

/**
 * A register of named texts: `prepared` marks a text and names it, unless
 * `limit` texts are named already or another text holds its name; `name`
 * answers the name it gave. The process has one (`prepared`,
 * `statementName`); a test makes its own with a small `limit` or a `hash`
 * that collides.
 */
export function createStatementNames({
  limit = STATEMENT_NAME_LIMIT,
  hash = sha256Name,
} = {}) {
  const names = new Map(),
    owners = new Map();
  return {
    prepared(text) {
      if (typeof text !== "string" || names.has(text)) return text;
      if (names.size >= limit) return text;
      const name = hash(text);
      if (owners.has(name)) return text;
      owners.set(name, text);
      names.set(text, name);
      return text;
    },
    name: (text) => names.get(text),
  };
}

const processNames = createStatementNames();

/**
 * Marks `text` as constant SQL worth preparing and returns it unchanged.
 * Call it on a module constant, or on a text built from a bounded set of
 * shapes; never on a text that embeds a value. A marked text must not
 * expand a table's row (`t.*`, `SELECT * FROM t`, `(row).*`): an add-only
 * migration that adds a column to that table changes the statement's
 * result type, and a connection that prepared it under an older release
 * then fails it once (`0A000`, cached plan must not change result type).
 * List the columns, or leave the text unmarked.
 */
export const prepared = (text) => processNames.prepared(text);

/** The name `prepared` gave `text`, or undefined. */
export const statementName = (text) => processNames.name(text);

/**
 * Whether `sql` changes a setting that shapes a plan (`set_config` of
 * anything but the settings below, which only bound a wait or label the
 * transaction). After such a statement the store sends the rest of the
 * transaction unnamed: a generic plan PostgreSQL built under it (no nested
 * loops, no JIT, no sequential scans) would stay with the connection.
 * A `set_config` whose name is not a literal counts as one, and so do
 * `SET`, `RESET` and `DO` statements other than a neutral `SET`/`RESET`.
 */
const PLAN_NEUTRAL_SETTINGS = new Set([
  "statement_timeout",
  "lock_timeout",
  "idle_in_transaction_session_timeout",
  "transaction_read_only",
]);
const neutralSetting = (setting) =>
  PLAN_NEUTRAL_SETTINGS.has(setting) || /^atlas\.[a-z0-9_.]+$/.test(setting);
export function changesPlannerSettings(sql) {
  if (typeof sql !== "string") return false;
  // A `SET [LOCAL|SESSION] name` or `RESET name` statement counts unless it
  // names a neutral setting; `RESET ALL` and a `DO` block always count.
  const statement = sql.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, "");
  const set =
    /^(set|reset)\b\s*(?:(local|session)\b\s*)?("?)([a-z_][a-z0-9_.]*)\3/i.exec(
      statement,
    );
  if (set) return !neutralSetting(set[4].toLowerCase());
  if (/^(set|reset|do)\b/i.test(statement)) return true;
  for (const call of sql.matchAll(/set_config\s*\(\s*('([^']*)')?/gi)) {
    const setting = call[2]?.toLowerCase();
    if (setting === undefined || !neutralSetting(setting)) return true;
  }
  return false;
}
