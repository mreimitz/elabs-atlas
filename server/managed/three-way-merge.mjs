import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  stringify,
} from "yaml";
import { YAML_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";

/**
 * Pure structural three-way merge of YAML documents (DG-76 step 5, stale
 * proposal reconcile). `base` is the common ancestor (null when there is
 * none), `ours` the side whose text is preserved, `theirs` the other side.
 *
 * Values are compared as parsed data. Mappings merge key by key; sequences
 * whose items are all mappings with a unique string `id` merge item by item
 * (keyed by `id`, ours' order first, then items only theirs added); any
 * other value merges only when one side left it as the ancestor had it or
 * both sides agree. Everything else is a conflict, reported and never
 * resolved: `{path, base, ours, theirs}` where `path` is the list of map
 * keys and item ids leading to it and each side is that value as YAML text,
 * or null when the side does not have it.
 *
 * With no conflict the result is ours' text edited in place (comments and
 * layout of untouched parts survive), or exactly ours/theirs when the merged
 * value equals one of them. A document that is not plain YAML data (parse
 * errors, aliases, custom tags, more than one document, keys other than
 * strings and numbers, or two keys of one map with the same string form such
 * as `1` and `"1"`) is a single conflict at the root path. No I/O, no clock; safe for the managed runtime.
 */
export const MERGE_LIMITS = Object.freeze({
  maxConflicts: 100,
  maxValueBytes: 4096,
  maxDepth: 64,
  // Combined UTF-8 bytes of base, ours and theirs, checked before parsing:
  // the merge is synchronous CPU work on the request path, so its input is
  // bounded independently of the per-document cap (G-CAPACITY 2,000,000).
  maxInputBytes: 2_000_000,
  // ReconcileConflict.path in schema/managed-api.v1.json.
  maxPathItems: 64,
  maxPathSegmentLength: 4096,
});

/**
 * DG-440: the YAML resource bounds every write holds (safe-yaml.mjs), with the nesting the
 * merge has always reached (`MERGE_LIMITS.maxDepth`, deeper than a write's 48): a stored text
 * within them merges as before, and only a text past one (aliases and their expansion, key
 * comparisons, a token, the YAML 1.1 schema, a non-JSON tag, nesting past the merge's own)
 * is refused unparsed. Nesting stays at 64, not 48: 64 is the merge's own structural limit,
 * and a merged result deeper than 48 is still refused when it is saved.
 */
const MERGE_YAML_LIMITS = Object.freeze({
  ...YAML_WRITE_LIMITS,
  depth: MERGE_LIMITS.maxDepth,
  flowDepth: MERGE_LIMITS.maxDepth,
});

const ABSENT = Symbol("absent");

/** The three inputs together exceed `MERGE_LIMITS.maxInputBytes`. */
export class MergeTooLargeError extends Error {
  constructor() {
    super("The documents are too large to merge.");
    this.name = "MergeTooLargeError";
  }
}

/**
 * DG-440: one of the texts is past a YAML resource bound (safe-yaml.mjs `yamlWriteProblem`,
 * `YAML_WRITE_LIMITS` nested to `MERGE_LIMITS.maxDepth`), so it is not parsed. `side` is `base`, `ours` or `theirs`; `problem`
 * is the bound found (`{ bound, message, range? }`, `range` an offset in that side's text).
 * A stored revision written before DG-64 may be past one.
 */
export class MergeBoundsError extends Error {
  constructor(side, problem) {
    super("A document to merge is past a server limit.");
    this.name = "MergeBoundsError";
    this.side = side;
    this.problem = problem;
  }
}

export class MergeInputError extends Error {
  constructor() {
    super("The documents cannot be merged structurally.");
    this.name = "MergeInputError";
  }
}

function parse(text) {
  if (typeof text !== "string") throw new MergeInputError();
  const doc = parseDocument(text, { uniqueKeys: true, merge: false });
  if (doc.errors.length || doc.warnings.length) throw new MergeInputError();
  let plain = true;
  const visit = (node, depth) => {
    if (depth > MERGE_LIMITS.maxDepth) plain = false;
    if (!node || !plain) return;
    if (
      node.tag &&
      !/^tag:yaml\.org,2002:(map|seq|str|int|float|bool|null)$/.test(node.tag)
    )
      plain = false;
    if (isAlias(node)) plain = false;
    if (isMap(node)) {
      // Keys are compared by their string form, as in the parsed data: two
      // keys of one map that differ only in type (`1` and `"1"`) are one
      // data key, so the document is not plain data.
      const seen = new Set();
      for (const pair of node.items) {
        const key = pair.key?.value;
        if (typeof key !== "string" && typeof key !== "number") plain = false;
        else if (seen.has(String(key))) plain = false;
        else seen.add(String(key));
        visit(pair.value, depth + 1);
      }
    }
    if (isSeq(node)) for (const item of node.items) visit(item, depth + 1);
  };
  visit(doc.contents, 0);
  if (!plain) throw new MergeInputError();
  return doc;
}

const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v) && v !== ABSENT;

function equal(a, b) {
  // Object.is: a YAML .nan equals itself, so it is not a spurious conflict.
  if (a === b || Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a),
      kb = Object.keys(b);
    return (
      ka.length === kb.length &&
      ka.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
    );
  }
  return false;
}

/** Item ids of a sequence of id-keyed mappings, or null when it is not one. */
function keyed(list) {
  if (!Array.isArray(list)) return null;
  const ids = [];
  for (const item of list) {
    if (!isObject(item) || typeof item.id !== "string") return null;
    ids.push(item.id);
  }
  return new Set(ids).size === ids.length ? ids : null;
}

function text(value) {
  if (value === ABSENT) return null;
  const out = stringify(value, { lineWidth: 0 });
  if (Buffer.byteLength(out) <= MERGE_LIMITS.maxValueBytes) return out;
  return `${Buffer.from(out).subarray(0, MERGE_LIMITS.maxValueBytes).toString().replace(/�$/, "")}…`;
}

function mergeValue(base, ours, theirs, path, conflicts) {
  if (equal(ours, theirs)) return ours;
  if (equal(base, ours)) return theirs;
  if (equal(base, theirs)) return ours;
  if (isObject(ours) && isObject(theirs)) {
    const b = isObject(base) ? base : {};
    const out = {};
    // Own data properties only: plain assignment of a `__proto__` key would
    // set the prototype and silently drop the key from the merged value.
    const put = (k, v) =>
      Object.defineProperty(out, k, {
        value: v,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    const keys = [
      ...Object.keys(ours),
      ...Object.keys(theirs).filter((k) => !Object.hasOwn(ours, k)),
    ];
    for (const k of keys) {
      const v = mergeValue(
        Object.hasOwn(b, k) ? b[k] : ABSENT,
        Object.hasOwn(ours, k) ? ours[k] : ABSENT,
        Object.hasOwn(theirs, k) ? theirs[k] : ABSENT,
        [...path, k],
        conflicts,
      );
      if (v !== ABSENT) put(k, v);
    }
    return out;
  }
  const oursIds = keyed(ours),
    theirsIds = keyed(theirs),
    baseIds = base === ABSENT ? [] : keyed(base);
  if (oursIds && theirsIds && baseIds) {
    const byId = (list) => new Map(list.map((item) => [item.id, item]));
    const b = byId(base === ABSENT ? [] : base),
      o = byId(ours),
      t = byId(theirs);
    const out = [];
    for (const id of [...oursIds, ...theirsIds.filter((id) => !o.has(id))]) {
      const v = mergeValue(
        b.has(id) ? b.get(id) : ABSENT,
        o.has(id) ? o.get(id) : ABSENT,
        t.has(id) ? t.get(id) : ABSENT,
        [...path, id],
        conflicts,
      );
      if (v !== ABSENT) out.push(v);
    }
    return out;
  }
  conflicts.push({ path, base, ours, theirs });
  return ours;
}

/** Edits ours' YAML node in place so that it holds `merged`. */
function apply(doc, node, ours, merged) {
  if (equal(ours, merged)) return node;
  if (isMap(node) && isObject(ours) && isObject(merged)) {
    // Pairs are found by the string form of their key, the form the parsed
    // data uses: `node.get("1")` would miss an integer key `1` and a set
    // would then append a second, stale `1` pair.
    const keyOf = (pair) =>
      String(isScalar(pair.key) ? pair.key.value : pair.key);
    node.items = node.items.filter((pair) =>
      Object.hasOwn(merged, keyOf(pair)),
    );
    const pairs = new Map(node.items.map((pair) => [keyOf(pair), pair]));
    for (const [k, v] of Object.entries(merged)) {
      const pair = pairs.get(k);
      if (!pair) node.items.push(doc.createPair(k, v));
      else if (!equal(ours[k], v))
        pair.value = apply(doc, pair.value, ours[k], v);
    }
    return node;
  }
  if (isSeq(node) && keyed(ours) && keyed(merged)) {
    const nodes = new Map(
      ours.map((item, i) => [item.id, [node.items[i], item]]),
    );
    node.items = merged.map((item) => {
      const found = nodes.get(item.id);
      return found
        ? apply(doc, found[0], found[1], item)
        : doc.createNode(item);
    });
    return node;
  }
  return doc.createNode(merged);
}

/**
 * Returns `{ yaml, conflicts: [] }` on a clean merge or
 * `{ yaml: null, conflicts: [...], truncated }` with at most
 * `MERGE_LIMITS.maxConflicts` conflicts. `base` may be null. Throws
 * `MergeTooLargeError`, before any parsing, when the three texts together
 * exceed `MERGE_LIMITS.maxInputBytes`, then `MergeBoundsError`, still before
 * any parsing, for the first text (base, ours, theirs) past a YAML resource
 * bound (DG-440).
 */
export function threeWayYamlMerge({ base, ours, theirs }) {
  let bytes = 0;
  for (const side of [base, ours, theirs])
    if (typeof side === "string") bytes += Buffer.byteLength(side);
  if (bytes > MERGE_LIMITS.maxInputBytes) throw new MergeTooLargeError();
  for (const [side, text] of [
    ["base", base],
    ["ours", ours],
    ["theirs", theirs],
  ]) {
    if (typeof text !== "string") continue;
    const problem = yamlWriteProblem(text, MERGE_YAML_LIMITS);
    if (problem !== null) throw new MergeBoundsError(side, problem);
  }
  // Whatever cannot be merged or reported structurally (non-plain input, an
  // edited text that does not parse back to the merged value, a conflict
  // path the contract cannot carry) is one conflict at the root path,
  // never an exception.
  const rootConflict = () => ({
    yaml: null,
    conflicts: [
      {
        path: [],
        base: base === null ? null : clip(base),
        ours: clip(ours),
        theirs: clip(theirs),
      },
    ],
    truncated: false,
  });
  try {
    return merge({ base, ours, theirs }) ?? rootConflict();
  } catch (e) {
    if (!(e instanceof MergeInputError)) throw e;
    return rootConflict();
  }
}

/** A path the contract's ReconcileConflict can carry. */
const reportable = (path) =>
  path.length <= MERGE_LIMITS.maxPathItems &&
  path.every(
    (segment) =>
      typeof segment !== "string" ||
      [...segment].length <= MERGE_LIMITS.maxPathSegmentLength,
  );

/** The merge itself; null when its conflicts cannot be reported. */
function merge({ base, ours, theirs }) {
  const docs = {
    base: base === null ? null : parse(base),
    ours: parse(ours),
    theirs: parse(theirs),
  };
  const values = {
    base: docs.base === null ? ABSENT : docs.base.toJS(),
    ours: docs.ours.toJS(),
    theirs: docs.theirs.toJS(),
  };
  const conflicts = [];
  const merged = mergeValue(
    values.base,
    values.ours,
    values.theirs,
    [],
    conflicts,
  );
  if (conflicts.length) {
    const reported = conflicts.slice(0, MERGE_LIMITS.maxConflicts);
    if (!reported.every((c) => reportable(c.path))) return null;
    return {
      yaml: null,
      conflicts: reported.map((c) => ({
        path: c.path,
        base: text(c.base),
        ours: text(c.ours),
        theirs: text(c.theirs),
      })),
      truncated: conflicts.length > MERGE_LIMITS.maxConflicts,
    };
  }
  if (equal(merged, values.ours)) return { yaml: ours, conflicts: [] };
  if (equal(merged, values.theirs)) return { yaml: theirs, conflicts: [] };
  docs.ours.contents = apply(
    docs.ours,
    docs.ours.contents,
    values.ours,
    merged,
  );
  const yaml = docs.ours.toString({ lineWidth: 0 });
  // The edited text must parse back to exactly the merged value.
  // It is parsed as strictly as the inputs (unique keys, no key collisions).
  if (!equal(parse(yaml).toJS(), merged)) throw new MergeInputError();
  return { yaml, conflicts: [] };
}

function clip(value) {
  return Buffer.byteLength(value) <= MERGE_LIMITS.maxValueBytes
    ? value
    : `${Buffer.from(value).subarray(0, MERGE_LIMITS.maxValueBytes).toString().replace(/�$/, "")}…`;
}
