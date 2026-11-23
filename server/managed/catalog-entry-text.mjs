import { isDeepStrictEqual } from "node:util";
import { isMap, parseDocument } from "yaml";
import { YAML_CATALOG_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";

/**
 * DG-259 (owner decision 2026-10-31): one catalog entry of a release vendor
 * file, carried as text into a tenant's catalog file that lacks it. The
 * startup correction (`upgradeReleaseEntry`, an unconverted tenant) and the
 * starter products (`addCatalogEntry`, a converted one) both append it this
 * way: every other byte of the tenant's file stays as it is, nothing is
 * re-serialized or reordered, and an entry already there (any text) is kept.
 *
 * DG-441: every text is held to a catalog source's YAML write bounds (safe-yaml.mjs
 * `yamlWriteProblem` with `YAML_CATALOG_WRITE_LIMITS`: no alias at all) before it is parsed. A
 * tenant's catalog file stored before DG-64 may be past one; it reads as unreadable (null), and
 * an appended result past one is never produced.
 */
const withinBounds = (text) =>
  yamlWriteProblem(text, YAML_CATALOG_WRITE_LIMITS) === null;

/** Whether a line opens a top-level key, a top-level comment or a document marker. */
const topLevel = (line) => /^[^\s]/.test(line);

/**
 * The text of entry `key` in vendor file `vendorText`: its key line through
 * its last indented line, ending with one newline, or null when the file has
 * no such block mapping (or `key` is not a plain catalog key, or the block is past the bounds).
 */
export function catalogEntryText(vendorText, key) {
  if (typeof vendorText !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(key))
    return null;
  const lines = vendorText.split(/\r?\n/);
  const start = lines.indexOf(`${key}:`);
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length && !topLevel(lines[end])) end++;
  while (end > start + 1 && lines[end - 1].trim() === "") end--;
  const block = `${lines.slice(start, end).join("\n")}\n`;
  if (!withinBounds(block)) return null;
  const doc = parseDocument(block);
  if (doc.errors.length || !isMap(doc.contents)) return null;
  const value = doc.toJS();
  const keys = Object.keys(value ?? {});
  if (keys.length !== 1 || keys[0] !== key) return null;
  if (
    !value[key] ||
    typeof value[key] !== "object" ||
    Array.isArray(value[key])
  )
    return null;
  return block;
}

/**
 * Whether catalog file `text` has a top-level entry `key` (any value), or
 * null when the text is not a readable block mapping (past the bounds included).
 */
export function hasCatalogEntry(text, key) {
  if (typeof text !== "string" || !withinBounds(text)) return null;
  const doc = parseDocument(text);
  if (doc.errors.length) return null;
  if (doc.contents === null) return false;
  if (!isMap(doc.contents) || doc.contents.flow) return null;
  return doc.contents.has(key);
}

/**
 * `text` with `entryText` (a `catalogEntryText` block for `key`) appended,
 * `text` itself when it already has `key`, or null when `text` cannot take
 * it by appending alone (unreadable, flow style, `text`, `entryText` or the
 * result past the bounds, or the result would not be `text`'s entries plus
 * exactly that one).
 */
export function withCatalogEntry(text, key, entryText) {
  const has = hasCatalogEntry(text, key);
  if (has === null) return null;
  if (has) return text;
  if (typeof entryText !== "string") return null;
  const base = text.length === 0 || text.endsWith("\n") ? text : `${text}\n`;
  const next = `${base}${entryText.endsWith("\n") ? entryText : `${entryText}\n`}`;
  // Both before either is parsed: two texts within the bounds can make one past them (its
  // bytes, its keys), and the result is what a caller stores.
  if (!withinBounds(entryText) || !withinBounds(next)) return null;
  const entry = parseDocument(entryText);
  if (entry.errors.length || !isMap(entry.contents)) return null;
  const added = entry.toJS();
  if (Object.keys(added).length !== 1 || !(key in added)) return null;
  const doc = parseDocument(next);
  if (doc.errors.length) return null;
  const before = parseDocument(text).toJS() ?? {};
  if (!isDeepStrictEqual(doc.toJS(), { ...before, ...added })) return null;
  return next;
}
