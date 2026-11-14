/**
 * DG-145 step 5: the side panel's image section as a pure model (no Monaco, no React). From the
 * editor text, the caret offset and the resolver's references it describes the Markdown image the
 * caret is in:
 *
 * - an attached image (`![alt](asset:<uuid>)`, found by the DG-139 scan: not in front matter, a
 *   fence or a code span) offers "Promote to Image asset" unless the editor is read-only;
 * - an Image asset reference (`![alt](ws/<uuid>)`) shows the resolved asset's title and where to
 *   open it; a restricted entry is `{ restricted: true }` and nothing else.
 *
 * `promoteEdits` is the one rewrite that follows a promote: it changes the `asset:<id>` text of
 * the matching image destinations and nothing else.
 */
import { documentImageDestinations } from "../../../server/managed/document-assets.mjs";
import { toHash } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import type { DocumentReferences, ResolvedImage } from "../document-embeds";
import type { TextEdit } from "./inspector";

/** How far back from a destination the image's `![` is looked for, and forward its `)`. */
const IMAGE_SCAN = 2_000;
/** The descriptor's limits (`docs/managed-server.md`, "Image assets"). */
export const PROMOTE_LIMITS = {
  title: 500,
  alt: 1_000,
  caption: 2_000,
  credit: 500,
} as const;

interface Found {
  id: string;
  range: [number, number];
}

function destinations(text: string): { assets: Found[]; images: Found[] } {
  return documentImageDestinations(text) as {
    assets: Found[];
    images: Found[];
  };
}

/** The `[start, end]` of the whole image `![alt](dest…)` around a destination, and its alt. */
function imageAround(
  text: string,
  range: [number, number],
): { start: number; end: number; alt: string } {
  let open = range[0];
  if (text[open - 1] === "<") open -= 1;
  // `](` stands right before the destination (a line break and spaces may sit between).
  let i = open - 1;
  while (i >= 0 && /[ \t\r\n]/.test(text[i]!)) i -= 1;
  const bracketAt = i - 1; // the `]`
  let start = range[0];
  let alt = "";
  if (text[i] === "(" && text[bracketAt] === "]") {
    let depth = 0;
    const floor = Math.max(0, bracketAt - IMAGE_SCAN);
    for (let k = bracketAt; k >= floor; k -= 1) {
      const c = text[k];
      if (c === "]" && text[k - 1] !== "\\") depth += 1;
      else if (c === "[" && text[k - 1] !== "\\") {
        depth -= 1;
        if (depth === 0) {
          start = text[k - 1] === "!" ? k - 1 : k;
          alt = text.slice(k + 1, bracketAt);
          break;
        }
      }
    }
  }
  let end = range[1];
  const ceiling = Math.min(text.length, range[1] + IMAGE_SCAN);
  for (let k = range[1]; k < ceiling; k += 1) {
    if (text[k] === ")") {
      end = k + 1;
      break;
    }
    if (text[k] === "\n" && text[k + 1] === "\n") break;
  }
  return { start, end, alt };
}

/** The alt text as a plain sentence: backslash escapes and line breaks resolved. */
export function plainAlt(alt: string): string {
  return alt
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export interface AttachedImageSection {
  kind: "attached";
  assetId: string;
  /** The image's alt text as written, plain; may be empty. */
  alt: string;
  /** Offset range of the whole image; with `assetId`, it tells this image from another later. */
  range: [number, number];
  /** False in a read-only editor or a private copy or draft: no button. */
  canPromote: boolean;
}

export interface WorkspaceImageSection {
  kind: "workspace";
  documentId: string;
  range: [number, number];
  /** The resolver said the reader may not see it: nothing else is shown. */
  restricted: boolean;
  /** The Image asset's title; null while unresolved, restricted or over budget. */
  title: string | null;
  /** "Not resolved yet" and "Over the size limit" need words; null otherwise. */
  state: "unresolved" | "over-budget" | null;
  /** The hosted route that opens the Image asset; null when there is none to open. */
  route: string | null;
}

export type ImageSection = AttachedImageSection | WorkspaceImageSection;

function entryOf(
  references: DocumentReferences | null | undefined,
  id: string,
): ResolvedImage | undefined {
  return references?.images?.find((entry) => entry.reference === `ws/${id}`);
}

export function inspectImageAt(
  text: string,
  offset: number,
  references: DocumentReferences | null | undefined,
  readOnly: boolean,
): ImageSection | null {
  // Cheap exit for the common case: no image destination of ours anywhere.
  if (!text.includes("asset:") && !text.includes("ws/")) return null;
  const found = destinations(text);
  for (const item of found.assets) {
    const { start, end, alt } = imageAround(text, item.range);
    if (offset < start || offset > end) continue;
    return {
      kind: "attached",
      assetId: item.id,
      alt: plainAlt(alt),
      range: [start, end],
      canPromote: !readOnly,
    };
  }
  for (const item of found.images) {
    const { start, end } = imageAround(text, item.range);
    if (offset < start || offset > end) continue;
    const entry = entryOf(references, item.id);
    if (entry?.status === "restricted")
      return {
        kind: "workspace",
        documentId: item.id,
        range: [start, end],
        restricted: true,
        title: null,
        state: null,
        route: null,
      };
    const readable = entry && "target" in entry ? entry.target : null;
    return {
      kind: "workspace",
      documentId: item.id,
      range: [start, end],
      restricted: false,
      title: readable ? readable.title : null,
      state: readable
        ? null
        : entry?.status === "over-budget"
          ? "over-budget"
          : "unresolved",
      route: readable
        ? toHash({ kind: "doc", path: managedPath(readable.documentId) })
        : null,
    };
  }
  return null;
}

/** The title and alt text a promote starts with: the image's alt text, "Image" for a title. */
export function promoteDefaults(alt: string): { title: string; alt: string } {
  const plain = plainAlt(alt);
  return {
    title: [...plain].slice(0, PROMOTE_LIMITS.title).join("") || "Image",
    alt: [...plain].slice(0, PROMOTE_LIMITS.alt).join(""),
  };
}

/**
 * The edits that make every Markdown image of the attached image `assetId` name
 * `ws/<imageDocumentId>`: only the `asset:<id>` text of those destinations changes (the angle
 * form `<asset:…>` keeps its brackets). The same text in code spans, fences, front matter and
 * Markdown links is not a destination and stays. Ascending, non-overlapping.
 */
export function promoteEdits(
  text: string,
  assetId: string,
  imageDocumentId: string,
): TextEdit[] {
  return destinations(text)
    .assets.filter((item) => item.id === assetId)
    .map((item) => ({
      start: item.range[0],
      end: item.range[1],
      text: `ws/${imageDocumentId}`,
    }));
}

/** The text with `edits` (ascending, non-overlapping) applied; the model of what the editor does. */
export function applyTextEdits(
  text: string,
  edits: readonly TextEdit[],
): string {
  let out = "";
  let at = 0;
  for (const edit of edits) {
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}
