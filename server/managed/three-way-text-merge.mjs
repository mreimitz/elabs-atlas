import { MERGE_LIMITS, MergeTooLargeError } from "./three-way-merge.mjs";

/**
 * Pure line-based three-way merge of text sources (DG-315: a Markdown
 * document or a story, whose sources are compared as text and are
 * never parsed as YAML). `base` is the common ancestor (null when there is
 * none: an empty text), `ours` and `theirs` the two edited sides. The same
 * result shape as `threeWayYamlMerge` (three-way-merge.mjs), so the
 * reconcile and approval paths treat both alike.
 *
 * Lines are compared exactly, line endings included. Each side is matched
 * to the base by a shortest edit script (Myers); a base line both sides kept
 * unchanged anchors the merge, and between two anchors a region that only
 * one side changed takes that side, a region both sides changed the same
 * way is taken once, and anything else is a conflict, reported and never
 * resolved. Edits on neighbouring lines with no unchanged line between them
 * are one region, so they conflict, as in `diff3`.
 *
 * A conflict is `{path, base, ours, theirs}`: `path` is `[line]`, the
 * 1-based line of the base where the region starts (the line after the base
 * end for an addition at the end), and each side is that region's text (at
 * most `MERGE_LIMITS.maxValueBytes` bytes; longer text ends in an ellipsis),
 * or null where the side has no lines there. Sides too different to align
 * within `TEXT_MERGE_LIMITS.maxEdits` line edits are one conflict at the
 * root path `[]`. No I/O, no clock; safe for the managed runtime.
 */
export const TEXT_MERGE_LIMITS = Object.freeze({
  // Line insertions plus deletions between the base and one side. Myers
  // keeps one row per edit, (2D + 3) integers each, so 2,000 edits bound
  // the trace near 8 million integers (32 MB) and the work done on the
  // request path.
  maxEdits: 2000,
});

/** The lines of `text`, each with its own line ending. */
function lines(text) {
  if (text === "") return [];
  const out = text.split(/(?<=\n)/);
  return out;
}

/**
 * For every line of `a`, the index of the line of `b` it is matched to in
 * a shortest edit script, or -1. Null when more than `maxEdits` edits are
 * needed. Common leading and trailing lines are matched first.
 */
export function matchLines(a, b, maxEdits = TEXT_MERGE_LIMITS.maxEdits) {
  const match = new Int32Array(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    match[start] = start;
    start++;
  }
  let endA = a.length,
    endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
    match[endA] = endB;
  }
  const n = endA - start,
    m = endB - start;
  if (n === 0 || m === 0) return match;
  // Lines as integers, so the inner loop compares numbers.
  const ids = new Map();
  const id = (line) => {
    let value = ids.get(line);
    if (value === undefined) ids.set(line, (value = ids.size));
    return value;
  };
  const x0 = Int32Array.from({ length: n }, (_, i) => id(a[start + i]));
  const y0 = Int32Array.from({ length: m }, (_, i) => id(b[start + i]));
  const limit = Math.min(maxEdits, n + m);
  const offset = limit + 1;
  let v = new Int32Array(2 * limit + 3);
  const trace = [];
  let found = -1;
  search: for (let d = 0; d <= limit; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && x0[x] === y0[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break search;
      }
    }
  }
  if (found < 0) return null;
  let x = n,
    y = m;
  for (let d = found; d > 0; d--) {
    const row = trace[d],
      k = x - y,
      previous =
        k === -d || (k !== d && row[offset + k - 1] < row[offset + k + 1])
          ? k + 1
          : k - 1,
      px = row[offset + previous],
      py = px - previous;
    while (x > px && y > py) {
      x--;
      y--;
      match[start + x] = start + y;
    }
    x = px;
    y = py;
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    match[start + x] = start + y;
  }
  return match;
}

function clip(value) {
  return Buffer.byteLength(value) <= MERGE_LIMITS.maxValueBytes
    ? value
    : `${Buffer.from(value).subarray(0, MERGE_LIMITS.maxValueBytes).toString().replace(/�$/, "")}…`;
}

const same = (a, b) =>
  a.length === b.length && a.every((line, i) => line === b[i]);
const side = (list) => (list.length ? clip(list.join("")) : null);

/**
 * Returns `{ yaml, conflicts: [] }` on a clean merge (`yaml` is the merged
 * text, named as the YAML merge names it) or `{ yaml: null, conflicts,
 * truncated }` with at most `MERGE_LIMITS.maxConflicts` conflicts. Throws
 * `MergeTooLargeError`, before any work, when the three texts together
 * exceed `MERGE_LIMITS.maxInputBytes`.
 */
export function threeWayTextMerge({ base, ours, theirs }) {
  let bytes = 0;
  for (const text of [base, ours, theirs])
    if (typeof text === "string") bytes += Buffer.byteLength(text);
  if (bytes > MERGE_LIMITS.maxInputBytes) throw new MergeTooLargeError();
  if (
    (base !== null && typeof base !== "string") ||
    typeof ours !== "string" ||
    typeof theirs !== "string"
  )
    throw new TypeError("Text merge sides must be strings.");
  if (ours === theirs) return { yaml: ours, conflicts: [] };
  const original = base ?? "";
  if (original === ours) return { yaml: theirs, conflicts: [] };
  if (original === theirs) return { yaml: ours, conflicts: [] };
  const b = lines(original),
    o = lines(ours),
    t = lines(theirs);
  const mo = matchLines(b, o),
    mt = matchLines(b, t);
  if (mo === null || mt === null)
    return {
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
    };
  const out = [],
    conflicts = [];
  let i = 0,
    oi = 0,
    ti = 0;
  for (;;) {
    // Lines both sides kept, in place.
    while (i < b.length && mo[i] === oi && mt[i] === ti) {
      out.push(b[i]);
      i++;
      oi++;
      ti++;
    }
    // The next base line both sides kept ends this region.
    let j = i;
    while (j < b.length && (mo[j] < 0 || mt[j] < 0)) j++;
    const oe = j < b.length ? mo[j] : o.length,
      te = j < b.length ? mt[j] : t.length;
    const rb = b.slice(i, j),
      ro = o.slice(oi, oe),
      rt = t.slice(ti, te);
    if (same(ro, rb)) out.push(...rt);
    else if (same(rt, rb) || same(ro, rt)) out.push(...ro);
    else {
      conflicts.push({
        path: [i + 1],
        base: side(rb),
        ours: side(ro),
        theirs: side(rt),
      });
      out.push(...ro);
    }
    i = j;
    oi = oe;
    ti = te;
    if (j >= b.length) break;
  }
  if (conflicts.length)
    return {
      yaml: null,
      conflicts: conflicts.slice(0, MERGE_LIMITS.maxConflicts),
      truncated: conflicts.length > MERGE_LIMITS.maxConflicts,
    };
  return { yaml: out.join(""), conflicts: [] };
}
