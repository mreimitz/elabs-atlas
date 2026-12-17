// DG-328 (RS-27 concept §3.3): span-scoped edits of a theme's artwork pieces in its stored YAML
// text. Pure functions over text, React free, shared by the Design › Artwork editor and tests.
//
// Every operation takes the text and a `read` snapshot of what the caller saw at its target
// (`artwork.<slug>`; `null` or `undefined` when absent, as in design-splice.mjs) and answers
// `{ ok: true, text, span }` or `{ ok: false, reason, detail }` with the text untouched. Only the
// target's bytes change: comments, key order, quoting and line endings elsewhere are kept, and
// every result is checked to parse to the old value with exactly the intended change.
//
// - addArtworkPiece: a new `artwork.<slug>` (slug from its name) with its picture, label, the
//   DG-178 add defaults and, when the caller names one, its kind (DG-551). A slug the text already holds (a piece, or a retired `null`) or the
//   caller names as in use (an inherited piece) is refused as `taken`.
// - replaceArtworkImage: a piece's `image` and `format`, and its `kind` when the caller names one
//   (a larger picture can need another kind, DG-551).
// - retireArtworkPiece: `artwork.<slug>: null`, the theme's retirement of that piece (also of an
//   inherited piece the text does not hold).
// - unretireArtworkPiece: undoes a retirement within a draft: with `piece` the mapping comes back
//   in place of `null`; without it the `null` entry is removed, so the piece is inherited again.
import { isMap, isScalar, parse, parseDocument } from "yaml";
import {
  THEME_ARTWORK_FORMATS,
  THEME_ARTWORK_KINDS,
} from "../../server/managed/theme-artwork-rules.mjs";
import { readAt, removeEntry, setScalar } from "./design-splice.mjs";

/** A piece's slug (theme schema `piece-slug`). */
export const ARTWORK_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const IMAGE = /^sha256:[a-f0-9]{64}$/;
const FORMATS = new Set(THEME_ARTWORK_FORMATS);
const FORMAT_WORDS = `format is ${THEME_ARTWORK_FORMATS.join(", ")}`;
const KIND_WORDS = `kind is ${THEME_ARTWORK_KINDS.join(", ")}`;
const isKind = (kind) =>
  kind === undefined || THEME_ARTWORK_KINDS.includes(kind);
const MAX_LABEL = 80;

/**
 * What an added piece gets besides its picture and label: the DG-178 add defaults (a background
 * piece at the top right, 0.4 of the zone, no bleed, for light backgrounds).
 */
export const ADDED_ARTWORK_DEFAULTS = Object.freeze({
  family: "background",
  anchor: "top-right",
  size: 0.4,
  bleed: false,
  tone: "light",
});

/** The order a written piece's keys take (the theme schema's). */
const PIECE_KEYS = Object.freeze([
  "image",
  "format",
  "kind",
  "label",
  "family",
  "anchor",
  "bleed",
  "size",
  "tone",
  "flip",
  "description",
]);

/**
 * The slug of a piece named `name`: its words lowercased and joined by hyphens, at most 64
 * characters (the DG-178 rule, design-change-services.mjs `designSlugFromName`). Null when
 * nothing is left.
 */
export function artworkSlug(name) {
  if (typeof name !== "string") return null;
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return ARTWORK_SLUG.test(slug) ? slug : null;
}

// ── Results ────────────────────────────────────────────────────────────────

const fail = (reason, detail) => ({ ok: false, reason, detail });
const invalid = (detail) => fail("invalid", detail);
const sourceOnly = (detail) => fail("source-only", detail);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Deep equality of parsed YAML values; mapping key order does not count. */
function sameValue(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined)
    return (a ?? null) === (b ?? null);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    return a.every((item, index) => sameValue(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((key) => key in b && sameValue(a[key], b[key]));
  }
  return false;
}

/** The parsed document, or null when the text has YAML errors or is no mapping. */
function load(text) {
  if (typeof text !== "string") return null;
  try {
    const doc = parseDocument(text);
    return doc.errors.length === 0 && isMap(doc.contents) ? doc : null;
  } catch {
    return null;
  }
}

function plainOf(text) {
  const doc = load(text);
  if (!doc) return undefined;
  try {
    return doc.toJS();
  } catch {
    return undefined;
  }
}

/** The changed range of `after` against `before`: common prefix and suffix left out. */
function spanOf(before, after) {
  let from = 0;
  const shortest = Math.min(before.length, after.length);
  while (from < shortest && before[from] === after[from]) from += 1;
  let tail = 0;
  while (
    tail < shortest - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail += 1;
  return { from, to: after.length - tail };
}

/**
 * The checked result: `out` must parse to `before`'s value with `mutate` applied to its
 * artwork, else the edit refuses and nothing changes.
 */
function finish(before, out, mutate) {
  if (out === before)
    return { ok: true, text: before, span: { from: 0, to: 0 } };
  const expected = plainOf(before);
  const actual = plainOf(out);
  if (expected === undefined || actual === undefined)
    return sourceOnly("the splice would not parse");
  if (!isPlainObject(expected.artwork)) expected.artwork = {};
  mutate(expected.artwork);
  // design-splice's removeEntry drops a group its removal empties.
  if (
    Object.keys(expected.artwork).length === 0 &&
    isPlainObject(actual) &&
    !Object.hasOwn(actual, "artwork")
  )
    delete expected.artwork;
  if (!sameValue(actual, expected))
    return sourceOnly("the splice would change more than its target");
  return { ok: true, text: out, span: spanOf(before, out) };
}

/** Runs design-splice steps in turn; the first failure stops them. */
function steps(text, list) {
  let out = text;
  for (const step of list) {
    const result = step(out);
    if (!result.ok) return result;
    out = result.text;
  }
  return { ok: true, text: out };
}

const hasRead = (op) => isPlainObject(op) && "read" in op;
const isLabel = (value) =>
  typeof value === "string" && value.trim() !== "" && value.length <= MAX_LABEL;

/** The current `artwork` state of `text`: the value at the slug and whether its key exists. */
function current(text, slug) {
  const plain = plainOf(text);
  if (plain === undefined) return null;
  const artwork = plain.artwork;
  if (artwork !== undefined && artwork !== null && !isPlainObject(artwork))
    return { blocked: true };
  const present = isPlainObject(artwork) && Object.hasOwn(artwork, slug);
  return { present, value: present ? artwork[slug] : undefined };
}

/** The pair of `artwork.<slug>` in the parsed document, or null. */
function piecePair(doc, slug) {
  const artwork = doc.contents.items.find(
    (pair) => isScalar(pair.key) && String(pair.key.value) === "artwork",
  );
  if (!artwork || !isMap(artwork.value)) return null;
  const pair = artwork.value.items.find(
    (item) => isScalar(item.key) && String(item.key.value) === slug,
  );
  return pair ? { pair, map: artwork.value } : null;
}

const lineStart = (text, at) => text.lastIndexOf("\n", at - 1) + 1;
const eolOf = (text) => (text.includes("\r\n") ? "\r\n" : "\n");

/** `end` moved back over whitespace, not before `start`. */
function trimEnd(text, start, end) {
  let at = end;
  while (at > start && /\s/.test(text[at - 1] ?? "")) at -= 1;
  return at;
}

/** One scalar as YAML, plain when it reads back as itself. */
function scalarText(value) {
  if (typeof value !== "string") return String(value);
  try {
    if (
      value !== "" &&
      !value.includes("\n") &&
      parse(`[${value}]`)?.[0] === value
    )
      return value;
  } catch {
    // quoted below
  }
  return JSON.stringify(value);
}

/** A piece's keys in schema order, then any others. */
function orderedEntries(piece) {
  const keys = [
    ...PIECE_KEYS.filter((key) => Object.hasOwn(piece, key)),
    ...Object.keys(piece).filter((key) => !PIECE_KEYS.includes(key)),
  ];
  return keys.map((key) => [key, piece[key]]);
}

/** Whether `piece` is a mapping of scalars the splice can write. */
function isWritablePiece(piece) {
  return (
    isPlainObject(piece) &&
    Object.keys(piece).length > 0 &&
    Object.entries(piece).every(
      ([key, value]) =>
        /^[a-z][a-z-]*$/.test(key) &&
        (typeof value === "string" ||
          typeof value === "boolean" ||
          (typeof value === "number" && Number.isFinite(value))),
    )
  );
}

/** Replaces the value of `pair` (from just after its colon) with `insert`. */
function replaceValue(text, pair, insert) {
  const keyEnd = pair.key.range[1];
  const colon = text.indexOf(":", keyEnd);
  if (colon < 0) return null;
  const from = colon + 1;
  const valueEnd = pair.value?.range?.[1] ?? from;
  // A trailing comment of the value's last line stays.
  const end = trimEnd(text, from, valueEnd);
  const lastLine = text.slice(lineStart(text, end), end);
  const beside = /\s+#[^\n]*$/.exec(lastLine);
  const to =
    beside && end - beside[0].length > from ? end - beside[0].length : end;
  return text.slice(0, from) + insert + text.slice(to);
}

// ── Operations ─────────────────────────────────────────────────────────────

/**
 * Adds `artwork.<slug>` for a picture named `name`: `{ image, format, label: name }` and the
 * add defaults. `read` is what the caller saw at that slug (absent: `null`/`undefined`);
 * `inUse` lists slugs the resolved theme already shows (inherited pieces). `kind` (DG-551) is
 * written only when given: a piece without one is an element. Answers the slug.
 */
export function addArtworkPiece(text, op) {
  if (!hasRead(op)) return invalid("no read snapshot");
  const { name, image, format, kind, inUse = [] } = op;
  const slug = artworkSlug(name);
  if (!slug) return invalid("the name has no letters or digits");
  if (!isLabel(name)) return invalid(`a name is 1 to ${MAX_LABEL} characters`);
  if (typeof image !== "string" || !IMAGE.test(image))
    return invalid("image is sha256:<64 lowercase hex>");
  if (!FORMATS.has(format)) return invalid(FORMAT_WORDS);
  if (!isKind(kind)) return invalid(KIND_WORDS);
  if (!Array.isArray(inUse)) return invalid("bad arguments");
  const now = current(text, slug);
  if (!now) return invalid("the text does not parse");
  if (now.blocked) return sourceOnly("artwork is not a mapping");
  if (op.read !== null && op.read !== undefined) return fail("changed");
  if (now.present || inUse.includes(slug))
    return fail("taken", `a piece named ${slug} exists`);
  const piece = {
    image,
    format,
    ...(kind === undefined ? {} : { kind }),
    label: name.trim(),
    ...ADDED_ARTWORK_DEFAULTS,
  };
  const written = steps(
    text,
    orderedEntries(piece).map(
      ([key, value]) =>
        (out) =>
          setScalar(out, { path: ["artwork", slug, key], value, read: null }),
    ),
  );
  if (!written.ok) return written;
  const result = finish(text, written.text, (artwork) => {
    artwork[slug] = piece;
  });
  return result.ok ? { ...result, slug } : result;
}

/**
 * Replaces the picture of `artwork.<slug>`; `read` is the piece the caller saw. `kind` (DG-551)
 * is written only when given.
 */
export function replaceArtworkImage(text, op) {
  if (!hasRead(op)) return invalid("no read snapshot");
  const { slug, image, format, kind } = op;
  if (typeof slug !== "string" || !ARTWORK_SLUG.test(slug))
    return invalid("bad slug");
  if (typeof image !== "string" || !IMAGE.test(image))
    return invalid("image is sha256:<64 lowercase hex>");
  if (!FORMATS.has(format)) return invalid(FORMAT_WORDS);
  if (!isKind(kind)) return invalid(KIND_WORDS);
  const now = current(text, slug);
  if (!now) return invalid("the text does not parse");
  if (now.blocked) return sourceOnly("artwork is not a mapping");
  if (!sameValue(now.value ?? null, op.read ?? null)) return fail("changed");
  if (!isPlainObject(now.value))
    return invalid(`artwork.${slug} is not a piece of this theme`);
  const written = steps(text, [
    (out) =>
      setScalar(out, {
        path: ["artwork", slug, "image"],
        value: image,
        read: now.value.image,
      }),
    (out) =>
      setScalar(out, {
        path: ["artwork", slug, "format"],
        value: format,
        read: now.value.format,
      }),
    ...(kind === undefined
      ? []
      : [
          (out) =>
            setScalar(out, {
              path: ["artwork", slug, "kind"],
              value: kind,
              read: now.value.kind,
            }),
        ]),
  ]);
  if (!written.ok) return written;
  return finish(text, written.text, (artwork) => {
    artwork[slug] = {
      ...artwork[slug],
      image,
      format,
      ...(kind === undefined ? {} : { kind }),
    };
  });
}

/**
 * Retires `artwork.<slug>`: its value becomes `null`, so the slug draws nothing whatever a
 * farther layer holds. A piece the text does not hold (an inherited one) gets a `null` entry.
 * `read` is what the caller saw in this text at that slug.
 */
export function retireArtworkPiece(text, op) {
  if (!hasRead(op)) return invalid("no read snapshot");
  const { slug } = op;
  if (typeof slug !== "string" || !ARTWORK_SLUG.test(slug))
    return invalid("bad slug");
  const doc = load(text);
  const now = current(text, slug);
  if (!doc || !now) return invalid("the text does not parse");
  if (now.blocked) return sourceOnly("artwork is not a mapping");
  if (!sameValue(now.value ?? null, op.read ?? null)) return fail("changed");
  if (now.present && now.value === null)
    return { ok: true, text, span: { from: 0, to: 0 } };
  let out;
  if (now.present) {
    const found = piecePair(doc, slug);
    if (!found || found.pair.value?.anchor || !found.pair.value)
      return sourceOnly("the piece cannot be replaced as one value");
    out = replaceValue(text, found.pair, " null");
  } else {
    // setScalar places a new key (creating `artwork` in its theme order when needed); its
    // placeholder scalar is then rewritten as null.
    const placed = setScalar(text, {
      path: ["artwork", slug],
      value: "retired",
      read: null,
    });
    if (!placed.ok) return placed;
    const placedDoc = load(placed.text);
    const found = placedDoc && piecePair(placedDoc, slug);
    if (!found || !isScalar(found.pair.value))
      return sourceOnly("the piece could not be placed");
    const [from, to] = found.pair.value.range;
    out = placed.text.slice(0, from) + "null" + placed.text.slice(to);
  }
  if (out === null) return sourceOnly("the piece cannot be replaced");
  return finish(text, out, (artwork) => {
    artwork[slug] = null;
  });
}

/**
 * Undoes a retirement within a draft. `read` must be `null` as the text holds it (a retired
 * piece). With `piece`, that mapping replaces the `null` in place; without it the `null` entry
 * is removed, so the slug inherits again from a farther layer.
 */
export function unretireArtworkPiece(text, op) {
  if (!hasRead(op)) return invalid("no read snapshot");
  const { slug, piece } = op;
  if (typeof slug !== "string" || !ARTWORK_SLUG.test(slug))
    return invalid("bad slug");
  if (piece !== undefined && !isWritablePiece(piece))
    return invalid("piece is a mapping of scalars");
  if (piece !== undefined && !IMAGE.test(String(piece.image)))
    return invalid("piece.image is sha256:<64 lowercase hex>");
  const doc = load(text);
  const now = current(text, slug);
  if (!doc || !now) return invalid("the text does not parse");
  if (now.blocked) return sourceOnly("artwork is not a mapping");
  if (op.read !== null) return invalid("read is null: a retired piece");
  if (!now.present) return fail("changed");
  if (now.value !== null) return fail("changed");
  if (piece === undefined) {
    const removed = removeEntry(text, { path: ["artwork", slug], read: null });
    if (!removed.ok) return removed;
    return finish(text, removed.text, (artwork) => {
      delete artwork[slug];
    });
  }
  const found = piecePair(doc, slug);
  if (!found || found.pair.value?.anchor)
    return sourceOnly("the piece cannot be replaced as one value");
  const entries = orderedEntries(piece);
  let insert;
  if (found.map.flow) {
    const parts = entries.map(([key, value]) => `${key}: ${scalarText(value)}`);
    insert = ` { ${parts.join(", ")} }`;
  } else {
    const keyAt = found.pair.key.range[0];
    if (text.slice(lineStart(text, keyAt), keyAt).trim() !== "")
      return sourceOnly("a key that does not start its line");
    const column = keyAt - lineStart(text, keyAt);
    const eol = eolOf(text);
    const indent = " ".repeat(column + stepOf(text, doc));
    insert = entries
      .map(([key, value]) => `${eol}${indent}${key}: ${scalarText(value)}`)
      .join("");
  }
  const out = replaceValue(text, found.pair, insert);
  if (out === null) return sourceOnly("the piece cannot be replaced");
  return finish(text, out, (artwork) => {
    artwork[slug] = { ...piece };
  });
}

/** The text's indent step for nested mappings (2 when it shows none). */
function stepOf(text, doc) {
  const visit = (map) => {
    for (const pair of map.items) {
      const child = pair.value;
      if (isMap(child) && !child.flow && child.items[0]) {
        const parent = pair.key.range[0] - lineStart(text, pair.key.range[0]);
        const inner =
          child.items[0].key.range[0] -
          lineStart(text, child.items[0].key.range[0]);
        if (inner > parent) return inner - parent;
      }
      if (isMap(child)) {
        const found = visit(child);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return visit(doc.contents) ?? 2;
}

/** The value at `artwork.<slug>` of `text` (a convenience over design-splice's readAt). */
export function readArtworkPiece(text, slug) {
  return readAt(text, ["artwork", slug]);
}
