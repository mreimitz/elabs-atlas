import { registerRevisionHook } from "./revision-hooks.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { historySchema } from "./repositories/common.mjs";
import { whiteboardChanges } from "../../src/spec/whiteboard-changes.mjs";

/**
 * DG-212: what a revision changed against its parent.
 *
 * - `diagramChanges(engine, before, after)`: the elements of a diagram or
 *   component source (every node and edge of the compiled scene, plus the
 *   authored record of each id outside `story`) and its settings (the
 *   top-level values that are not lists), matched by id: added, changed or
 *   removed, each with labelled field changes (DG-77 step 2).
 * - `documentChanges(before, after)`: the blocks of a Markdown document
 *   (front matter, headings, paragraphs, lists, quotes, tables, directives,
 *   fenced code), matched in order, each named with the heading it is under.
 * - `digestOf(changes)`: the bounded digest stored per revision.
 * - `lineHunks(before, after)`: unified text hunks with three lines of
 *   context.
 *
 * Every text here is user data: it is compared and quoted, never
 * interpreted. All work is bounded (element, block, field and hunk caps).
 */

const MAX_ELEMENTS = 5000;
const MAX_ITEMS = 50;
const MAX_HEADINGS = 20;
const MAX_VALUE = 200;
const MAX_NAME = 120;
const MAX_EDIT_DISTANCE = 1000;
const MAX_HUNK_LINES = 2000;
const CONTEXT = 3;
const MAX_LINE = 1000;

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function clip(text, max) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** A stable text for a value: strings as they are, the rest as sorted JSON. */
function show(value) {
  if (value === undefined) return null;
  if (typeof value === "string") return clip(value, MAX_VALUE);
  return clip(JSON.stringify(sorted(value)), MAX_VALUE);
}
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted(value[key])]),
  );
}
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

const FIELD_NAMES = { ref: "reference", parentId: "parent" };
const fieldName = (key) => FIELD_NAMES[key] ?? key;

/** Shallow field changes between two records, in key order. */
function fieldChanges(before, after) {
  const keys = [
    ...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]),
  ].sort();
  const fields = [];
  for (const key of keys)
    if (!same(before?.[key], after?.[key]))
      fields.push({
        name: fieldName(key),
        before: show(before?.[key]),
        after: show(after?.[key]),
      });
  return fields;
}

/** Every authored record with an id outside `story`, its own fields only. */
function authoredRecords(value) {
  const records = new Map();
  if (!isRecord(value)) return records;
  const stack = Object.entries(value)
    .filter(([key]) => key !== "story")
    .map(([, child]) => child);
  while (stack.length && records.size <= MAX_ELEMENTS) {
    const item = stack.pop();
    if (Array.isArray(item)) {
      stack.push(...item);
      continue;
    }
    if (!isRecord(item)) continue;
    if (typeof item.id === "string" && !records.has(item.id))
      records.set(
        item.id,
        Object.fromEntries(
          Object.entries(item).filter(
            ([key, child]) =>
              key !== "id" && !(Array.isArray(child) && child.some(isRecord)),
          ),
        ),
      );
    for (const child of Object.values(item)) stack.push(child);
  }
  return records;
}

function settingsOf(value) {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, child]) =>
        !["diagram", "story"].includes(key) && !Array.isArray(child),
    ),
  );
}

function parse(text) {
  try {
    const parsed = safeYaml(text);
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

const iconSets = new WeakMap();
function compile(engine, text) {
  if (!iconSets.has(engine))
    iconSets.set(engine, new Set(engine.ICON_NAMES ?? []));
  try {
    const spec = engine.checkText(text, iconSets.get(engine))?.spec;
    return spec && Array.isArray(spec.nodes) ? spec : null;
  } catch {
    return null;
  }
}

/** `{id: {kind, name, record}}` for a diagram or component source. */
function elementsOf(engine, text) {
  const elements = new Map();
  if (!text) return elements;
  const spec = compile(engine, text);
  const authored = authoredRecords(parse(text));
  for (const node of spec?.nodes ?? []) {
    if (typeof node?.id !== "string" || elements.size >= MAX_ELEMENTS) continue;
    const own = authored.get(node.id);
    elements.set(node.id, {
      kind: /zone/.test(String(node.type)) ? "zone" : "node",
      name: clip(own?.title ?? node.data?.title ?? node.id, MAX_NAME),
      record: {
        ...(node.parentId === undefined ? {} : { parentId: node.parentId }),
        ...(node.data ?? {}),
        ...(own ?? {}),
      },
    });
  }
  for (const edge of spec?.edges ?? []) {
    if (typeof edge?.id !== "string" || elements.size >= MAX_ELEMENTS) continue;
    const ends = `${edge.source} -> ${edge.target}`;
    elements.set(edge.id, {
      kind: /flow/.test(String(edge.type)) ? "flow" : "edge",
      name: clip(edge.data?.label ? edge.data.label : ends, MAX_NAME),
      ends,
      record: {
        source: edge.source,
        target: edge.target,
        ...(edge.data ?? {}),
      },
    });
  }
  // An authored id the scene does not draw (an illustration part, say).
  for (const [id, record] of authored)
    if (!elements.has(id) && elements.size < MAX_ELEMENTS)
      elements.set(id, {
        kind: "element",
        name: clip(record.title ?? record.label ?? id, MAX_NAME),
        record,
      });
  return elements;
}

const KIND_WORDS = {
  zone: "Zone",
  node: "Node",
  flow: "Flow",
  edge: "Edge",
  element: "Element",
  setting: "Setting",
  block: "Block",
};
function fieldText(fields, named = true) {
  return fields
    .map((f) => {
      const name = named ? `${f.name} ` : "";
      if (f.before === null) return `${name}set to ${JSON.stringify(f.after)}`;
      if (f.after === null)
        return `${name}removed (was ${JSON.stringify(f.before)})`;
      return `${name}${JSON.stringify(f.before)} → ${JSON.stringify(f.after)}`;
    })
    .join("; ");
}
/** The one-line label of a structured change entry. */
export function changeLabel(entry) {
  const word = KIND_WORDS[entry.kind] ?? "Element";
  const subject =
    entry.kind === "flow" || entry.kind === "edge"
      ? (entry.ends ?? entry.name)
      : entry.name;
  if (entry.kind === "block") {
    const where = entry.heading ? ` under "${entry.heading}"` : "";
    const verb = { added: "Added", changed: "Changed", removed: "Removed" }[
      entry.change
    ];
    return `${verb} ${entry.blockType}${where}: ${JSON.stringify(entry.name)}`;
  }
  if (entry.change === "added") return `Added ${word.toLowerCase()} ${subject}`;
  if (entry.change === "removed")
    return `Removed ${word.toLowerCase()} ${subject}`;
  return `${word} ${subject}: ${fieldText(entry.fields)}`;
}

/**
 * DG-441: a stored source within the YAML write bounds (safe-yaml.mjs `yamlWriteProblem`,
 * `YAML_WRITE_LIMITS`, the bounds every diagram and component save holds), else "": a
 * revision stored before DG-64 may be past one, and neither the content engine nor
 * `safeYaml` parses it then. It reads as unreadable text always has: no elements, no
 * settings.
 */
function bounded(text) {
  return typeof text === "string" && text && yamlWriteProblem(text) === null
    ? text
    : "";
}

/**
 * The structured changes of a diagram or component source, elements in the
 * order of the newer text (removed ones after), then settings. A text past
 * the YAML write bounds has neither (DG-441, `bounded`).
 */
export function diagramChanges(engine, before, after) {
  before = bounded(before);
  after = bounded(after);
  const was = elementsOf(engine, before);
  const now = elementsOf(engine, after);
  const changes = [];
  const push = (entry) => changes.push({ ...entry, label: changeLabel(entry) });
  for (const [id, element] of now) {
    const old = was.get(id);
    const base = {
      kind: element.kind,
      id,
      name: element.name,
      ...(element.ends ? { ends: element.ends } : {}),
    };
    if (!old) push({ ...base, change: "added", fields: [] });
    else {
      const fields = fieldChanges(old.record, element.record);
      if (fields.length) push({ ...base, change: "changed", fields });
    }
  }
  for (const [id, element] of was)
    if (!now.has(id))
      push({
        kind: element.kind,
        id,
        name: element.name,
        ...(element.ends ? { ends: element.ends } : {}),
        change: "removed",
        fields: [],
      });
  const settingsBefore = settingsOf(parse(before));
  const settingsAfter = settingsOf(parse(after));
  for (const field of fieldChanges(settingsBefore, settingsAfter))
    push({
      kind: "setting",
      id: null,
      name: field.name,
      change:
        field.before === null
          ? "added"
          : field.after === null
            ? "removed"
            : "changed",
      fields: [field],
    });
  return changes.map((entry) =>
    entry.kind === "setting"
      ? {
          ...entry,
          label: `Setting ${entry.name}: ${fieldText(entry.fields, false)}`,
        }
      : entry,
  );
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ANCHOR = /\s*\{#([A-Za-z0-9_-]+)\}\s*$/;
function blockType(text) {
  if (HEADING.test(text)) return "heading";
  if (/^([-*+]|\d+[.)])\s/.test(text)) return "list";
  if (text.startsWith(">")) return "quote";
  if (text.startsWith("|")) return "table";
  if (text.startsWith("::")) return "directive";
  if (/^(```|~~~)/.test(text)) return "code";
  return "paragraph";
}

/** The blocks of a Markdown text: `{type, text, heading, anchor}`. */
export function documentBlocks(text) {
  const lines = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const blocks = [];
  let heading = null;
  let anchor = null;
  let current = [];
  const flush = () => {
    if (!current.length) return;
    const body = current.join("\n");
    current = [];
    const type = blockType(body);
    if (type === "heading") {
      const raw = HEADING.exec(body)[2];
      anchor = ANCHOR.exec(raw)?.[1] ?? null;
      heading = clip(raw.replace(ANCHOR, ""), MAX_NAME);
    }
    if (blocks.length < MAX_ELEMENTS)
      blocks.push({ type, text: body, heading, anchor });
  };
  let i = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) {
      blocks.push({
        type: "front-matter",
        text: lines.slice(0, end + 1).join("\n"),
        heading: null,
        anchor: null,
      });
      i = end + 1;
    }
  }
  for (; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      flush();
      const close = fence[1];
      const start = i;
      for (
        i++;
        i < lines.length && !lines[i].trimStart().startsWith(close);
        i++
      );
      current = lines.slice(start, i + 1);
      flush();
      continue;
    }
    if (line.trim() === "") flush();
    else if (HEADING.test(line)) {
      flush();
      current = [line];
      flush();
    } else current.push(line);
  }
  flush();
  return blocks;
}

/**
 * An edit script between two sequences under `equal` (Myers, bounded): an
 * array of `["=", i, j]`, `["-", i]` and `["+", j]`, or null when more than
 * MAX_EDIT_DISTANCE edits are needed.
 */
export function editScript(a, b, equal = (x, y) => x === y) {
  let start = 0;
  while (start < a.length && start < b.length && equal(a[start], b[start]))
    start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && equal(a[endA - 1], b[endB - 1])) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  const head = Array.from({ length: start }, (_, i) => ["=", i, i]);
  const tail = Array.from({ length: a.length - endA }, (_, i) => [
    "=",
    endA + i,
    endB + i,
  ]);
  const max = Math.min(n + m, MAX_EDIT_DISTANCE);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])
          ? v[off + k + 1]
          : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && equal(a[start + x], b[start + y])) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  const middle = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const w = trace[d];
    const k = x - y;
    const prevK =
      k === -d || (k !== d && w[off + k - 1] < w[off + k + 1]) ? k + 1 : k - 1;
    const prevX = w[off + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      middle.push(["=", start + x - 1, start + y - 1]);
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) middle.push(["+", start + y - 1]);
      else middle.push(["-", start + x - 1]);
    }
    x = prevX;
    y = prevY;
  }
  return [...head, ...middle.reverse(), ...tail];
}

/** The structured changes of a Markdown document, by block. */
export function documentChanges(before, after) {
  const was = documentBlocks(before);
  const now = documentBlocks(after);
  const script = editScript(
    was.map((b) => b.text),
    now.map((b) => b.text),
  ) ?? [...was.map((_, i) => ["-", i]), ...now.map((_, j) => ["+", j])];
  const changes = [];
  const entry = (block, change, fields = []) => {
    const value = {
      kind: "block",
      blockType: block.type,
      id: block.type === "heading" ? block.anchor : null,
      headingId: block.anchor,
      name: clip(block.text.replace(/\s+/g, " "), MAX_NAME),
      heading: block.heading,
      change,
      fields,
    };
    return { ...value, label: changeLabel(value) };
  };
  // Between matched blocks, a removed and an added block of the same type
  // under the same heading are one changed block.
  let removed = [];
  let added = [];
  const settle = () => {
    for (const block of added) {
      const index = removed.findIndex(
        (old) => old.type === block.type && old.heading === block.heading,
      );
      if (index >= 0) {
        const [old] = removed.splice(index, 1);
        changes.push(
          entry(block, "changed", [
            { name: "text", before: show(old.text), after: show(block.text) },
          ]),
        );
      } else changes.push(entry(block, "added"));
    }
    for (const old of removed) changes.push(entry(old, "removed"));
    removed = [];
    added = [];
  };
  for (const [op, i, j] of script) {
    if (op === "=") settle();
    else if (op === "-") removed.push(was[i]);
    else added.push(now[op === "+" ? i : j]);
  }
  settle();
  return changes;
}

/** The largest stored digest: migration 042's CHECK on `octet_length(digest::text)`. */
const MAX_DIGEST_BYTES = 65536;

/**
 * Text PostgreSQL accepts in a jsonb: a clipped string can end in half a
 * surrogate pair and source text may hold NUL, both of which jsonb refuses.
 */
function storableText(text, max) {
  return clip(text, max).toWellFormed().replaceAll("\0", "\uFFFD");
}

/** The bytes of `value` as PostgreSQL prints a jsonb (", " and ": " separators). */
export function jsonbBytes(value) {
  const print = (v) => {
    if (Array.isArray(v)) return `[${v.map(print).join(", ")}]`;
    if (isRecord(v))
      return `{${Object.entries(v)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => `${JSON.stringify(key)}: ${print(item)}`)
        .join(", ")}}`;
    return JSON.stringify(v);
  };
  return Buffer.byteLength(print(value), "utf8");
}

/**
 * The stored digest of a revision's changes (bounded): every text is
 * clipped, and items, then headings, are dropped from the end (`truncated`)
 * until the digest fits MAX_DIGEST_BYTES.
 */
export function digestOf(changes) {
  const counts = { added: 0, changed: 0, removed: 0 };
  for (const change of changes) counts[change.change] += 1;
  const headings = [...new Set(changes.map((c) => c.heading).filter((h) => h))];
  const digest = {
    version: 1,
    ...counts,
    items: changes.slice(0, MAX_ITEMS).map((c) => ({
      kind: c.kind === "block" ? c.blockType : c.kind,
      change: c.change,
      id: c.id == null ? null : storableText(c.id, MAX_NAME),
      name: storableText(c.name, MAX_NAME),
      ...(c.kind === "block"
        ? {
            heading:
              c.heading == null ? null : storableText(c.heading, MAX_NAME),
          }
        : {}),
    })),
    headings: headings
      .slice(0, MAX_HEADINGS)
      .map((heading) => storableText(heading, MAX_NAME)),
    truncated: changes.length > MAX_ITEMS || headings.length > MAX_HEADINGS,
  };
  while (jsonbBytes(digest) > MAX_DIGEST_BYTES) {
    if (digest.items.length) digest.items.pop();
    else if (digest.headings.length) digest.headings.pop();
    else break;
    digest.truncated = true;
  }
  return digest;
}

function lineSection(lines, index, markdown) {
  for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
    const line = lines[i];
    if (markdown) {
      const heading = HEADING.exec(line);
      if (heading) return clip(heading[2].replace(ANCHOR, ""), MAX_NAME);
    } else if (/^[A-Za-z_][\w-]*:/.test(line)) return clip(line, MAX_NAME);
  }
  return null;
}

/**
 * Unified hunks between two texts, three lines of context: each
 * `{oldStart, oldLines, newStart, newLines, section, lines}` with lines
 * prefixed " ", "-" or "+". At most MAX_HUNK_LINES lines in all;
 * `truncated` says when more were left out.
 */
export function lineHunks(before, after, { markdown = false } = {}) {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  let script = editScript(a, b);
  if (script === null) {
    // Past the edit bound: one hunk for everything after the common prefix.
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start])
      start++;
    script = Array.from({ length: start }, (_, k) => ["=", k, k]);
    for (let k = start; k < a.length; k++) script.push(["-", k]);
    for (let k = start; k < b.length; k++) script.push(["+", k]);
  }
  const hunks = [];
  let total = 0;
  let truncated = false;
  let i = 0;
  while (i < script.length) {
    if (script[i][0] === "=") {
      i++;
      continue;
    }
    let from = Math.max(0, i - CONTEXT);
    while (from < i && script[from][0] !== "=") from++;
    let to = i;
    let lastChange = i;
    while (to < script.length) {
      if (script[to][0] !== "=") lastChange = to;
      else if (to - lastChange > 2 * CONTEXT) break;
      to++;
    }
    const end = Math.min(script.length, lastChange + CONTEXT + 1);
    const ops = script.slice(from, end);
    const oldStart = firstIndex(ops, a.length, 1);
    const newStart = firstIndex(ops, b.length, 2);
    const lines = [];
    for (const [op, x, y] of ops) {
      if (total >= MAX_HUNK_LINES) {
        truncated = true;
        break;
      }
      total++;
      if (op === "=") lines.push(` ${clip(a[x], MAX_LINE)}`);
      else if (op === "-") lines.push(`-${clip(a[x], MAX_LINE)}`);
      else lines.push(`+${clip(b[x], MAX_LINE)}`);
    }
    hunks.push({
      oldStart: oldStart + 1,
      oldLines: ops.filter((o) => o[0] !== "+").length,
      newStart: newStart + 1,
      newLines: ops.filter((o) => o[0] !== "-").length,
      section: lineSection(a, oldStart - 1, markdown),
      lines,
    });
    if (truncated) break;
    i = end;
  }
  return { hunks, truncated };
}
/** The 0-based first old (side 1) or new (side 2) line a hunk's ops touch. */
function firstIndex(ops, length, side) {
  for (const op of ops) {
    if (op[0] === "=") return op[side];
    if (side === 1 && op[0] === "-") return op[1];
    if (side === 2 && op[0] === "+") return op[1];
  }
  return length;
}

/**
 * The content engine the diagram elements come from (as comment-anchors.mjs
 * loads it); tests inject one. A digest is derived data: when the engine
 * cannot load, the revision is saved without one.
 */
let loadEngine = () => import("../../.managed/content-engine.mjs");
let enginePromise;
export function useDigestEngine(load) {
  if (typeof load !== "function") throw new TypeError("Invalid engine loader.");
  loadEngine = load;
  enginePromise = undefined;
}
export async function digestEngine() {
  if (!enginePromise)
    enginePromise = Promise.resolve()
      .then(() => loadEngine())
      .catch((error) => {
        enginePromise = undefined;
        throw error;
      });
  return enginePromise;
}

/** The structured changes between two texts of one document kind. */
export async function changesFor(kind, before, after) {
  if (kind === "doc") return documentChanges(before, after);
  if (kind === "diagram" || kind === "component")
    return diagramChanges(await digestEngine(), before, after);
  // DG-541: compared, but not stored as a digest (`DIGEST_KINDS`).
  if (kind === "whiteboard") return whiteboardChanges(before, after);
  return null;
}

const DIGEST_KINDS = new Set(["diagram", "component", "doc"]);

/**
 * A skipped digest is logged without user text; tests replace the logger.
 */
let logDigestSkipped = (entry) => console.log(JSON.stringify(entry));
export function useDigestLogger(log) {
  if (typeof log !== "function") throw new TypeError("Invalid digest logger.");
  logDigestSkipped = log;
}

/** Whether PostgreSQL stores `digest` under migration 042's CHECK. */
function storable(digest) {
  const texts = [
    ...digest.items.flatMap((item) => [item.id, item.name, item.heading]),
    ...digest.headings,
  ].filter((text) => typeof text === "string");
  return (
    jsonbBytes(digest) <= MAX_DIGEST_BYTES &&
    texts.every((text) => text.isWellFormed() && !text.includes("\0"))
  );
}

/**
 * The digest of a revision event against its parent, or null. A comparison
 * that fails, or a digest the column would refuse, is logged and skipped:
 * a failed comparison never fails the save. Database errors (reading the
 * parent) are not caught: the transaction is lost then anyway.
 */
export async function revisionDigest(tx, event) {
  if (!DIGEST_KINDS.has(event.kind)) return null;
  let before = "";
  if (event.parentRevisionId) {
    const parent = await tx.query(
      "SELECT source_bytes FROM revisions WHERE id=$1 AND document_id=$2",
      [event.parentRevisionId, event.documentId],
    );
    if (!parent.rows[0]) return null;
    before = Buffer.from(parent.rows[0].source_bytes).toString("utf8");
  }
  const after = Buffer.from(event.sourceBytes).toString("utf8");
  try {
    const changes = await changesFor(event.kind, before, after);
    if (!changes) return null;
    const digest = digestOf(changes);
    if (!storable(digest)) throw new RangeError("Digest not storable.");
    return digest;
  } catch (error) {
    logDigestSkipped({
      level: "warn",
      event: "history-digest-skipped",
      revisionId: event.revisionId ?? null,
      reason: String(error?.code ?? error?.name ?? "error").slice(0, 64),
    });
    return null;
  }
}

registerRevisionHook({
  name: "history.digest",
  async afterRevision(tx, event) {
    const digest = await revisionDigest(tx, event);
    if (digest === null) return;
    // A schema before migration 042 has no digest table: no digest.
    if (!(await historySchema(tx)).digests) return;
    await tx.query(
      "INSERT INTO revision_digests(revision_id,digest) VALUES($1,$2::jsonb)",
      [event.revisionId, JSON.stringify(digest)],
    );
  },
});
