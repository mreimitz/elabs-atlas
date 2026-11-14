/**
 * Research bundles (DG-146; RS-10 §2 and §13): one Markdown document holding
 * a topic and a tree of parts. The part markers and part front matter are
 * read by the shared parser (document-references.mjs, "Parts"); this module
 * gives their structure (the topic and the parts with their ranges, one part
 * by path, the parts in reading order) and reads and writes document links.
 * Pure: no Node APIs, no Buffer, no React and no I/O, so the browser imports
 * it exactly as the server does. It reads YAML only through a reader the
 * caller passes (it imports no YAML library). Offsets are JavaScript string
 * indices, as in document-references.mjs.
 *
 * Exports
 * - `RESEARCH_BUNDLE_RULES` the OKF rules table (below) and
 *   `researchBundleDiagnostics(text, { readYaml, parsed })` the rules'
 *   diagnostics of every part (below); `topLevelKey(line)` the key a YAML
 *   line writes, in linear time (the browser's front-matter lines use it too).
 * - `bundleParts(text, parsed?)` `{ topic, parts }`: every boundary in text
 *   order, including those with a null path and later duplicates.
 * - `bundlePart(text, path, parsed?)` the first part with that path, or null.
 * - `bundlePartsInReadingOrder(text, parsed?)` the topic, then the part tree
 *   depth first (see its comment): THE reading order of a bundle.
 * - `parseDocumentLink(value)` / `formatDocumentLink(link)` the `ws/` link
 *   forms of RS-10 §2.
 *
 * `parsed` is `parseDocumentBody(text, documentBodyStart(text))`; pass it
 * when it is at hand to avoid a second parse.
 */
import {
  HEADING_ID_PATTERN,
  documentBodyStart,
  documentReferenceOf,
  isBundlePartPath,
  parseDocumentBody,
} from "./document-references.mjs";

const parsedParts = (text, parsed) => {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  return (parsed ?? parseDocumentBody(text, documentBodyStart(text))).parts;
};

/** A copy of a parse's part entry, marked as a part. */
const partEntry = (part) => {
  const entry = {
    kind: "part",
    path: part.path,
    start: part.start,
    markerRange: [...part.markerRange],
    frontMatter: part.frontMatter
      ? { ...part.frontMatter, yamlRange: [...part.frontMatter.yamlRange] }
      : null,
    bodyStart: part.bodyStart,
    end: part.end,
  };
  if (part.directive !== undefined) entry.directive = part.directive;
  return entry;
};

/**
 * The topic and every part of `text`. The topic runs from the start of the
 * text (its front matter is the topic's) to the first boundary; its body
 * starts after the document front matter (`documentBodyStart`). The parts
 * are every boundary in text order, those with a null path and later
 * duplicates included.
 */
export function bundleParts(text, parsed) {
  const parts = parsedParts(text, parsed);
  const end = parts.length ? parts[0].start : text.length;
  return {
    topic: {
      kind: "topic",
      path: null,
      start: 0,
      bodyStart: Math.min(documentBodyStart(text), end),
      end,
    },
    parts: parts.map(partEntry),
  };
}

/** The first part of `text` whose path is `path`, or null. */
export function bundlePart(text, path, parsed) {
  const parts = parsedParts(text, parsed);
  if (typeof path !== "string") return null;
  const part = parts.find((p) => p.path === path);
  return part ? partEntry(part) : null;
}

/**
 * The single entry point for "the parts of a bundle in reading order"
 * (DG-141's export and every other reader of a whole bundle use it): the
 * topic first, then the part tree depth first.
 *
 * Paths form a tree by their segments: `notes/a` is the parent of
 * `notes/a/x`, and a folder with no part of its own (such as `notes`) is an
 * implicit node that contributes only its children. A node's own part comes
 * before its children. Siblings, at every level including the first, follow
 * their first appearance in the text: a node appears where its own part or
 * the first part below it does, whichever comes first. A part with a null
 * path, and every later part repeating an earlier path, is left out.
 */
export function bundlePartsInReadingOrder(text, parsed) {
  const parts = parsedParts(text, parsed);
  // Only the first boundary decides the topic; only kept parts are copied.
  const { topic } = bundleParts(text, { parts: parts.slice(0, 1) });
  const root = { part: null, children: new Map() };
  for (const part of parts) {
    if (part.path === null) continue;
    let node = root;
    for (const segment of part.path.split("/")) {
      if (!node.children.has(segment))
        node.children.set(segment, { part: null, children: new Map() });
      node = node.children.get(segment);
    }
    if (!node.part) node.part = partEntry(part);
  }
  const order = [topic];
  const walk = (node) => {
    if (node.part) order.push(node.part);
    for (const child of node.children.values()) walk(child);
  };
  walk(root);
  return order;
}

const LINK_PREFIX_LENGTH = "ws/".length + 36;
// ws/ + uuid + #part: + 512 + /section: + 64; anything longer is no link.
const MAX_LINK_LENGTH = 1024;
const PART_LINK = /^#part:([^:#]+)(?:\/section:(.*))?$/s;

/**
 * Reads a document link (RS-10 §2): `ws/<id>`, `ws/<id>#part:<path>`,
 * `ws/<id>#section:<id>` or `ws/<id>#part:<path>/section:<id>`, `<id>` a
 * document id as `documentReferenceOf` accepts it (a lower-case canonical
 * UUID), `<path>` a part path (`isBundlePartPath`) and the section a heading
 * id (`HEADING_ID_PATTERN`). A path segment never holds `:`, so the combined
 * form is unambiguous. Returns `{ documentId }` with `part` and `section`
 * only when present, or null for anything else (another fragment such as
 * `#step:`, `#node:` or `#documentation`, trailing text). DG-147's links to
 * a section use the `#section:` form from this function.
 */
export function parseDocumentLink(value) {
  if (typeof value !== "string" || value.length > MAX_LINK_LENGTH) return null;
  const reference = documentReferenceOf(value.slice(0, LINK_PREFIX_LENGTH));
  if (reference?.form !== "ws") return null;
  const link = { documentId: reference.documentId };
  const fragment = value.slice(LINK_PREFIX_LENGTH);
  if (fragment === "") return link;
  if (fragment.startsWith("#section:")) {
    const section = fragment.slice("#section:".length);
    return HEADING_ID_PATTERN.test(section) ? { ...link, section } : null;
  }
  const match = PART_LINK.exec(fragment);
  if (!match || !isBundlePartPath(match[1])) return null;
  if (match[2] === undefined) return { ...link, part: match[1] };
  return HEADING_ID_PATTERN.test(match[2])
    ? { ...link, part: match[1], section: match[2] }
    : null;
}

/**
 * Writes a document link: the inverse of `parseDocumentLink`, so
 * `parseDocumentLink(formatDocumentLink(link))` gives `link` back and
 * `formatDocumentLink(parseDocumentLink(value))` gives `value`. A `part` or
 * `section` that is undefined or null is left out. Throws a TypeError when
 * `documentId`, `part` or `section` is not valid.
 */
export function formatDocumentLink({ documentId, part, section } = {}) {
  const reference =
    typeof documentId === "string"
      ? documentReferenceOf(`ws/${documentId}`)
      : null;
  if (reference?.form !== "ws")
    throw new TypeError(
      "documentId must be a document id (a lower-case UUID).",
    );
  const hasPart = part !== undefined && part !== null;
  const hasSection = section !== undefined && section !== null;
  if (hasPart && !isBundlePartPath(part))
    throw new TypeError(
      "part must be a part path under notes, outputs or sources.",
    );
  if (
    hasSection &&
    (typeof section !== "string" || !HEADING_ID_PATTERN.test(section))
  )
    throw new TypeError("section must be a heading id.");
  const base = `ws/${documentId}`;
  if (hasPart)
    return hasSection
      ? `${base}#part:${part}/section:${section}`
      : `${base}#part:${part}`;
  return hasSection ? `${base}#section:${section}` : base;
}

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
};

/**
 * The OKF rules of a research bundle (RS-10 §7), copied from the repository's
 * `.claude/okf/okf-profile.json` (a unit test keeps them equal; the profile is
 * never read at run time). One entry for the topic and one per part folder
 * (the first segment of a part path): the `type` its front matter must name,
 * the `statuses` it may have, and whether its body needs a level-1
 * `# Citations` heading (the profile's `citation_required_types`). Deeply
 * frozen data, so DG-141's export and the document kinds read the same table.
 */
export const RESEARCH_BUNDLE_RULES = deepFreeze({
  topic: {
    type: "Research Topic",
    statuses: ["planned", "active", "blocked", "done", "archived"],
    citations: false,
  },
  notes: {
    type: "Research Note",
    statuses: ["draft", "review", "final", "archived"],
    citations: true,
  },
  outputs: {
    type: "Research Output",
    statuses: ["draft", "review", "final", "archived"],
    citations: true,
  },
  sources: {
    type: "Source Reference",
    statuses: ["captured", "verified", "superseded", "archived"],
    citations: false,
  },
});

/** At most this many diagnostics from `researchBundleDiagnostics` (see there). */
export const RESEARCH_BUNDLE_DIAGNOSTIC_LIMIT = 200;

const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
// A top-level key at the start of a YAML line; read through topLevelKey only.
const TOP_LEVEL_KEY =
  /^(?:"([^"]*)"\s*|'([^']*)'\s*|([^\s#'"-][^:]*)):(?:\s|$)/;

/**
 * The key a YAML line writes at its top level (`name:`, `"name":`, `'name':`, the key without
 * its trailing blanks), or null. Linear in the line's length: a plain key is read greedily up to
 * the line's first colon and trimmed after, so a long line without a colon is never scanned once per
 * character (the lazy form this replaces was quadratic on such a line). The browser's front-matter
 * field lines use it too, so both sides read keys by one rule.
 */
export function topLevelKey(line) {
  const key = TOP_LEVEL_KEY.exec(line);
  return key ? (key[1] ?? key[2] ?? key[3].trimEnd()) : null;
}

const named = (values) =>
  values.length === 1
    ? `\`${values[0]}\``
    : `${values
        .slice(0, -1)
        .map((v) => `\`${v}\``)
        .join(", ")} or \`${values.at(-1)}\``;
const filled = (value) => typeof value === "string" && value.trim() !== "";
const absent = (value) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "");

/** A `YYYY-MM-DDTHH:MM:SSZ` text naming a real UTC date and time. */
function validTimestamp(value) {
  const match = typeof value === "string" ? TIMESTAMP.exec(value) : null;
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  if (hour > 23 || minute > 59 || second > 59) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** The YAML read through the caller's reader; a read-budget error is unreadable. */
function readPartYaml(readYaml, yaml) {
  try {
    const read = readYaml(yaml);
    return read && read.ok ? { ok: true, value: read.value } : { ok: false };
  } catch (error) {
    if (error?.code !== "read-budget-exceeded") throw error;
    return { ok: false };
  }
}

/** The line of top-level key `name` in the part's YAML, without its line ending; else null. */
function fieldLine(text, yamlRange, name) {
  for (let at = yamlRange[0]; at < yamlRange[1];) {
    const newline = text.indexOf("\n", at);
    const next =
      newline === -1 || newline >= yamlRange[1] ? yamlRange[1] : newline + 1;
    let end =
      newline === -1 || newline >= yamlRange[1] ? yamlRange[1] : newline;
    if (end > at && text[end - 1] === "\r") end--;
    if (topLevelKey(text.slice(at, end)) === name) return [at, end];
    at = next;
  }
  return null;
}

/** The problem of one front-matter field of a part, as `[code, message]`, or null. */
function fieldProblem(rules, folder, name, value) {
  const under = `A part under \`${folder}\``;
  switch (name) {
    case "type":
      if (absent(value))
        return [
          "missing-field",
          `${under} needs \`type\` in its front matter, as ${named([rules.type])}.`,
        ];
      if (value === rules.type) return null;
      return value === RESEARCH_BUNDLE_RULES.topic.type
        ? [
            "not-in-enum",
            `A bundle has one topic, its front matter: ${under.toLowerCase()} needs \`type\` to be ${named([rules.type])}.`,
          ]
        : [
            "not-in-enum",
            `${under} needs \`type\` to be ${named([rules.type])}.`,
          ];
    case "title":
      if (absent(value))
        return ["missing-field", "A part needs `title` in its front matter."];
      return typeof value === "string"
        ? null
        : ["wrong-field-type", "A part needs `title` to be text."];
    case "description":
      if (absent(value))
        return [
          "missing-field",
          "A part needs `description` in its front matter, as one line of text.",
        ];
      return typeof value === "string" && !value.includes("\n")
        ? null
        : [
            "wrong-field-type",
            "A part needs `description` to be one line of text.",
          ];
    case "tags":
      if (
        value === undefined ||
        value === null ||
        (Array.isArray(value) && !value.length)
      )
        return [
          "missing-field",
          "A part needs `tags` in its front matter, as a list of one or more texts.",
        ];
      return Array.isArray(value) && value.every(filled)
        ? null
        : [
            "wrong-field-type",
            "A part needs `tags` to be a list of one or more texts.",
          ];
    case "status":
      if (absent(value))
        return [
          "missing-field",
          `${under} needs \`status\` in its front matter, as ${named(rules.statuses)}.`,
        ];
      return rules.statuses.includes(value)
        ? null
        : [
            "not-in-enum",
            `${under} needs \`status\` to be ${named(rules.statuses)}.`,
          ];
    case "timestamp":
      // Optional (RS-10 §7); a YAML Date or any other non-text value is
      // malformed, since its exact text cannot be shown.
      if (value === undefined || value === null) return null;
      return validTimestamp(value)
        ? null
        : [
            "wrong-field-type",
            "A part's `timestamp` must be a UTC date and time written `YYYY-MM-DDTHH:MM:SSZ`.",
          ];
  }
  return null;
}

const PART_FIELDS = Object.freeze([
  "type",
  "title",
  "description",
  "tags",
  "status",
  "timestamp",
]);

/**
 * The OKF rules' diagnostics of a research bundle's parts (DG-146): the
 * caller decides that `text` is a research document (front matter `kind:
 * research`); the topic's own fields are the research kind's
 * (document-kinds.mjs). `readYaml(yaml)` is the caller's bounded YAML reader
 * returning `{ ok, value }` (the server's `safeYaml`, the browser's
 * `readYamlValue`); one that throws an error whose `code` is
 * `read-budget-exceeded` counts as unreadable, any other error propagates.
 * `parsed` is the parse of `text` (`parseDocumentBody(text,
 * documentBodyStart(text))`), to avoid a second parse.
 *
 * Only the first part of each valid path with a closed front matter is
 * checked: a null path, a later duplicate, a marker without front matter and
 * an unclosed one are the parser's diagnostics alone. Per checked part, in
 * this order (all errors unless marked):
 *   yaml-syntax       the front matter is not readable YAML (then no field
 *                     is checked)
 *   wrong-type        the front matter is not a mapping (idem); empty front
 *                     matter is an empty mapping
 *   type              missing or blank: missing-field; anything but the
 *                     folder's type (`Research Topic` included: one topic per
 *                     bundle): not-in-enum
 *   title             missing or blank: missing-field; not text:
 *                     wrong-field-type
 *   description       missing or blank: missing-field; not text or more than
 *                     one line: wrong-field-type
 *   tags              missing, null or an empty list: missing-field; not a
 *                     list of non-blank texts: wrong-field-type
 *   status            missing or blank: missing-field; not one of the
 *                     folder's statuses: not-in-enum
 *   timestamp         optional (null is absent); else not text of the form
 *                     YYYY-MM-DDTHH:MM:SSZ naming a real UTC date and time
 *                     (a YAML Date included): wrong-field-type
 *   missing-field     WARNING: a note or output whose body has no level-1
 *                     heading with the text `Citations` (outside code; read
 *                     from the parse's headings)
 *   missing-field     WARNING: a body that is empty or only whitespace
 * Each diagnostic is `{ stage: "dialect", code, severity, path, message,
 * range }`. `path` is `parts/<part path>` for a part-level problem (the
 * front matter as a whole, the body) and `parts/<part path>:<field>` for a
 * field (a part path segment never holds `:`). `range` [start, end) is in
 * the whole text: a written field's line (without its line ending), else the
 * part's front matter from its opening to after its closing line; the
 * warnings the marker (`markerRange`). Messages are fixed text naming the
 * folder and the allowed values, never a written value or path. At most
 * RESEARCH_BUNDLE_DIAGNOSTIC_LIMIT are kept, in text order; when that drops
 * an error and keeps none, the last kept one is replaced by the first dropped
 * error, so validity never changes.
 */
export function researchBundleDiagnostics(text, { readYaml, parsed } = {}) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  if (typeof readYaml !== "function")
    throw new TypeError("readYaml must be a function.");
  const parse = parsed ?? parseDocumentBody(text, documentBodyStart(text));
  const checked = [];
  const seen = new Set();
  for (const part of parse.parts) {
    if (part.path === null || seen.has(part.path)) continue;
    seen.add(part.path);
    if (part.frontMatter?.closed) checked.push(part);
  }
  // The parts whose body holds a level-1 `Citations` heading.
  const cited = new Set();
  for (const heading of parse.headings) {
    if (heading.level !== 1 || heading.text !== "Citations") continue;
    let low = 0,
      high = checked.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const part = checked[mid];
      if (heading.range[0] < part.bodyStart) high = mid - 1;
      else if (heading.range[0] >= part.end) low = mid + 1;
      else {
        cited.add(part);
        break;
      }
    }
  }
  const found = [];
  for (const part of checked) {
    const folder = part.path.split("/", 1)[0];
    const rules = RESEARCH_BUNDLE_RULES[folder];
    const front = part.frontMatter;
    const block = [front.start, front.end];
    const push = (code, severity, path, message, range) =>
      found.push({ stage: "dialect", code, severity, path, message, range });
    const read = readPartYaml(readYaml, text.slice(...front.yamlRange));
    const value = read.ok ? (read.value ?? null) : undefined;
    if (!read.ok)
      push(
        "yaml-syntax",
        "error",
        `parts/${part.path}`,
        "A part's front matter is not readable YAML.",
        block,
      );
    else if (
      value !== null &&
      (typeof value !== "object" || Array.isArray(value))
    )
      push(
        "wrong-type",
        "error",
        `parts/${part.path}`,
        "A part's front matter must be a YAML mapping of fields.",
        block,
      );
    else
      for (const name of PART_FIELDS) {
        const own =
          value !== null && Object.hasOwn(value, name)
            ? value[name]
            : undefined;
        const problem = fieldProblem(rules, folder, name, own);
        if (problem)
          push(
            problem[0],
            "error",
            `parts/${part.path}:${name}`,
            problem[1],
            fieldLine(text, front.yamlRange, name) ?? block,
          );
      }
    if (rules.citations && !cited.has(part))
      push(
        "missing-field",
        "warning",
        `parts/${part.path}`,
        `A part under \`${folder}\` should have a \`# Citations\` section listing its sources.`,
        [...part.markerRange],
      );
    if (text.slice(part.bodyStart, part.end).trim() === "")
      push(
        "missing-field",
        "warning",
        `parts/${part.path}`,
        "A part should have body text after its front matter.",
        [...part.markerRange],
      );
  }
  if (found.length <= RESEARCH_BUNDLE_DIAGNOSTIC_LIMIT) return found;
  const kept = found.slice(0, RESEARCH_BUNDLE_DIAGNOSTIC_LIMIT);
  if (!kept.some((d) => d.severity === "error")) {
    const error = found.find((d) => d.severity === "error");
    if (error) kept[kept.length - 1] = error;
  }
  return kept;
}
