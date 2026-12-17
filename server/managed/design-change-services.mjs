import { createHash } from "node:crypto";
import { CatalogError } from "../catalog-core.mjs";
import {
  DESIGN_ANCHORS,
  DESIGN_FAMILIES,
  DESIGN_SLUGS,
  DESIGN_TONES,
} from "./design-catalog.mjs";
import { isDocumentDesign } from "./design-layouts.mjs";
import { logSafely } from "./http.mjs";
import { loadVisitedIndex, resolveSubject } from "./design-resolution.mjs";
import { changeStack } from "./repositories/design-changes.mjs";
import {
  THEME_ARTWORK_MEDIA_TYPES,
  themeArtworkExtension,
  themeArtworkFormat,
} from "../../src/spec/theme-artwork-rules.mjs";

/**
 * DG-178 (owner decisions 2026-10-19): administrators change a tenant's design pieces (the
 * pictures) and page design layouts (where a design puts them) directly, without approval, and
 * every document using them shows the change at once. Each change is kept: undo walks back
 * through every earlier version, and "restore original" is itself a change that can be undone.
 *
 * The catalog services spread these operations into their own (catalog-services.mjs), handing
 * over the store, the tenant, their service context `c` and administrator authority, the
 * catalog's `guard` / `unwrap` for refusals inside a transaction, and `onChange`. Every
 * transaction authenticates with `c.authenticate(tx …)` first (the revocation-window
 * inventory follows that gate within this module).
 *
 * The state every read and write answers (`GET /api/catalog/design`):
 * `{ pieces: [{ slug, revision, mediaType, changedAt, canUndo }], layouts: { [design]:
 * { placements, changedAt, canUndo } }, added: [{ slug, label, description, family, anchor,
 * size, bleed, tone, revision, mediaType, changedAt, canUndo }], retired: [{ slug, label,
 * revision, mediaType, changedAt, canUndo }], editable }` (a retired release piece has null
 * label and revision; a retired added piece has null label). Only changed keys are listed; a piece whose `revision` is
 * null, or a layout whose `placements` is null, is the release's (or, for an added piece, the
 * picture it was added with) again. The latest row of a picture or layout always holds its
 * current state (an undo appends a copy of the version it returns to), so the stack is only
 * needed to know what an undo returns to.
 *
 * Added and retired pieces (migration 050): a slug's piece rows read as a stack too, its top
 * the current state (an entry: added; none: retired; no rows: the release's piece).
 *
 * DG-323 deliverable B (fold and freeze, RS-27 concept §3.3 and §3.6): migration 082 freezes
 * the DG-178 tables (every insert refused) and the starter run folds a tenant's changes into
 * its default theme's `artwork` once (design-fold.mjs). Every write here is refused with
 * `DESIGN_MOVED_CODE` and `DESIGN_MOVED_MESSAGE` (409): design changes go through Design (a
 * theme revision, reviewed and published). The reads stay: once the tenant is folded they
 * answer from the default theme's effective artwork (a slug null there is retired, an added one too, one
 * with a picture replaced, a slug the release does not ship added), before that from the
 * frozen rows; `editable` and every `canUndo` are false, and layouts are the frozen rows'.
 * DG-328 F (owner decision 2026-11-19): the starter run copies a document design's frozen
 * layout into the stored document design once (design-fold.mjs `foldDesignLayouts`); from its
 * layout fold row on, that design's layout is no longer listed and the published document
 * design alone places the art (src/catalog/design-overrides.ts `designPlacementsOf`).
 * The seed marker rows are no longer written: every release piece no row retired is live.
 */
/** The stable code of the refusal every design change write answers (DG-323). */
export const DESIGN_MOVED_CODE = "design-moved";
/** The exact message of that refusal; the client shows it (design-edit-layer.tsx). */
export const DESIGN_MOVED_MESSAGE = "Design changes now go through Design";
/** The refusal of a design change write: 409, `DESIGN_MOVED_CODE`. */
export class DesignMovedError extends CatalogError {
  constructor() {
    super(409, DESIGN_MOVED_MESSAGE);
    this.code = DESIGN_MOVED_CODE;
  }
}
/** What an administrator's added piece starts with (they choose name and picture only). */
export const ADDED_PIECE_DEFAULTS = Object.freeze({
  description: "Added by an administrator.",
  family: "background",
  anchor: "top-right",
  size: 0.4,
  bleed: false,
  tone: "light",
});
const PIECE_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The slug a piece's name gives (lowercase words joined by hyphens), or null. */
export function designSlugFromName(name) {
  if (typeof name !== "string") return null;
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return PIECE_SLUG.test(slug) ? slug : null;
}
/** A stored added entry as the state lists it (unknown or invalid values take the defaults). */
function addedEntry(entry) {
  const d = ADDED_PIECE_DEFAULTS;
  const size = Number(entry?.size);
  return {
    label: typeof entry?.label === "string" ? entry.label : "",
    description:
      typeof entry?.description === "string"
        ? entry.description
        : d.description,
    family: DESIGN_FAMILIES.includes(entry?.family) ? entry.family : d.family,
    anchor: DESIGN_ANCHORS.includes(entry?.anchor) ? entry.anchor : d.anchor,
    size: Number.isFinite(size) && size >= 0.05 && size <= 1 ? size : d.size,
    bleed: typeof entry?.bleed === "boolean" ? entry.bleed : d.bleed,
    tone: DESIGN_TONES.includes(entry?.tone) ? entry.tone : d.tone,
  };
}
const grouped = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const list = groups.get(row[key]) ?? [];
    list.push(row);
    groups.set(row[key], list);
  }
  return groups;
};
const HASH = /^sha256:([a-f0-9]{64})$/;
const everyone = async () => true;

/**
 * The default theme's effective artwork (`{ [slug]: piece | null }`) of a folded tenant, or
 * null while it is not folded. Resolved under server authority, as every signed-in person read
 * the DG-178 state before: the default theme is the tenant's brand, and only its artwork (the
 * pieces and their pictures' hashes) leaves this module.
 *
 * DG-337: `memo` (one services instance's, so one tenant's, or none) remembers that the tenant
 * is folded once a read saw its fold row: that row is permanent and immutable (migration 082
 * refuses its update, delete and truncate), so the check is not read again. A tenant not
 * folded yet is never remembered: the starter run may fold it at any time.
 */
async function foldedArtworkOf(tx, tenantId, memo) {
  if (!memo?.folded) {
    if (!(await tx.designChanges.fold({ tenantId }))) return null;
    if (memo) memo.folded = true;
  }
  const subject = { kind: "diagram", data: {} };
  const loaded = await loadVisitedIndex(tx, {
    readable: everyone,
    tenantId,
    subjects: [subject],
  });
  const artwork = (await resolveSubject(subject, loaded))?.effective?.artwork;
  return artwork && typeof artwork === "object" ? artwork : {};
}

/**
 * The tenant's pieces now: `live` maps each current slug to its added piece (null: the
 * release's), `added` and `retired` the state's lists, `pictures` each piece's current picture
 * by slug (`{ revision, mediaType, changedAt, canUndo }`, only changed ones).
 */
async function tenantPieces(tx, tenantId, memo) {
  const artwork = await foldedArtworkOf(tx, tenantId, memo);
  return artwork ? piecesOfTheme(artwork) : piecesOfRows(tx, tenantId);
}

/**
 * The pieces of a folded tenant's default theme artwork (`{ [slug]: piece | null }`). A slug the
 * theme sets to null is retired, a release piece and an added one alike (DG-328 E1: a document
 * naming either is flagged); the merged artwork keeps no label for it, so its label is null.
 * Exported for its unit test.
 */
export function piecesOfTheme(artwork) {
  const live = new Map();
  const added = [];
  const retired = [];
  const pictures = new Map();
  for (const slug of DESIGN_SLUGS)
    if (!Object.hasOwn(artwork, slug)) live.set(slug, null);
  for (const [slug, piece] of Object.entries(artwork)) {
    const shipped = DESIGN_SLUGS.includes(slug);
    if (piece === null) {
      retired.push({
        slug,
        label: null,
        revision: null,
        mediaType: null,
        changedAt: null,
        canUndo: false,
      });
      continue;
    }
    const hash = HASH.exec(typeof piece?.image === "string" ? piece.image : "");
    const mediaType =
      THEME_ARTWORK_MEDIA_TYPES[piece?.format] ?? "image/svg+xml";
    const picture = hash
      ? { revision: hash[1], mediaType, changedAt: null, canUndo: false }
      : null;
    if (shipped) {
      live.set(slug, null);
      if (picture) pictures.set(slug, picture);
      continue;
    }
    if (!picture) continue;
    const entry = {
      slug,
      ...addedEntry(piece),
      revision: picture.revision,
      mediaType,
      changedAt: null,
      canUndo: false,
    };
    live.set(slug, entry);
    added.push(entry);
    pictures.set(slug, picture);
  }
  return { live, added, retired, pictures };
}

async function piecesOfRows(tx, tenantId) {
  // DG-337: both row sets in one read when the repository offers it.
  const both =
    typeof tx.designChanges.piecesAndArtRows === "function"
      ? await tx.designChanges.piecesAndArtRows({ tenantId })
      : null;
  const rows = grouped(
    both?.pieces ?? (await tx.designChanges.pieceRows({ tenantId })),
    "slug",
  );
  const live = new Map();
  const added = [];
  const retired = [];
  for (const slug of DESIGN_SLUGS) if (!rows.has(slug)) live.set(slug, null);
  for (const [slug, list] of rows) {
    const stack = changeStack(list);
    const top = stack.at(-1);
    const changedAt = list.at(-1).createdAt;
    if (!top) {
      if (DESIGN_SLUGS.includes(slug)) live.set(slug, null);
      continue;
    }
    if (top.entry) {
      live.set(slug, top);
      added.push({
        slug,
        ...addedEntry(top.entry),
        revision: top.revision,
        mediaType: top.mediaType,
        changedAt,
        canUndo: false,
      });
      continue;
    }
    const named = stack.findLast((row) => row.entry);
    retired.push({
      slug,
      label: named ? addedEntry(named.entry).label : null,
      // An added piece's own picture, for the shelf's card (a release piece has its file).
      revision: named?.revision ?? null,
      mediaType: named?.mediaType ?? null,
      changedAt,
      canUndo: false,
    });
  }
  const known = new Set([
    ...live.keys(),
    ...retired.map((piece) => piece.slug),
  ]);
  const pictures = new Map();
  for (const [slug, list] of grouped(
    both?.art ?? (await tx.designChanges.artRows({ tenantId })),
    "slug",
  )) {
    const latest = list.at(-1);
    if (!known.has(slug)) continue;
    pictures.set(slug, {
      revision: latest.revision,
      mediaType: latest.mediaType,
      changedAt: latest.createdAt,
      canUndo: false,
    });
  }
  return { live, added, retired, pictures };
}

/**
 * DG-569: the tenant default theme's effective artwork once the tenant is folded, else null (the
 * frozen rows still answer the design state). What a contract answer fills the slugs of a
 * design's own theme chain with (`presentResolution`'s `artworkFallback`).
 */
export async function defaultThemeArtwork(tx, tenantId) {
  // A store without the design change repository (a test double) has no fold to read.
  if (typeof tx.designChanges?.fold !== "function") return null;
  return foldedArtworkOf(tx, tenantId, null);
}

/**
 * DG-569: the artwork the theme chain of `subject` (a stored subject, design-resolution.mjs:
 * `{ kind: "doc", data: frontMatter }` names the document's design) sets, or null when that
 * chain is the tenant default theme's own (the design state already answers it). Designs and
 * themes `readable` refuses contribute nothing, as for any resolution.
 */
async function ownArtworkOf(tx, tenantId, subject, readable) {
  const loaded = await loadVisitedIndex(tx, {
    readable,
    tenantId,
    subjects: [subject],
  });
  const resolved = await resolveSubject(subject, loaded);
  if (!resolved || resolved.defaults?.includes("theme")) return null;
  const artwork = resolved.effective?.artwork;
  return artwork && typeof artwork === "object" ? artwork : null;
}

/**
 * The slugs of a tenant's current design pieces (the release's, without the retired ones, with
 * the added ones; from the default theme once folded), as `decorationDiagnostics` checks a
 * document's `::decoration` lines against them: the saved diagnostics (source-selection.mjs)
 * and MCP's `document_validate` flag a decoration exactly as the client does.
 *
 * DG-569: with `subject`, the pieces of the content it names first (design-resolution.mjs
 * `artworkOverDefault`, the same order): its
 * design's own theme chain sets a piece live (a release slug, or an added one with a picture)
 * or retired (null); every slug it does not set keeps the default's state. `readable` is the
 * caller's `publication.read` decision for the design layers (default: the server's authority).
 */
export async function currentDesignSlugs(
  tx,
  tenantId,
  { subject = null, readable = everyone } = {},
) {
  const live = new Set((await tenantPieces(tx, tenantId)).live.keys());
  const own = subject
    ? await ownArtworkOf(tx, tenantId, subject, readable)
    : null;
  if (!own) return [...live];
  for (const [slug, piece] of Object.entries(own)) {
    if (piece === null) live.delete(slug);
    else if (
      DESIGN_SLUGS.includes(slug) ||
      HASH.test(typeof piece?.image === "string" ? piece.image : "")
    )
      live.add(slug);
  }
  return [...live];
}

export function createDesignChangeOperations({
  store,
  tenantId,
  context: c,
  logger = () => {},
}) {
  /** This instance's (one tenant's) positive fold memo (`foldedArtworkOf`). */
  const memo = { folded: false };
  /**
   * DG-338: the design generation (`designChanges.generation`) whose state this instance last
   * answered in full, with that answer's tag; null until one read saw the same generation
   * before and after building the state.
   */
  let known = null;
  async function state(tx) {
    const pieces = await tenantPieces(tx, tenantId, memo);
    const layouts = grouped(
      await tx.designChanges.layoutRows({ tenantId }),
      "designId",
    );
    // DG-328 F: a design whose frozen layout the starter run settled (a layout fold row) is
    // placed by its published document design alone, so its frozen layout is no longer listed.
    const settled = layouts.size
      ? await tx.designChanges.layoutFolds({ tenantId })
      : new Map();
    return {
      pieces: [...pieces.pictures].map(([slug, picture]) => ({
        slug,
        ...picture,
      })),
      layouts: Object.fromEntries(
        [...layouts]
          .filter(([id]) => isDocumentDesign(id) && !settled.has(id))
          .map(([id, rows]) => {
            const latest = rows.at(-1);
            return [
              id,
              {
                placements: latest.placements,
                changedAt: latest.createdAt,
                canUndo: false,
              },
            ];
          }),
      ),
      added: pieces.added,
      retired: pieces.retired,
      editable: false,
    };
  }

  /**
   * The tenant's current pieces as catalog entries (`design-catalog.mjs` entries, for
   * `/api/catalog/all` and the MCP catalog tools): the release's `entries` without the retired
   * ones, then the added ones; `src` is each piece's current picture.
   */
  async function currentEntries(tx, release) {
    const pieces = await tenantPieces(tx, tenantId, memo);
    const pictureOf = (slug) => {
      const latest = pieces.pictures.get(slug);
      return latest?.revision ? latest : null;
    };
    const url = (slug, picture) =>
      `/api/catalog/design-art/${slug}/${picture.revision}.${themeArtworkExtension(picture.mediaType) ?? "svg"}`;
    const out = [];
    for (const entry of release) {
      if (!pieces.live.has(entry.slug) || pieces.live.get(entry.slug)) continue;
      const picture = pictureOf(entry.slug);
      out.push(
        picture
          ? {
              ...entry,
              format: themeArtworkFormat(picture.mediaType) ?? "svg",
              src: url(entry.slug, picture),
            }
          : entry,
      );
    }
    for (const piece of pieces.added) {
      const picture = pictureOf(piece.slug) ?? piece;
      out.push(
        Object.freeze({
          name: `design/${piece.slug}`,
          slug: piece.slug,
          label: piece.label,
          description: piece.description,
          family: piece.family,
          anchor: piece.anchor,
          bleed: piece.bleed,
          size: piece.size,
          tone: piece.tone,
          format: themeArtworkFormat(picture.mediaType) ?? "svg",
          source: "Added by an administrator",
          curated: false,
          tags: Object.freeze([]),
          aliases: Object.freeze([]),
          src: url(piece.slug, picture),
        }),
      );
    }
    return out;
  }

  /** A design change write: a signed-in session, then always the DG-323 refusal. */
  async function moved(actor) {
    await store.read((tx) => c.authenticate(tx, actor));
    throw new DesignMovedError();
  }

  return {
    /**
     * The tenant's current pieces as catalog entries, `release` the release's entries
     * (`designCatalogOf(engine).entries`), inside the caller's gated read transaction (it sees
     * only committed rows, so the fold memo never remembers an uncommitted fold). Not a route.
     */
    currentDesignEntries: ({ tx, release }) => currentEntries(tx, release),
    /** DG-323: nothing to seed any more (the seed marker table is frozen); kept for callers. */
    seedDesign: async () => {},
    /**
     * GET /api/catalog/design: the tenant's design state, for any signed-in person, as
     * `{ etag, state }`. `etag` is the DG-279 strong validator, the SHA-256 of the state's
     * JSON, so the route's 304 means what it always meant.
     *
     * DG-338: version first. After the session check, one statement reads the design
     * generation; when this instance answered that same generation before and the caller's
     * `ifNoneMatch` names that answer's tag, the state is not built (`state: null`, the route
     * answers 304). The pair is remembered only when the generation read again after the
     * state is unchanged: each statement sees the newest commits (READ COMMITTED), and the
     * generation never returns to an earlier value, so an equal pair means nothing changed
     * while the state was read. A generation already remembered is not read again (its state
     * hashes to the remembered tag). A new process starts with nothing remembered.
     */
    readDesign: ({ actor, ifNoneMatch }) =>
      store.read(async (tx) => {
        await c.authenticate(tx, actor);
        const generation = await tx.designChanges.generation({ tenantId });
        if (
          known?.generation === generation &&
          typeof ifNoneMatch === "string" &&
          ifNoneMatch === known.etag
        )
          return { etag: known.etag, state: null };
        const value = await state(tx);
        const etag = `"${createHash("sha256").update(JSON.stringify(value)).digest("hex")}"`;
        // Already remembered for this generation: nothing to learn, no second read.
        if (
          known?.generation !== generation &&
          (await tx.designChanges.generation({ tenantId })) === generation
        )
          known = { generation, etag };
        return { etag, state: value };
      }),
    /**
     * GET /api/catalog/design-art/<slug>/<revision>.<ext>: a stored picture, or null. A frozen
     * DG-178 picture of that piece first; otherwise the theme artwork stored under that hash
     * (DG-328), since the client draws a theme's pieces through this path whatever stored them.
     *
     * DG-569: the bytes answered always have the SHA-256 asked for. A render grant opens this
     * path by hash alone (render-jobs.mjs `renderScopeAllowlist`), so the hash must name the
     * bytes. The database holds `theme_artwork` to that; a frozen row's `revision` it checks
     * only for its shape, so its bytes are hashed here. A row that does not match is not
     * served, to anyone, and leaves one log line (no bytes) that explains the missing picture.
     */
    readDesignArt: ({ actor, slug, revision }) =>
      store.read(async (tx) => {
        await c.authenticate(tx, actor);
        const frozen = await tx.designChanges.artBytes({
          tenantId,
          slug,
          revision,
        });
        if (frozen) {
          const actual = createHash("sha256")
            .update(frozen.bytes)
            .digest("hex");
          if (actual === revision) return frozen;
          logSafely(logger, {
            event: "design-art-mismatch",
            slug,
            expected: revision,
          });
        }
        if (!tx.themeArtwork) return null;
        const stored = await tx.themeArtwork.get({ tenantId, hash: revision });
        return stored
          ? { mediaType: stored.mediaType, bytes: stored.bytes, revision }
          : null;
      }),
    /** PUT /api/catalog/design/art: refused (DG-323). */
    writeDesignArt: ({ actor }) => moved(actor),
    /** PUT /api/catalog/design/layout: refused (DG-323). */
    writeDesignLayout: ({ actor }) => moved(actor),
    /** POST /api/catalog/design/piece: refused (DG-323). */
    addDesignPiece: ({ actor }) => moved(actor),
    /** POST /api/catalog/design/retire: refused (DG-323). */
    retireDesignPiece: ({ actor }) => moved(actor),
    /** POST /api/catalog/design/undo: refused (DG-323). */
    undoDesign: ({ actor }) => moved(actor),
  };
}
