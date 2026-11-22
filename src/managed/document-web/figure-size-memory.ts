/**
 * DG-374 (RS-33 contract 2, section 3): the last drawn size of each figure request, so a second
 * visit reserves the exact box before the figure is drawn and the page does not grow after its
 * first paint. Kept in `localStorage` under `atlas:figure-size:v1`: the key is the publication or
 * revision, the lens, the step and the audience (never the theme: a drawing has the same size in
 * either), the value the drawn width and height. At most 500 entries, the least recently used
 * dropped. Every read and write is guarded: without storage (private mode, a quota, a sandbox,
 * an unreadable value) nothing is remembered and the default ratio applies (`reserveFigure`).
 * Only sizes are kept: no title, no text, nothing from the drawing.
 *
 * DG-374 fix round 3: a figure keeps its box from its first render, before its references
 * answer, so its key must be known then. A request may therefore name the reference as the
 * directive writes it (`ref`: a `ws/` reference, an `asset:` source): it is kept only as a digest
 * (`refDigest`), never as text, and it wins over the publication and revision, which are known
 * only once the references answer. `rememberFigureBox` keeps a drawn box (a story chapter, the
 * masthead) at the layout's own precision, so a box held at it is the one drawn, to the pixel.
 */
import type { FigureSize } from "./figure-rules";

export const FIGURE_SIZE_KEY = "atlas:figure-size:v1";
export const FIGURE_SIZE_LIMIT = 500;

/** What identifies one drawing's size. */
export interface FigureSizeRequest {
  /** The reference as the directive writes it; when given, the key's source. */
  ref?: string | null;
  /** The publication drawn, else the revision. */
  publicationId?: string | null;
  revisionId?: string | null;
  lens?: string | null;
  step?: string | number | null;
  audience?: string | null;
}

/** The memory key of a request; null when it names neither a publication nor a revision. */
export function figureSizeKey(request: FigureSizeRequest): string | null {
  const source = request.ref
    ? `d:${refDigest(request.ref)}`
    : request.publicationId
      ? `p:${request.publicationId}`
      : request.revisionId
        ? `r:${request.revisionId}`
        : null;
  if (!source) return null;
  return [
    source,
    request.lens ?? "technical",
    request.step ?? "",
    request.audience ?? "internal",
  ].join("|");
}

/** A 53-bit digest of `text` (cyrb53), so no reference is kept as text. */
export function refDigest(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

type Entries = [string, [number, number]][];

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const sane = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0 && n < 100000;

/**
 * DG-378: the entries as last parsed, with the stored text they were parsed from. A figure reads
 * its size on every render and a drawn box is offered at every resize, so the stored text is
 * parsed again only when it is not the text last parsed (this page wrote it, another tab did, or
 * it was cleared); within one page a use only reorders this copy, which the next write stores.
 */
let parsed: { raw: string; entries: Entries } | null = null;

/** The stored entries, oldest first; anything unreadable counts as none. */
function readAll(): Entries {
  let raw: string | null | undefined;
  try {
    raw = storage()?.getItem(FIGURE_SIZE_KEY);
  } catch {
    return [];
  }
  if (!raw) {
    parsed = null;
    return [];
  }
  if (parsed?.raw === raw) return parsed.entries;
  let entries: Entries = [];
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value))
      entries = value.filter(
        (e): e is [string, [number, number]] =>
          Array.isArray(e) &&
          typeof e[0] === "string" &&
          Array.isArray(e[1]) &&
          sane(e[1][0]) &&
          sane(e[1][1]),
      );
  } catch {
    entries = [];
  }
  parsed = { raw, entries };
  return entries;
}

function writeAll(entries: Entries): void {
  const raw = JSON.stringify(entries);
  try {
    storage()?.setItem(FIGURE_SIZE_KEY, raw);
    parsed = { raw, entries };
  } catch {
    // A full or refused storage remembers nothing; the default box applies.
    parsed = null;
  }
}

/** The remembered size of `key`, or null. A read does not reorder (only a draw is a use). */
export function rememberedFigureSize(key: string | null): FigureSize | null {
  if (!key) return null;
  const found = readAll().find(([k]) => k === key);
  return found ? { width: found[1][0], height: found[1][1] } : null;
}

/** Keeps the drawn size of `key` as the most recent entry, dropping the oldest past the limit. */
export function rememberFigureSize(
  key: string | null,
  size: FigureSize,
  /** Keep the size at the layout's precision (1/64 px), not in whole pixels. */
  exact = false,
): void {
  if (!key || !sane(size.width) || !sane(size.height)) return;
  const round = exact
    ? (n: number) => Math.round(n * 64) / 64
    : (n: number) => Math.round(n);
  const width = round(size.width);
  const height = round(size.height);
  const entries = readAll();
  const at = entries.findIndex(([k]) => k === key);
  const kept = at >= 0 ? entries[at]![1] : null;
  // DG-378: unchanged, nothing to write; the use makes it the most recent in this page's copy.
  if (kept && kept[0] === width && kept[1] === height) {
    if (at !== entries.length - 1) entries.push(...entries.splice(at, 1));
    return;
  }
  if (at >= 0) entries.splice(at, 1);
  entries.push([key, [width, height]]);
  writeAll(entries.slice(-FIGURE_SIZE_LIMIT));
}

/** A drawn box (a story chapter, the masthead): kept at the layout's precision. */
export function rememberFigureBox(key: string | null, size: FigureSize): void {
  rememberFigureSize(key, size, true);
}
