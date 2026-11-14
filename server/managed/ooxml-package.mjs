/**
 * DG-222-C: a bounded reader of Office Open XML packages (`.potx`, `.pptx`): the ZIP container and
 * the XML of its parts. Server-only (node:zlib); no dependency, no I/O. Every bound is checked
 * BEFORE anything is inflated, from the central directory alone:
 *
 * - the archive's byte length (`maxArchiveBytes`) and entry count (`maxEntries`);
 * - every entry name: at most 512 bytes of UTF-8, relative, no `..` segment, no backslash, no NUL,
 *   no drive letter, no empty segment, and no name twice (case-insensitively, as Office reads them);
 * - each entry's declared uncompressed size (`maxEntryBytes`), the sum over all entries
 *   (`maxTotalBytes`) and, for an entry over 64 KiB, its compression ratio (`maxRatio`);
 * - only `stored` and `deflate` entries, no encryption, no ZIP64, no multi-disk archive, and every
 *   local header and data range inside the archive.
 *
 * Inflating then holds each entry to its declared size (`maxOutputLength`), checks the declared
 * size and CRC-32 again, and counts the bytes inflated over the package's life against
 * `maxTotalBytes`. A violation throws `PackageError` with a stable `code` and a plain message that
 * never echoes archive bytes beyond the offending entry name.
 *
 * `parseXml(text)` is a small non-validating XML reader for package parts: elements, attributes,
 * text, CDATA, comments and processing instructions, the five named entities and numeric
 * references. A DOCTYPE is refused (no entity expansion of any kind), and so are more than
 * `maxNodes` elements or nesting deeper than `maxDepth`. Element and attribute names keep their
 * prefix (`p:sp`, `r:embed`).
 */
import { crc32, inflateRawSync } from "node:zlib";

export const PACKAGE_LIMITS = Object.freeze({
  maxArchiveBytes: 16 * 1024 * 1024,
  maxEntries: 2000,
  maxEntryBytes: 32 * 1024 * 1024,
  maxTotalBytes: 128 * 1024 * 1024,
  maxRatio: 200,
});
const RATIO_FLOOR = 64 * 1024;
const MAX_NAME_BYTES = 512;
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export class PackageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PackageError";
    this.code = code;
  }
}
const fail = (code, message) => {
  throw new PackageError(code, message);
};

/** Whether `name` is a safe relative entry name (see the module comment). */
export function safeEntryName(name) {
  if (typeof name !== "string" || name === "") return false;
  if (Buffer.byteLength(name) > MAX_NAME_BYTES) return false;
  if (/[\\\0]/.test(name) || name.startsWith("/") || /^[A-Za-z]:/.test(name))
    return false;
  const segments = name.split("/");
  // A directory entry ends in "/" (one empty last segment); no other segment may be empty.
  const body = name.endsWith("/") ? segments.slice(0, -1) : segments;
  return body.every((s) => s !== "" && s !== "." && s !== "..");
}

function findEnd(bytes) {
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let at = bytes.length - 22; at >= stop; at--)
    if (bytes.readUInt32LE(at) === EOCD) return at;
  return fail("not-a-package", "The file is not a ZIP package.");
}

/**
 * Opens the package `bytes` (a Buffer or Uint8Array) under `limits` (PACKAGE_LIMITS overridden
 * per key). Returns `{ names, has(name), size(name), read(name, max?), text(name, max?) }`;
 * `read` inflates one entry (at most `max` bytes, default the entry bound) and `text` decodes it
 * as UTF-8 with a byte-order mark dropped.
 */
export function openPackage(input, limits = {}) {
  const bound = { ...PACKAGE_LIMITS, ...limits };
  const bytes = Buffer.isBuffer(input)
    ? input
    : input instanceof Uint8Array
      ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
      : fail("not-a-package", "The file is not a ZIP package.");
  if (bytes.length > bound.maxArchiveBytes)
    fail("package-too-large", "The file is larger than an import may be.");
  if (bytes.length < 22)
    fail("not-a-package", "The file is not a ZIP package.");
  const end = findEnd(bytes);
  const disk = bytes.readUInt16LE(end + 4);
  const cdDisk = bytes.readUInt16LE(end + 6);
  const onDisk = bytes.readUInt16LE(end + 8);
  const count = bytes.readUInt16LE(end + 10);
  const cdSize = bytes.readUInt32LE(end + 12);
  const cdOffset = bytes.readUInt32LE(end + 16);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count)
    fail("unsupported-package", "Multi-part ZIP packages are not supported.");
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff)
    fail("unsupported-package", "ZIP64 packages are not supported.");
  if (count > bound.maxEntries)
    fail(
      "too-many-entries",
      "The package holds more entries than an import may read.",
    );
  if (cdOffset + cdSize > end)
    fail("corrupt-package", "The package's directory lies outside the file.");
  const entries = new Map();
  const folded = new Set();
  let total = 0;
  let at = cdOffset;
  for (let i = 0; i < count; i++) {
    if (at + 46 > cdOffset + cdSize || bytes.readUInt32LE(at) !== CENTRAL)
      fail("corrupt-package", "The package's directory is damaged.");
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const crc = bytes.readUInt32LE(at + 16);
    const compressed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const nameEnd = at + 46 + nameLength;
    if (nameEnd > cdOffset + cdSize)
      fail("corrupt-package", "The package's directory is damaged.");
    const name = bytes.toString("utf8", at + 46, nameEnd);
    at = nameEnd + extraLength + commentLength;
    if (!safeEntryName(name))
      fail(
        "unsafe-entry-name",
        `The package holds an unsafe entry name: ${JSON.stringify(name.slice(0, 80))}.`,
      );
    const key = name.toLowerCase();
    if (folded.has(key))
      fail(
        "duplicate-entry",
        `The package holds ${JSON.stringify(name)} twice.`,
      );
    folded.add(key);
    if (flags & 0x1)
      fail("encrypted-package", "Encrypted packages are not supported.");
    if (method !== 0 && method !== 8)
      fail(
        "unsupported-package",
        `Entry ${JSON.stringify(name)} uses an unsupported compression.`,
      );
    if (
      size === 0xffffffff ||
      compressed === 0xffffffff ||
      local === 0xffffffff
    )
      fail("unsupported-package", "ZIP64 packages are not supported.");
    if (size > bound.maxEntryBytes)
      fail(
        "entry-too-large",
        `Entry ${JSON.stringify(name)} is larger than an import may read.`,
      );
    if (method === 0 && size !== compressed)
      fail("corrupt-package", `Entry ${JSON.stringify(name)} is damaged.`);
    if (size > RATIO_FLOOR && size > compressed * bound.maxRatio)
      fail(
        "compression-ratio",
        `Entry ${JSON.stringify(name)} expands more than an import allows.`,
      );
    total += size;
    if (total > bound.maxTotalBytes)
      fail(
        "package-too-large",
        "The package expands to more than an import may read.",
      );
    if (name.endsWith("/")) continue;
    entries.set(name, { name, method, crc, compressed, size, local });
  }
  let inflated = 0;
  function dataOf(entry) {
    const { local } = entry;
    if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== LOCAL)
      fail(
        "corrupt-package",
        `Entry ${JSON.stringify(entry.name)} is damaged.`,
      );
    const start =
      local +
      30 +
      bytes.readUInt16LE(local + 26) +
      bytes.readUInt16LE(local + 28);
    if (start + entry.compressed > cdOffset)
      fail(
        "corrupt-package",
        `Entry ${JSON.stringify(entry.name)} is damaged.`,
      );
    return bytes.subarray(start, start + entry.compressed);
  }
  function read(name, max = bound.maxEntryBytes) {
    const entry = entries.get(name);
    if (!entry)
      fail("missing-part", `The package has no part ${JSON.stringify(name)}.`);
    if (entry.size > max)
      fail(
        "entry-too-large",
        `Entry ${JSON.stringify(name)} is larger than an import may read.`,
      );
    if (inflated + entry.size > bound.maxTotalBytes)
      fail(
        "package-too-large",
        "The package expands to more than an import may read.",
      );
    const data = dataOf(entry);
    let out;
    if (entry.method === 0) out = Buffer.from(data);
    else {
      try {
        out = inflateRawSync(data, {
          maxOutputLength: Math.max(1, entry.size),
        });
      } catch {
        fail(
          "corrupt-package",
          `Entry ${JSON.stringify(name)} does not inflate to its declared size.`,
        );
      }
    }
    if (out.length !== entry.size)
      fail(
        "corrupt-package",
        `Entry ${JSON.stringify(name)} does not inflate to its declared size.`,
      );
    if (crc32(out) >>> 0 !== entry.crc >>> 0)
      fail(
        "corrupt-package",
        `Entry ${JSON.stringify(name)} fails its checksum.`,
      );
    inflated += out.length;
    return out;
  }
  return Object.freeze({
    names: Object.freeze([...entries.keys()]),
    has: (name) => entries.has(name),
    size: (name) => entries.get(name)?.size ?? null,
    read,
    text(name, max) {
      const text = read(name, max).toString("utf8");
      return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    },
  });
}

/** Resolves a relationship `target` against the part `source` (both package names), or null. */
export function resolveTarget(source, target) {
  if (typeof target !== "string" || target === "") return null;
  const base = target.startsWith("/") ? [] : source.split("/").slice(0, -1);
  for (const segment of target.replace(/^\//, "").split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (base.length === 0) return null;
      base.pop();
    } else base.push(segment);
  }
  const name = base.join("/");
  return safeEntryName(name) ? name : null;
}

/** The relationships part of `part` (`dir/_rels/file.rels`). */
export const relsOf = (part) => {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
};

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(text) {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]+);/g,
    (whole, ref) => {
      if (ref[0] === "#") {
        const code =
          ref[1] === "x"
            ? parseInt(ref.slice(2), 16)
            : parseInt(ref.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      }
      return ENTITIES[ref] ?? whole;
    },
  );
}

const NAME = /[A-Za-z_][\w.:-]*/y;
const ATTRIBUTE = /\s+([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/y;

/**
 * Parses XML `text` into `{ name, attrs, children, text }` nodes (the document element is
 * returned). `text` is the concatenated character data directly inside the element.
 */
export function parseXml(text, { maxNodes = 200000, maxDepth = 128 } = {}) {
  if (typeof text !== "string") fail("bad-xml", "A package part is not text.");
  const root = { name: "#document", attrs: {}, children: [], text: "" };
  const stack = [root];
  let nodes = 0;
  let at = 0;
  const bad = () => fail("bad-xml", "A package part is not well-formed XML.");
  while (at < text.length) {
    const lt = text.indexOf("<", at);
    const top = stack[stack.length - 1];
    if (lt < 0) {
      if (text.slice(at).trim() !== "") bad();
      break;
    }
    if (lt > at && stack.length > 1) top.text += decode(text.slice(at, lt));
    if (text.startsWith("<?", lt)) {
      const close = text.indexOf("?>", lt + 2);
      if (close < 0) bad();
      at = close + 2;
    } else if (text.startsWith("<!--", lt)) {
      const close = text.indexOf("-->", lt + 4);
      if (close < 0) bad();
      at = close + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      const close = text.indexOf("]]>", lt + 9);
      if (close < 0) bad();
      top.text += text.slice(lt + 9, close);
      at = close + 3;
    } else if (text.startsWith("<!", lt)) {
      fail("bad-xml", "A package part declares a DOCTYPE, which is refused.");
    } else if (text[lt + 1] === "/") {
      NAME.lastIndex = lt + 2;
      const match = NAME.exec(text);
      if (!match || stack.length < 2 || match[0] !== top.name) bad();
      const close = text.indexOf(">", NAME.lastIndex);
      if (close < 0 || text.slice(NAME.lastIndex, close).trim() !== "") bad();
      stack.pop();
      at = close + 1;
    } else {
      NAME.lastIndex = lt + 1;
      const match = NAME.exec(text);
      if (!match) bad();
      const node = { name: match[0], attrs: {}, children: [], text: "" };
      let cursor = NAME.lastIndex;
      for (;;) {
        ATTRIBUTE.lastIndex = cursor;
        const attr = ATTRIBUTE.exec(text);
        if (!attr) break;
        node.attrs[attr[1]] = decode(attr[3] ?? attr[4]);
        cursor = ATTRIBUTE.lastIndex;
      }
      const rest = /\s*(\/?)>/y;
      rest.lastIndex = cursor;
      const end = rest.exec(text);
      if (!end) bad();
      if (++nodes > maxNodes)
        fail(
          "xml-too-large",
          "A package part holds more elements than an import may read.",
        );
      if (stack.length === 1 && root.children.length > 0) bad();
      top.children.push(node);
      if (!end[1]) {
        if (stack.length > maxDepth)
          fail(
            "xml-too-large",
            "A package part nests deeper than an import may read.",
          );
        stack.push(node);
      }
      at = rest.lastIndex;
    }
  }
  if (stack.length !== 1 || root.children.length !== 1) bad();
  return root.children[0];
}

/** The local part of a prefixed XML name (`p:sp` -> `sp`). */
export const localName = (name) => name.slice(name.indexOf(":") + 1);
/**
 * The first child of `node` with the local name `name` (a path of local names separated by "/"),
 * or undefined. Prefixes are ignored: a package may bind any prefix to a namespace.
 */
export function child(node, path) {
  let current = node;
  for (const name of path.split("/")) {
    current = current?.children.find((c) => localName(c.name) === name);
    if (!current) return undefined;
  }
  return current;
}
/** Every child of `node` with the local name `name`. */
export const children = (node, name) =>
  node?.children.filter((c) => localName(c.name) === name) ?? [];
/** Every descendant of `node` with the local name `name`, depth first. */
export function descendants(node, name, out = []) {
  for (const c of node?.children ?? []) {
    if (localName(c.name) === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}
/** The value of the attribute with the local name `name` (any prefix), or undefined. */
export function attr(node, name) {
  if (!node) return undefined;
  if (Object.hasOwn(node.attrs, name)) return node.attrs[name];
  const key = Object.keys(node.attrs).find((k) => localName(k) === name);
  return key === undefined ? undefined : node.attrs[key];
}
