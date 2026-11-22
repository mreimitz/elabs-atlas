/**
 * DG-362: the line-level exact diff of two texts, as one standard whole-file
 * unified hunk. Unchanged lines are context (" "), changed lines are "-" then
 * "+", so a one-line change reads as one line. Every line of both texts is in
 * the hunk, which keeps the shape every reader already takes (a single hunk
 * from line 1 that rebuilds both texts byte for byte, `src/managed/exact-diff.ts`).
 *
 * Framing: LF separates lines; an authored CR stays in its line. A last line
 * with no LF is followed by "\ No newline at end of file" and never equals a
 * line that has one, so a final-newline change is a changed line.
 *
 * Bounds (the texts are whatever an API key holder sends): lines are interned
 * to integers (linear in bytes), the common head and tail are trimmed
 * (linear), and the middle runs Myers' O(ND) edit script with at most
 * MAX_EDIT_DISTANCE edits and MAX_DIFF_WORK steps. Past either cap the middle
 * is written as a replacement (every old middle line removed, every new one
 * added) between the common head and tail: still exact, never quadratic.
 *
 * Why not `editScript`/`lineHunks` in revision-digest.mjs: those build the
 * stored revision digest, whose hunks clip each line (MAX_LINE), cap the lines
 * kept (MAX_HUNK_LINES, then `truncated`), keep three lines of context and
 * split on LF with no final-newline marker. The review diff must never clip or
 * drop a line, must keep every line and the "\ No newline" markers so both
 * texts rebuild byte for byte, and compares interned lines (an open last line
 * a token of its own) under a step cap as well as an edit cap. This is a
 * separate copy of the same Myers pass for that reason.
 */

/** Most line edits (removed plus added) the minimal script looks for. */
export const MAX_EDIT_DISTANCE = 1000;
/** Most diagonal steps and line comparisons the minimal script may take. */
export const MAX_DIFF_WORK = 20_000_000;

const NO_NEWLINE = "\\ No newline at end of file\n";
const SAME = 0,
  REMOVED = 1,
  ADDED = 2;

/** The LF-framed lines of a text, and whether its last line lacks the LF. */
function linesOf(text) {
  if (text === "") return { lines: [], open: false };
  const lines = text.split("\n");
  const open = !text.endsWith("\n");
  if (!open) lines.pop();
  return { lines, open };
}

/** Each line as an integer; a last line without LF is a token of its own. */
function tokensOf({ lines, open }, ids) {
  const out = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    // A line never holds LF, so a key starting with LF names an open last line.
    const key = open && i === lines.length - 1 ? `\n${lines[i]}` : lines[i];
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    out[i] = id;
  }
  return out;
}

/**
 * The minimal edit script of a[0..n) to b[0..m) (Myers 1986, greedy forward
 * pass with a stored frontier per edit), as SAME/REMOVED/ADDED codes; null
 * past MAX_EDIT_DISTANCE edits or MAX_DIFF_WORK steps.
 */
function middleScript(a, aFrom, n, b, bFrom, m, limits) {
  const max = Math.min(n + m, limits.maxEdits);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let work = 0;
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    // The frontier before this edit, for diagonals -d..d (all the backtrack reads).
    trace.push(v.slice(off - d, off + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])
          ? v[off + k + 1]
          : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[aFrom + x] === b[bFrom + y]) {
        x++;
        y++;
        work++;
      }
      if (++work > limits.maxWork) return null;
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  const reversed = new Uint8Array(n + m);
  let length = 0;
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const w = trace[d];
    const at = (k) => w[k + d];
    const k = x - y;
    const prevK =
      k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      reversed[length++] = SAME;
      x--;
      y--;
    }
    if (x === prevX) {
      reversed[length++] = ADDED;
      y--;
    } else {
      reversed[length++] = REMOVED;
      x--;
    }
  }
  while (x > 0 && y > 0) {
    reversed[length++] = SAME;
    x--;
    y--;
  }
  if (x !== 0 || y !== 0) return null;
  return reversed.subarray(0, length).reverse();
}

/**
 * The edit script of two texts' lines: `{ old, next, ops, minimal }`, where
 * `ops` is the SAME/REMOVED/ADDED code of every line in order and `minimal`
 * is false when a cap wrote the middle as a replacement.
 */
export function lineScript(
  before,
  after,
  limits = { maxEdits: MAX_EDIT_DISTANCE, maxWork: MAX_DIFF_WORK },
) {
  const old = linesOf(before),
    next = linesOf(after);
  const ids = new Map();
  const a = tokensOf(old, ids),
    b = tokensOf(next, ids);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const n = a.length - head - tail,
    m = b.length - head - tail;
  let middle =
    n === 0 || m === 0 ? null : middleScript(a, head, n, b, head, m, limits);
  const minimal = middle !== null || n === 0 || m === 0;
  if (middle === null) {
    middle = new Uint8Array(n + m);
    middle.fill(REMOVED, 0, n);
    middle.fill(ADDED, n);
  }
  const ops = new Uint8Array(head + middle.length + tail);
  ops.set(middle, head);
  return { old, next, ops, minimal };
}

/**
 * The hunk body of a script: context, then within each run of changes every
 * removed line before every added one, each line LF-terminated and followed by
 * the no-newline marker when it is its text's open last line.
 */
export function hunkBody({ old, next, ops }) {
  const out = [];
  let i = 0,
    j = 0,
    at = 0;
  const lastOld = old.lines.length - 1,
    lastNew = next.lines.length - 1;
  while (at < ops.length) {
    if (ops[at] === SAME) {
      out.push(` ${old.lines[i]}\n`);
      if (old.open && i === lastOld) out.push(NO_NEWLINE);
      i++;
      j++;
      at++;
      continue;
    }
    let removed = 0,
      added = 0;
    for (; at < ops.length && ops[at] !== SAME; at++)
      if (ops[at] === REMOVED) removed++;
      else added++;
    for (const end = i + removed; i < end; i++) {
      out.push(`-${old.lines[i]}\n`);
      if (old.open && i === lastOld) out.push(NO_NEWLINE);
    }
    for (const end = j + added; j < end; j++) {
      out.push(`+${next.lines[j]}\n`);
      if (next.open && j === lastNew) out.push(NO_NEWLINE);
    }
  }
  return out.join("");
}
