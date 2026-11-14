import {
  parseDocument,
  Lexer,
  isAlias,
  isCollection,
  isMap,
  isPair,
  isScalar,
  isSeq,
} from "yaml";
import { StoreError } from "./store-errors.mjs";
import { MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";

const UTF8 = new TextEncoder();

/**
 * The server's bounded, alias-free YAML read (moved here from
 * snapshot-assembly.mjs for DG-136, unchanged): revision compare reads diagram
 * YAML with it, and document inspection reads a Markdown document's front
 * matter with it. Pure: no I/O.
 *
 * Returns `{ ok: true, value }` for YAML whose every key is a string and every
 * scalar a string, finite number, boolean or null, else `{ ok: false }`. Input
 * beyond the bounds (the largest source size, 50,000 lexemes, flow depth 48,
 * 96-space indentation, 25,000 nodes, depth 48) is `read-budget-exceeded`.
 * The size is counted in UTF-8 bytes with `TextEncoder` (the same count as
 * `Buffer.byteLength`; a lone surrogate is 3 bytes), so the module also runs
 * in the browser (DG-141's export reuses DG-144's flattening).
 */
function factFailure(code) {
  const error = new StoreError(code);
  Error.captureStackTrace?.(error, factFailure);
  throw error;
}
export function safeYaml(yaml) {
  if (UTF8.encode(yaml).length > MAX_ASSET_SOURCE_BYTES)
    factFailure("read-budget-exceeded");
  // Parser input is bounded; AST alias nodes are refused before toJSON, so
  // recursive or exponential alias expansion is never performed.
  let lexicalWork = 0,
    flowDepth = 0;
  for (const lexeme of new Lexer().lex(yaml)) {
    if (++lexicalWork > 50000) factFailure("read-budget-exceeded");
    if (lexeme === "[" || lexeme === "{") {
      if (++flowDepth > 48) factFailure("read-budget-exceeded");
    } else if (lexeme === "]" || lexeme === "}") flowDepth--;
    if (lexeme.startsWith(" ") && lexeme.trim() === "" && lexeme.length > 96)
      factFailure("read-budget-exceeded");
  }
  let doc;
  try {
    doc = parseDocument(yaml, {
      uniqueKeys: true,
      maxAliasCount: 0,
      prettyErrors: false,
      strict: true,
    });
  } catch {
    return { ok: false };
  }
  if (doc.errors.length) return { ok: false };
  let nodes = 0;
  function walk(n, depth = 0) {
    if (++nodes > 25000 || depth > 48) factFailure("read-budget-exceeded");
    if (isAlias(n)) return false;
    // Object conversion is lossless only for string keys. Typed/collection
    // YAML keys otherwise collide (for example true and "true").
    if (isPair(n))
      return (
        isScalar(n.key) &&
        typeof n.key.value === "string" &&
        walk(n.key, depth + 1) &&
        walk(n.value, depth + 1)
      );
    if (isCollection(n)) return n.items.every((item) => walk(item, depth + 1));
    if (isScalar(n))
      return (
        n.value === null ||
        (["string", "number", "boolean"].includes(typeof n.value) &&
          (typeof n.value !== "number" || Number.isFinite(n.value)))
      );
    return n === null;
  }
  if (!walk(doc.contents)) return { ok: false };
  if (
    doc.contents !== null &&
    !isMap(doc.contents) &&
    !isSeq(doc.contents) &&
    !isScalar(doc.contents)
  )
    return { ok: false };
  try {
    const value = doc.toJS({ mapAsMap: false, maxAliasCount: 0 });
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}
