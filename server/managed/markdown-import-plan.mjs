import { createHash } from "node:crypto";
import {
  boundedYaml,
  frontMatterOf,
  inspectDocument,
} from "./document-inspection.mjs";
import { HEADING_ID_PATTERN } from "./document-references.mjs";
import { formatDocumentLink } from "./research-bundle.mjs";

/**
 * DG-201: the pure part of a Markdown folder import. No I/O, no database, no
 * policy: markdown-import-services.mjs reads the upload, decides access and
 * writes; this module classifies paths, reads titles and links, rewrites links
 * and digests a plan.
 *
 * Paths. An entry path is the ZIP entry name (ooxml-package.mjs has already
 * refused unsafe names: no `..`, `.` or empty segments, no leading `/`, no
 * backslash, no drive letter, no NUL, unique ignoring case). Junk is ignored
 * silently and never listed: a path whose first segment is `__MACOSX` or that
 * has any segment starting with `.` (`.DS_Store`, `.git/`, `._x`). Only a file
 * whose name ends in `.md` (ignoring case) can become a document; `index.md`
 * and `log.md` in any folder (ignoring case) are generated files and skipped.
 *
 * Links. Only the Markdown body is read: not the front matter, not fenced code
 * (3 or more backticks or tildes indented at most 3 spaces, as
 * document-references.mjs reads fences), not inline code spans. The forms read
 * are inline links and images on one line, `[t](target)`, `[t](<target>)` and
 * `[t](target "title")`, and reference definitions `[id]: target` (a footnote
 * `[^id]:` is not one). Indented code and links spanning lines are not
 * recognised. A target is relative when it has no scheme and does not start
 * with `#`, `/` or `ws/`; it is resolved against the file's folder (backslash
 * escapes removed, then percent-decoded) and must stay inside the upload. A
 * relative target naming a document of this import (a path in `documents`)
 * becomes `ws/<id>`, with its fragment as `#section:<fragment>` when the
 * fragment is a heading id (`HEADING_ID_PATTERN`), else without a fragment.
 * Every other relative target is left byte for byte and reported with its
 * 1-based line. Nothing outside a rewritten target changes.
 */

export const MARKDOWN_IMPORT_LIMITS = Object.freeze({
  /** Content Markdown files (not index.md or log.md) per import. */
  maxMarkdownFiles: 1000,
  /** Total declared bytes of those files, too-large ones excluded. */
  maxMarkdownBytes: 50_000_000,
  /** A larger Markdown file is skipped as too-large. */
  maxFileBytes: 2_000_000,
  /** Entries of `otherFiles`, each at most `maxPathBytes`. */
  maxOtherFiles: 5000,
  maxPathBytes: 1024,
  /** Links to fix listed per item; the summary counts them all. */
  maxListedLinks: 100,
  /** A listed target is cut to this many code points. */
  maxTargetChars: 512,
});

export const MARKDOWN_PLAN_VERSION = 1;

const lowerBase = (path) => path.split("/").at(-1).toLowerCase();

/** Whether `path` is junk an import ignores without listing it. */
export function isJunkPath(path) {
  const segments = path.split("/");
  return segments[0] === "__MACOSX" || segments.some((s) => s.startsWith("."));
}

/** Whether `path` is a valid `otherFiles` entry (same shape as a safe entry name). */
export function validOtherPath(path) {
  if (typeof path !== "string" || path === "" || !path.isWellFormed())
    return false;
  if (Buffer.byteLength(path) > MARKDOWN_IMPORT_LIMITS.maxPathBytes)
    return false;
  if (
    path.includes("\\") ||
    [...path].some((ch) => ch.codePointAt(0) < 32 || ch === "\u007f") ||
    path.startsWith("/")
  )
    return false;
  if (/^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/**
 * The class of one non-junk entry: `{ kind: "markdown" }` for a content file,
 * or `{ kind: "skip", reason }` (`generated-index`, `generated-log`,
 * `not-markdown`, `too-large`). `size` is the declared byte size or null.
 */
export function classifyPath(path, size = null) {
  const base = lowerBase(path);
  if (!base.endsWith(".md")) return { kind: "skip", reason: "not-markdown" };
  if (base === "index.md") return { kind: "skip", reason: "generated-index" };
  if (base === "log.md") return { kind: "skip", reason: "generated-log" };
  if (size !== null && size > MARKDOWN_IMPORT_LIMITS.maxFileBytes)
    return { kind: "skip", reason: "too-large" };
  return { kind: "markdown" };
}

/** Exact UTF-8 text of `bytes` (a BOM kept), or null when the bytes do not round-trip. */
export function decodeMarkdown(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return null;
  }
  return Buffer.from(text, "utf8").equals(Buffer.from(bytes)) ? text : null;
}

export function contentHash(text) {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

const controlChar = (ch) => {
  const code = ch.codePointAt(0);
  return code < 32 || (code >= 127 && code < 160);
};
/** A document title as the YAML import bounds one (512 code points, 2,048 bytes), or null. */
export function boundedTitle(value) {
  if (typeof value !== "string") return null;
  const cleaned = [...value.trim()]
    .filter((ch) => !controlChar(ch))
    .join("")
    .trim();
  if (!cleaned.length || !cleaned.isWellFormed()) return null;
  let out = [...cleaned].slice(0, 512).join("");
  while (Buffer.byteLength(out) > 2048) out = [...out].slice(0, -1).join("");
  return out.length ? out : null;
}

/** Lines of `text` from `start`: `{ line, start, end }`, a CR before LF not part of `line`. */
function* linesFrom(text, start) {
  let at = start;
  while (at < text.length) {
    const nl = text.indexOf("\n", at);
    const stop = nl === -1 ? text.length : nl;
    const raw = text.slice(at, stop);
    yield { line: raw.endsWith("\r") ? raw.slice(0, -1) : raw, start: at };
    if (nl === -1) return;
    at = nl + 1;
  }
}

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/**
 * The body lines of `text` that are not fenced code, with their offsets.
 * An unclosed front matter leaves no body.
 */
function proseLines(text) {
  const front = frontMatterOf(text);
  if (front && !front.closed) return [];
  const start = front ? front.end : text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const out = [];
  let fence = null;
  for (const l of linesFrom(text, start)) {
    if (fence) {
      const close = FENCE.exec(l.line);
      if (
        close &&
        close[2][0] === fence.char &&
        close[2].length >= fence.length &&
        close[3].trim() === ""
      )
        fence = null;
      continue;
    }
    const open = FENCE.exec(l.line);
    if (open && !(open[2][0] === "`" && open[3].includes("`"))) {
      fence = { char: open[2][0], length: open[2].length };
      continue;
    }
    out.push(l);
  }
  return out;
}

/**
 * The title: front matter `title` (a string), else the first `# ` heading, else the file name.
 * DG-443: a front matter past the YAML write bounds (document-inspection.mjs `boundedYaml`) is
 * unreadable and never parsed, so the heading or file name names the document.
 */
export function markdownTitle(text, path) {
  const front = frontMatterOf(text);
  if (front?.closed) {
    let read;
    try {
      read = boundedYaml(front.yaml);
    } catch {
      read = { ok: false };
    }
    const value = read.ok ? read.value : null;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const title = boundedTitle(value.title);
      if (title) return title;
    }
  }
  for (const { line } of proseLines(text)) {
    const heading = /^ {0,3}#(?:[ \t]+(.*))?$/.exec(line);
    if (!heading) continue;
    const content = (heading[1] ?? "")
      .replace(/[ \t]+\{#[^}]*\}[ \t]*$/, "")
      .replace(/(?:^|[ \t]+)#+[ \t]*$/, "");
    const title = boundedTitle(content);
    if (title) return title;
    break;
  }
  const stem = path.split("/").at(-1).replace(/\.md$/i, "");
  return boundedTitle(stem) ?? "Imported document";
}

/** Offsets [start, end) of inline code spans in `line`. */
function codeSpans(line) {
  const spans = [];
  let at = 0;
  while (at < line.length) {
    if (line[at] === "\\") {
      at += 2;
      continue;
    }
    if (line[at] !== "`") {
      at += 1;
      continue;
    }
    let n = 0;
    while (line[at + n] === "`") n += 1;
    let close = -1;
    for (let j = at + n; j < line.length;) {
      if (line[j] !== "`") {
        j += 1;
        continue;
      }
      let m = 0;
      while (line[j + m] === "`") m += 1;
      if (m === n) {
        close = j;
        break;
      }
      j += m;
    }
    if (close === -1) {
      at += n;
      continue;
    }
    spans.push([at, close + n]);
    at = close + n;
  }
  return spans;
}

/**
 * The destination after `(` at `at` in `line`: `{ start, end, close }` (the
 * destination's offsets, inside `<>` when angled, and the offset after `)`),
 * or null when the text is not an inline link's destination.
 */
function destinationAt(line, at) {
  let i = at;
  while (line[i] === " " || line[i] === "\t") i += 1;
  let start, end;
  if (line[i] === "<") {
    start = i + 1;
    let j = start;
    while (j < line.length && line[j] !== ">" && line[j] !== "<") {
      if (line[j] === "\\") j += 1;
      j += 1;
    }
    if (line[j] !== ">") return null;
    end = j;
    i = j + 1;
  } else {
    start = i;
    let depth = 0;
    while (i < line.length) {
      const ch = line[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === " " || ch === "\t") break;
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        if (depth === 0) break;
        depth -= 1;
      }
      i += 1;
    }
    if (depth !== 0) return null;
    end = Math.min(i, line.length);
  }
  while (line[i] === " " || line[i] === "\t") i += 1;
  if (line[i] === '"' || line[i] === "'" || line[i] === "(") {
    if (i === end) return null;
    const closer = line[i] === "(" ? ")" : line[i];
    let j = i + 1;
    while (j < line.length && line[j] !== closer) {
      if (line[j] === "\\") j += 1;
      j += 1;
    }
    if (line[j] !== closer) return null;
    i = j + 1;
    while (line[i] === " " || line[i] === "\t") i += 1;
  }
  if (line[i] !== ")") return null;
  return { start, end, close: i + 1 };
}

const REFERENCE_DEFINITION = /^( {0,3})\[((?:[^\]\\]|\\.)+)\]:[ \t]*/;

/**
 * Every link destination in the body of `text`: `{ start, end, target, line }`,
 * offsets into `text`, `target` the destination exactly as written and `line`
 * 1-based. In order of appearance.
 */
export function scanLinks(text) {
  const found = [];
  const lineStarts = [];
  for (const l of proseLines(text)) {
    const { line, start: offset } = l;
    const spans = codeSpans(line);
    const inCode = (i) => spans.some(([a, b]) => i >= a && i < b);
    const definition = REFERENCE_DEFINITION.exec(line);
    if (definition && !definition[2].startsWith("^") && !inCode(0)) {
      let s = definition[0].length,
        e;
      if (line[s] === "<") {
        const close = line.indexOf(">", s + 1);
        if (close !== -1) {
          s += 1;
          e = close;
        }
      } else {
        e = s;
        while (e < line.length && line[e] !== " " && line[e] !== "\t") e += 1;
      }
      if (e !== undefined && e > s)
        found.push({
          start: offset + s,
          end: offset + e,
          target: line.slice(s, e),
        });
      lineStarts.push(offset);
      continue;
    }
    const open = [];
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (inCode(i)) continue;
      if (ch === "[") open.push(i);
      else if (ch === "]" && open.length) {
        open.pop();
        if (line[i + 1] !== "(") continue;
        const d = destinationAt(line, i + 2);
        if (!d) continue;
        if (d.end > d.start)
          found.push({
            start: offset + d.start,
            end: offset + d.end,
            target: line.slice(d.start, d.end),
          });
        open.length = 0;
        i = d.close - 1;
      }
    }
  }
  if (!found.length) return found;
  // 1-based line numbers over the whole text, front matter included.
  let line = 1,
    at = 0;
  for (const link of found) {
    for (; at < link.start; at += 1) if (text[at] === "\n") line += 1;
    link.line = line;
  }
  return found;
}

/** Whether `target` is relative: no scheme and not `#`, `/` or `ws/` first. */
export function isRelativeTarget(target) {
  if (target === "" || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) return false;
  return !(
    target.startsWith("#") ||
    target.startsWith("/") ||
    target.startsWith("ws/")
  );
}

const unescape = (value) => value.replace(/\\([!-/:-@[-`{-~])/g, (_, ch) => ch);

/**
 * Resolves the relative `target` of a link in the file `fromPath`: `{ path,
 * fragment }` (`fragment` decoded, or null when there is none or it does not
 * decode), or null when the target has a query, does not decode, names a
 * folder or leaves the upload.
 */
export function resolveRelative(fromPath, target) {
  const raw = unescape(target);
  const hash = raw.indexOf("#");
  const pathPart = hash === -1 ? raw : raw.slice(0, hash);
  const fragmentPart = hash === -1 ? null : raw.slice(hash + 1);
  if (pathPart === "" || pathPart.includes("?")) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return null;
  }
  if (
    decoded.includes("\\") ||
    decoded.includes("\u0000") ||
    decoded.endsWith("/")
  )
    return null;
  const stack = fromPath.split("/").slice(0, -1);
  for (const segment of decoded.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (!stack.length) return null;
      stack.pop();
    } else stack.push(segment);
  }
  if (!stack.length) return null;
  let fragment = null;
  if (fragmentPart !== null && fragmentPart !== "") {
    try {
      fragment = decodeURIComponent(fragmentPart);
    } catch {
      fragment = null;
    }
  }
  return { path: stack.join("/"), fragment };
}

/** The `ws/` link for document `documentId` and a decoded `fragment`. */
export function documentLink(documentId, fragment) {
  return formatDocumentLink(
    fragment !== null && HEADING_ID_PATTERN.test(fragment)
      ? { documentId, section: fragment }
      : { documentId },
  );
}

const cut = (value) =>
  [...value].slice(0, MARKDOWN_IMPORT_LIMITS.maxTargetChars).join("");

/**
 * Rewrites the links of the file `path` whose `text` is given. `documentFor(p)`
 * returns the document id a relative path `p` resolves to, or null. Returns
 * `{ text, linksToFix, linkCount, rewritten }`: the new text, at most
 * `maxListedLinks` targets to fix with their lines, how many there are, and
 * the ids the rewritten links name.
 */
export function rewriteLinks(text, path, documentFor) {
  const links = scanLinks(text);
  const toFix = [];
  const replacements = [];
  const rewritten = new Set();
  for (const link of links) {
    if (!isRelativeTarget(link.target)) continue;
    const resolved = resolveRelative(path, link.target);
    const id = resolved ? documentFor(resolved.path) : null;
    if (id) {
      replacements.push({
        ...link,
        value: documentLink(id, resolved.fragment),
      });
      rewritten.add(id);
    } else toFix.push({ target: cut(link.target), line: link.line });
  }
  let out = text;
  for (const r of replacements.reverse())
    out = out.slice(0, r.start) + r.value + out.slice(r.end);
  return {
    text: out,
    linksToFix: toFix.slice(0, MARKDOWN_IMPORT_LIMITS.maxListedLinks),
    linkCount: toFix.length,
    rewritten: [...rewritten],
  };
}

/** Whether the rewritten `text` would be a valid document (else a private draft that needs fixing). */
export function needsFixing(text) {
  return !inspectDocument(text).valid;
}

/** The folder paths that hold `paths` (each a file path), parents first. */
export function foldersOf(paths) {
  const out = new Set();
  for (const p of paths) {
    const segments = p.split("/").slice(0, -1);
    for (let i = 1; i <= segments.length; i += 1)
      out.add(segments.slice(0, i).join("/"));
  }
  return [...out].sort(
    (a, b) =>
      a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0),
  );
}

/**
 * The plan digest: the target folder, the folders and every item's decision
 * and source hash, never an id the apply allocates.
 */
export function planDigest({ folderId, folders, items }) {
  const canonical = JSON.stringify({
    version: MARKDOWN_PLAN_VERSION,
    folderId,
    folders: folders.map((f) => [f.path, f.action]),
    items: items.map((i) => [
      i.path,
      i.action,
      i.reason ?? null,
      i.sourceHash ?? null,
      i.title ?? null,
      i.visibility ?? null,
      i.needsFixing ?? null,
      i.documentId ?? null,
      i.headRevisionId ?? null,
      i.changedInAtlas ?? null,
      (i.linksToFix ?? []).map((l) => [l.target, l.line]),
      i.linkCount ?? 0,
    ]),
  });
  return `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}
