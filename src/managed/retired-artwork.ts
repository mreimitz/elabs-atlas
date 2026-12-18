/**
 * DG-328 E1: a document that names a retired artwork piece is flagged in its problems, naming
 * the piece. A piece is retired when the tenant's default theme, as approved and published, sets
 * `artwork.<slug>: null` (Design › Artwork, a theme draft's Retire); the design state
 * (`GET /api/catalog/design`, `design-overrides.ts`) lists it among `retired` from then on and
 * nothing draws it. A document names a piece in two places, and each is flagged:
 *
 * - its own `::decoration` lines: the server and the client already warn about a decoration that
 *   names no current piece (`decorationDiagnostics`, `bad-ref`); for a retired piece the client's
 *   copy says so and names it (`withRetiredNames`). Code, severity and range stay the server's,
 *   so `computedByClient` still leaves the server's copy out and the warning shows once.
 * - the art zones of the document design it draws with (the published version's, D1), or that
 *   design's frozen layout or code placements while it has none (`designPlacementsOf`): one
 *   warning per retired piece and page (`designArtIssues`), on the front matter's `design:` line
 *   when it is written. The document's owner cannot change the design; the message says who can.
 *
 * The design state lists a retired added piece too, but the theme keeps no label for it: such a
 * piece is named by its reference, in quotes (`pieceName`).
 */
import { designDiagramFrame, type DiagramFrame } from "./figures/diagram-frame";
import { useEffect, useState } from "react";
import { designSlugOf } from "../../server/managed/design-catalog.mjs";
import { documentChosenDesign } from "../../server/managed/document-kinds.mjs";
import { contentLinks } from "../spec/theme-resolution.mjs";
import { DESIGN_PIECES } from "../catalog/design-catalog";
import {
  contentRetiredSlugs,
  designOverrides,
  designPlacementsOf,
  type ContentArtwork,
} from "../catalog/design-overrides";
import { catalogSession } from "../catalog/catalog-source";
import type { DesignPlacement } from "./document-export/designs/types";
import type {
  ApprovalSource,
  DocumentDesignReader,
  loadDesignTheme,
} from "./document-export/designs/zones";
import type { defaultDesignName } from "./design-default";
import {
  frontMatterRange,
  lineOfField,
  readFrontMatter,
} from "./document-front-matter";

/** The code of a design zone's flag (a decoration's keeps the server's `bad-ref`). */
export const RETIRED_ART_CODE = "retired-art";

/**
 * The slugs the design state lists as retired (none until it loads). DG-569: with `own`, the
 * artwork of the document's own design (its theme chain), that artwork decides first: a slug it
 * retires is retired, a slug it sets is not.
 */
export function retiredSlugs(own?: ContentArtwork): ReadonlySet<string> {
  return contentRetiredSlugs(own);
}

/**
 * A piece's name for people: the release's label, else the label the design state keeps for it,
 * else its slug in quotes (a retired added piece, whose label the theme no longer holds).
 */
export function pieceName(slug: string): string {
  return (
    DESIGN_PIECES.find((piece) => piece.slug === slug)?.label ??
    designOverrides.state.retired.get(slug)?.label ??
    `“${slug}”`
  );
}

/** What a decoration naming retired `name` says. */
export function retiredDecorationMessage(name: string): string {
  return `${name} is retired from the theme's artwork, so nothing is drawn here. Choose another piece in Design › Artwork or remove this decoration.`;
}

/** What a design zone placing retired `name` says. */
export function retiredZoneMessage(
  design: string,
  name: string,
  on: DesignPlacement["on"],
): string {
  const where =
    on === "cover"
      ? "on the cover"
      : on === "closing"
        ? "in the closing band"
        : "on chapter openers";
  return `The ${design} design places ${name} ${where}, but ${name} is retired, so nothing is drawn there. A design owner can place another piece in Design, or choose another design for this document.`;
}

interface RangedDiagnostic {
  message: string;
  range: readonly [number, number] | [number, number];
}

/**
 * The decoration warnings of `text` (`savedDecorationDiagnostics`) with each one about a retired
 * piece worded for it, naming the piece. Every other field is kept as it is.
 */
export function withRetiredNames<T extends RangedDiagnostic>(
  text: string,
  diagnostics: readonly T[],
  retired: ReadonlySet<string> = retiredSlugs(),
  nameOf: (slug: string) => string = pieceName,
): T[] {
  if (!retired.size) return [...diagnostics];
  return diagnostics.map((diagnostic) => {
    const ref = text.slice(diagnostic.range[0], diagnostic.range[1]);
    const slug = designSlugOf(ref.replace(/^["']|["']$/g, ""));
    return slug && retired.has(slug)
      ? { ...diagnostic, message: retiredDecorationMessage(nameOf(slug)) }
      : diagnostic;
  });
}

/** The art a document design draws with, as `useDocumentDesignArt` resolves it. */
export interface DocumentDesignArt {
  /** The design's name for people, such as "Whitepaper". */
  label: string;
  placements: readonly DesignPlacement[];
  /**
   * DG-467: its published version's default frame for diagram embeds (`figures.diagram-frame`);
   * null: none chosen, or no published design read.
   */
  diagramFrame: DiagramFrame | null;
  /**
   * DG-569: the artwork its theme chain sets (the published design's theme, resolved), which its
   * pictures resolve through before the tenant default theme; null: none read.
   */
  artwork: ContentArtwork;
}

/** The offsets of the front matter's top-level `field` line, or null when it is not written. */
function fieldRange(text: string, field: string): [number, number] | null {
  const range = frontMatterRange(text);
  if (!range?.closed) return null;
  const line = lineOfField(text, range, field);
  if (line === undefined) return null;
  let start = 0;
  for (let at = 1; at < line; at++) start = text.indexOf("\n", start) + 1;
  const stop = text.indexOf("\n", start);
  const end = stop === -1 ? text.length : stop;
  return [start, text[end - 1] === "\r" ? end - 1 : end];
}

/**
 * One warning per retired piece and page (`on`) the design's placements name, in their order,
 * on the front matter's `design:` line when it is written.
 */
export function designArtIssues(
  text: string,
  art: DocumentDesignArt | null,
  retired: ReadonlySet<string> = retiredSlugs(art?.artwork),
  nameOf: (slug: string) => string = pieceName,
): {
  stage: "dialect";
  code: typeof RETIRED_ART_CODE;
  severity: "warning";
  message: string;
  range?: [number, number];
}[] {
  if (!art || !retired.size) return [];
  const seen = new Set<string>();
  const range = fieldRange(text, "design");
  const out = [];
  for (const placement of art.placements) {
    const slug = designSlugOf(placement.art);
    const key = `${slug}\u0000${placement.on}`;
    if (!slug || !retired.has(slug) || seen.has(key)) continue;
    seen.add(key);
    out.push({
      stage: "dialect" as const,
      code: RETIRED_ART_CODE as typeof RETIRED_ART_CODE,
      severity: "warning" as const,
      message: retiredZoneMessage(art.label, nameOf(slug), placement.on),
      ...(range ? { range } : {}),
    });
  }
  return out;
}

/** The reads `loadDocumentDesignArt` makes: the tenant default's and the publication reads. */
export type DocumentDesignArtReader = DocumentDesignReader &
  Parameters<typeof defaultDesignName>[0];

/** DG-569: the theme read of each published design read (`loadDocumentDesignArt`). */
const designThemes = new WeakMap<object, ReturnType<typeof loadDesignTheme>>();

/**
 * The document design `text` draws with and its placements, as the print view resolves them
 * (`print-document.tsx`): the front matter's design, else the tenant's default; its published
 * version's zones (its theme package's version or the pinned one, `loadDocumentDesign`), else its
 * frozen layout or code placements (`designPlacementsOf`). The reads are the print view's own,
 * kept for a minute per client, name and pin, so the two share them. A failed design read places
 * as though there were no published design, as the print view does. DG-326: `approval` names where
 * the document's approval record is read, so an approved document draws its approved major.
 */
export async function loadDocumentDesignArt(
  text: string,
  client: DocumentDesignArtReader,
  approval: ApprovalSource | null = null,
): Promise<DocumentDesignArt> {
  const read = readFrontMatter(text);
  const frontMatter = read.ok ? read.value : null;
  const [design, designs, zones, cover] = await Promise.all([
    import("./design-default"),
    import("./document-export/designs"),
    import("./document-export/designs/zones"),
    import("./document-export/cover-fields"),
  ]);
  const tenantDefault = documentChosenDesign(frontMatter)
    ? null
    : await design.defaultDesignName(client, "document-design");
  // The name selects the published design (the version its theme package pins, DG-547); only its
  // family selects code (`loadPrintDesign`). A design with a name of its own is not the built-in
  // plain one.
  const name = cover.designOf(frontMatter, tenantDefault);
  const published = await zones
    .loadDocumentDesign(client, name, frontMatter, approval)
    .catch(() => null);
  const chosen = designs.resolvedDocumentDesign(
    name,
    published?.manifest ?? null,
  );
  const ownLabel = published?.manifest.label;
  // DG-569: the design's own theme chain, which its pictures resolve through first (the theme its
  // package version froze, DG-547). One read per published design read (that one is kept for a
  // minute), so the hooks share it.
  let theme: ReturnType<typeof zones.loadDesignTheme> | null = null;
  if (published) {
    theme = designThemes.get(published) ?? null;
    if (!theme) {
      theme = zones.loadDesignTheme(client, published);
      designThemes.set(published, theme);
      theme.catch(() => designThemes.delete(published));
    }
  }
  const effective = theme ? await theme.catch(() => null) : null;
  return {
    label: Object.hasOwn(designs.DOCUMENT_DESIGNS, name)
      ? chosen.label
      : typeof ownLabel === "string"
        ? ownLabel
        : name,
    placements: designPlacementsOf(
      name,
      chosen.placements,
      published?.placements ?? null,
    ),
    diagramFrame: designDiagramFrame(published?.manifest),
    artwork: effective?.artwork ?? null,
  };
}

/**
 * `loadDocumentDesignArt` for the text being edited, only with a session and while `active`; null
 * until read. It reads again when the front matter's design or pin changes, or `approval` does.
 */
export function useDocumentDesignArt(
  text: string,
  active: boolean,
  approval: ApprovalSource | null = null,
): DocumentDesignArt | null {
  const approvalKey = approvalSourceKey(approval);
  const read = readFrontMatter(text);
  const frontMatter = read.ok ? read.value : null;
  const own = documentChosenDesign(frontMatter);
  const link = contentLinks("document", frontMatter).design;
  const key = active
    ? [
        own,
        link?.name,
        frontMatter?.["design-version"],
        frontMatter?.["package-version"],
        approvalKey,
      ]
        .map((part) => String(part ?? ""))
        .join("\u0000")
    : null;
  const [art, setArt] = useState<{
    key: string;
    art: DocumentDesignArt;
  } | null>(null);
  useEffect(() => {
    if (key === null || !catalogSession()) return;
    let live = true;
    void import("./store")
      .then(({ managedClient }) =>
        loadDocumentDesignArt(text, managedClient(), approval),
      )
      .then((next) => {
        if (live) setArt({ key, art: next });
      })
      // Nothing to flag from a design that cannot be read; the view draws the release's.
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds what the read uses
  }, [key]);
  return art && art.key === key ? art.art : null;
}

/**
 * DG-326: where a shown document's approval record is read: the publication shown to a reader,
 * else the document's current publication (the head is drawn as that approval holds it).
 */
export function approvalSourceOf(
  shown: {
    document: { id: string };
    publication: { id: string } | null;
  } | null,
): ApprovalSource | null {
  if (!shown) return null;
  return shown.publication
    ? { publicationId: shown.publication.id }
    : { documentId: shown.document.id };
}

/** A stable key of `approval`, for effects and memos. */
export function approvalSourceKey(approval: ApprovalSource | null): string {
  if (!approval) return "";
  return "publicationId" in approval
    ? `p:${approval.publicationId}`
    : `d:${approval.documentId}`;
}
