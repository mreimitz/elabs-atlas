/**
 * DG-328 D1: a published document design's art zones are where the paged view and the PDF put
 * a document's artwork. Two parts:
 *
 * 1. `zonePlacements(zones)` (pure): a document design's `zones` (schema/document-design.v1.json,
 *    `$defs/zone`) as the placement rules `page-art.ts` paints (`DesignPlacement`, in the zones'
 *    order, so a rule's index is its position here). Art zones and repeating logo zones convert:
 *    - `content: { art: <slug> }` is `design/<slug>`; a cover `logo` zone is drawn by `CoverLogo`; an every-page
 *      or closing-band logo resolves its theme role. Text zones are not drawn by the page-art layer.
 *    - `on: cover` and `on: chapter` are the cover and the chapter openers. `on: every` repeats on physical pages,
 *      bounded by optional start-page/end-page. `on: closing` (DG-581) is the document's closing band
 *      (`insertClosingArt`). Documents have no named layouts.
 *    - An `anchor` that is a page-art anchor (the eight corners and sides, and `behind-next`:
 *      full page width behind the next figure or card, a band's middle) is `at` as it is, with
 *      `size` (default 0.5, the page art's own default for a marker without one), `bleed`
 *      (default false), `every` and `alternate`. `center` and `full` have no page-art anchor:
 *      they sit at the page centre (`x`, `y` 0.5), `full` at the whole page width.
 *    - A `rect` (page shares) places the picture by its centre (`x`, `y`, to 6 decimals) at the
 *      rect's width (`size`, kept within 0.05 to 1); the picture keeps its own proportions, so
 *      `h` only moves the centre. The centre may lie off the page (-0.5 to 1.5, what a DG-178
 *      layout could hold), and the picture is drawn there as such a layout drew it. With both,
 *      the rect places and the anchor names the side `alternate` mirrors (as a DG-178 hand-moved
 *      placement); without an anchor that side is `top-left`.
 *    - `content.art` is any Design piece slug, a digit first included (an added "3D wave").
 *    - `flip` mirrors the picture (`ZonePlacement.flip`, `data-flip`).
 *
 * 2. `loadPublishedDocumentDesign(client, name, pin)`: the published document design a document
 *    resolves to, read only through the publication reads (`GET /design-area`, the Document
 *    designs section's library listing, `GET /documents/{id}/published` and, for a pinned
 *    version, `GET /documents/{id}/publications` and `GET /publications/{id}/snapshot`); never a
 *    draft, so a draft's change reaches no document until it is approved and published. The
 *    version follows src/spec/theme-resolution.mjs `selectPublication`: the pin
 *    (`design-version:`) exactly, else the highest published version. Kept for a minute per
 *    client and name (as `design-default.ts` keeps the tenant default), counted from when the
 *    Document designs listing it reads was read, so it is never older than a minute; a failed
 *    read is not kept.
 *
 * 3. `loadDocumentDesign(client, name, frontMatter)` (DG-547): the same for a whole document, its
 *    theme package first. The shared resolver chooses the package version
 *    (`selectPackageVersion`: `package-version:` exactly, an old `design-version:` the first
 *    package version that froze it, else the latest release), and only the design publication
 *    that version froze is read. `loadDesignTheme` then resolves the theme as the document, so
 *    the theme is that package version's too. A design in no package is part 2, unchanged.
 *
 *    DG-326: given where the document's approval record is read (`ApprovalSource`: its current
 *    publication, or the one publication being shown or exported), the records that still apply
 *    to its links go to the resolver as `approved`, as the server's `subjectApproved` does: the
 *    package version recorded holds that package major, else a document design version recorded
 *    before packages holds that design major. So an approved document keeps drawing the major it
 *    was approved on after its package's next major, in the editor, its print and its files.
 */
import { parse } from "yaml";
import {
  contentLinks,
  createDesignIndex,
  resolveTheme,
  selectPackageVersion,
  selectPublication,
  type DesignRecord,
  type EffectiveTheme,
  type Link,
  type PackageRecord,
} from "../../../spec/theme-resolution.mjs";
import { isManagedApiError, type ManagedClient } from "../../client";
import type {
  DesignAreaPackage,
  PackageReleaseMember,
  PublicationApproved,
} from "../../guards";
import {
  coverLogoArt,
  type DocumentCoverMark,
  type ZoneRect,
} from "./cover-logo";
import type { ZonePlacement } from "./page-art";
import type { DecorationAnchor, DesignArt } from "./types";

/** The page-art anchors a zone anchor maps to as it is. */
const PAGE_ANCHORS: ReadonlySet<string> = new Set<DecorationAnchor>([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-middle",
  "right-middle",
  "top",
  "bottom",
  "behind-next",
]);
/** A zone without `size`: the page art's default share (`decorationSize`). */
export const ZONE_DEFAULT_SIZE = 0.5;
/** A Design piece slug (schema/document-design.v1.json `$defs/zone` `content.art`). */
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const share = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const clampSize = (value: number) => Math.min(1, Math.max(0.05, value));
/**
 * A centre to 6 decimals: a DG-178 centre has at most 4 and its rect edge 6
 * (design-fold.mjs `layoutZone`), so a folded one reads back to exactly the stored centre.
 */
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** One zone as a placement rule; null for a zone the page art does not draw (module comment). */
export function zonePlacement(
  value: unknown,
  logos: Record<string, string | null> = {},
): ZonePlacement | null {
  const zone = record(value);
  const content = record(zone.content);
  const art =
    content.art ??
    ((zone.on === "every" || zone.on === "closing") &&
    typeof content.logo === "string"
      ? logos[content.logo]
      : null);
  if (typeof art !== "string" || !SLUG.test(art)) return null;
  if (
    zone.on !== "cover" &&
    zone.on !== "chapter" &&
    zone.on !== "every" &&
    zone.on !== "closing"
  )
    return null;
  const anchor = typeof zone.anchor === "string" ? zone.anchor : null;
  const rect = record(zone.rect);
  const [x, y, w, h] = [rect.x, rect.y, rect.w, rect.h].map(share);
  const byRect =
    x !== undefined && y !== undefined && w !== undefined && h !== undefined;
  if (!byRect && anchor === null) return null;
  const size = share(zone.size);
  const at: DecorationAnchor =
    anchor !== null && PAGE_ANCHORS.has(anchor)
      ? (anchor as DecorationAnchor)
      : byRect
        ? "top-left"
        : "top";
  const placement: ZonePlacement = {
    on: zone.on,
    art: `design/${art}` as DesignArt,
    at,
    size: byRect
      ? clampSize(w)
      : anchor === "full"
        ? 1
        : clampSize(size ?? ZONE_DEFAULT_SIZE),
    bleed: zone.bleed === true,
  };
  if (typeof zone.every === "number" && Number.isInteger(zone.every))
    placement.every = zone.every;
  if (zone.alternate === true) placement.alternate = true;
  if (typeof zone["start-page"] === "number")
    placement.startPage = zone["start-page"];
  if (typeof zone["end-page"] === "number")
    placement.endPage = zone["end-page"];
  if (byRect) {
    placement.x = round6(x + w / 2);
    placement.y = round6(y + h / 2);
  } else if (!PAGE_ANCHORS.has(anchor!)) {
    // `center` or `full`: the page centre.
    placement.x = 0.5;
    placement.y = 0.5;
  }
  if (zone.flip === true) placement.flip = true;
  return placement;
}

/** A document design's `zones` as the placement rules the page art paints, in their order. */
export function zonePlacements(
  zones: unknown,
  logos: Record<string, string | null> = {},
): ZonePlacement[] {
  return Object.values(record(zones)).flatMap((zone) => {
    const placement = zonePlacement(zone, logos);
    return placement ? [placement] : [];
  });
}

/** A published document design, as one document resolves to it. */
export interface PublishedDocumentDesign {
  /** Its `design:` name. */
  name: string;
  version: string;
  publicationId: string;
  /** Its art zones as placement rules (`zonePlacements`). */
  placements: ZonePlacement[];
  /** DG-328 G: its cover logo zone and logo override (`coverLogoSetting`). */
  logo: CoverLogoSetting;
  /** DG-328 G: its manifest, which the theme's logo is resolved for (`loadDocumentCoverMark`). */
  manifest: Record<string, unknown>;
  /** DG-547: the theme package version it was resolved through; absent for none. */
  through?: PackageThrough;
}

/** DG-547: what `loadDesignTheme` resolves a packaged design's theme from. */
export interface PackageThrough {
  /** The chosen package version's publication. */
  publicationId: string;
  /** The document's own design keys (`documentData`). */
  data: Record<string, unknown>;
  /** The package versions the choice was made from. */
  entries: PackageRecord[];
  /** The design publication that version froze. */
  design: DesignRecord;
  /** DG-326: the approval records the choice was made with (`ApprovalSource`). */
  approved: ResolverApproved;
  /** The theme publication that version froze; null when it holds no theme. */
  themePublicationId: string | null;
}

/**
 * DG-326: where a document's approval record is read: the document's current publication (the
 * editor and its print, which draw the draft as the server resolves it), or one publication (a
 * publication shown or exported).
 */
export type ApprovalSource = { documentId: string } | { publicationId: string };

/** DG-326: the records a document's links take, as the resolver's `approved`. */
export interface ResolverApproved {
  /** The document design version recorded, while the document names that design. */
  design: string | null;
  /** The theme package version recorded. */
  package: { name: string; version: string } | null;
}

/** The publication reads the loader uses (no draft read among them). */
export type DocumentDesignReader = Pick<
  ManagedClient,
  | "getDesignArea"
  | "listLibrary"
  | "getPublishedDocument"
  | "listPublications"
  | "getPublicationSnapshot"
>;

/** The Design area's Document designs section (`design-source.ts` `SECTION_SLOTS`). */
const DOCUMENTS_SLOT = "design-documents";
const LIST_LIMIT = 100;
const KEPT_FOR_MS = 60_000;

function manifestOf(text: string): Record<string, unknown> {
  try {
    return record(parse(text));
  } catch {
    return {};
  }
}

interface Candidate {
  publicationId: string;
  version: string;
  createdAt: string;
  manifest: Record<string, unknown>;
}

const candidateOf = (
  publication: { id: string; createdAt: string },
  text: string,
): Candidate | null => {
  const manifest = manifestOf(text);
  return typeof manifest.version === "string"
    ? {
        publicationId: publication.id,
        version: manifest.version,
        createdAt: publication.createdAt,
        manifest,
      }
    : null;
};

/** The reads the Document designs section lookup makes (`readDocumentDesignsSection`). */
export type DocumentDesignsSectionReader = Pick<
  ManagedClient,
  "getDesignArea" | "listLibrary" | "getPublishedDocument"
>;

type PublishedRead = Awaited<ReturnType<ManagedClient["getPublishedDocument"]>>;

/** One current published document design in the section, with its parsed manifest. */
export interface CurrentDocumentDesign {
  read: PublishedRead;
  manifest: Record<string, unknown>;
}

/**
 * The Design area's Document designs section as the reader sees it: its folder, whether the
 * viewer hint says this person may change its designs (the server checks every write again),
 * and its current published designs, read on first ask. `failed` holds the designs whose read
 * failed; a listing with one is not kept, so the next ask reads again.
 */
export interface DocumentDesignsSection {
  folderId: string;
  mayChange: boolean;
  /** DG-547: the current version of every theme package the reader may read. */
  packages: DesignAreaPackage[];
  designs(): Promise<{ current: CurrentDocumentDesign[]; failed: unknown[] }>;
}

const sections = new WeakMap<
  object,
  { at: number; read: Promise<DocumentDesignsSection | null> }
>();

async function readSection(
  client: DocumentDesignsSectionReader,
): Promise<DocumentDesignsSection | null> {
  let area: Awaited<
    ReturnType<DocumentDesignsSectionReader["getDesignArea"]>
  >["value"];
  try {
    area = (await client.getDesignArea({ limit: LIST_LIMIT })).value;
  } catch (error) {
    // No administrator has opened the Design area yet: no stored design at all.
    if (isManagedApiError(error) && error.status === 404) return null;
    throw error;
  }
  const folder = area.children.items.find(
    (item) => item.slot === DOCUMENTS_SLOT,
  );
  if (!folder) return null;
  let listing: ReturnType<DocumentDesignsSection["designs"]> | null = null;
  const list = async () => {
    const listed = await client.listLibrary({
      folderId: folder.id,
      limit: LIST_LIMIT,
    });
    const reads = await Promise.allSettled(
      listed.items
        .filter((item) => item.kind === "document-design")
        .map((item) => client.getPublishedDocument(item.id)),
    );
    const current: CurrentDocumentDesign[] = [];
    const failed: unknown[] = [];
    for (const read of reads)
      if (read.status === "fulfilled")
        current.push({
          read: read.value,
          manifest: manifestOf(read.value.snapshot.root.yaml),
        });
      else failed.push(read.reason);
    return { current, failed };
  };
  return {
    folderId: folder.id,
    mayChange: Boolean(
      area.viewer?.sections.some(
        (section) => section.folderId === folder.id && section.changes,
      ),
    ),
    packages: area.packages ?? [],
    designs() {
      if (listing) return listing;
      const read = list();
      listing = read;
      // A failed listing, or one with a failed design read, is not kept.
      read.then(
        ({ failed }) => {
          if (failed.length && listing === read) listing = null;
        },
        () => {
          if (listing === read) listing = null;
        },
      );
      return read;
    },
  };
}

/**
 * The Document designs section (null: no Design area yet, or no such section), shared by the
 * design loader below and the paged view's "where is this design changed" link
 * (`design-edit.ts` `documentDesignHome`). Kept for a minute per client, its listing too; a
 * failed read is not kept.
 */
export function readDocumentDesignsSection(
  client: DocumentDesignsSectionReader,
): Promise<DocumentDesignsSection | null> {
  return sectionEntry(client).read;
}

/** The held section read and when it was read (its listing is no older than that). */
function sectionEntry(client: DocumentDesignsSectionReader): {
  at: number;
  read: Promise<DocumentDesignsSection | null>;
} {
  const held = sections.get(client);
  if (held && Date.now() - held.at < KEPT_FOR_MS) return held;
  const read = readSection(client);
  const entry = { at: Date.now(), read };
  sections.set(client, entry);
  read.catch(() => {
    if (sections.get(client) === entry) sections.delete(client);
  });
  return entry;
}

async function readDesign(
  client: DocumentDesignReader,
  name: string,
  pin: string | null,
  sectionRead: Promise<DocumentDesignsSection | null>,
  approved: string | null,
): Promise<PublishedDocumentDesign | null> {
  const section = await sectionRead;
  if (!section) return null;
  const { current, failed } = await section.designs();
  // The loader needs every design: one that cannot be read fails the whole read.
  if (failed.length) throw failed[0];
  const named = current
    .filter(({ manifest }) => manifest.design === name)
    .map(({ read }) => read);
  if (!named.length) return null;
  let candidates: Candidate[];
  if (pin === null && approved === null) {
    // Each document's current publication is its highest version (a design approval must step
    // the version up, server/managed/design-versions.mjs).
    candidates = named.flatMap((read) => {
      const one = candidateOf(read.publication, read.snapshot.root.yaml);
      return one ? [one] : [];
    });
  } else {
    const lists = await Promise.all(
      named.map((read) =>
        client.listPublications(read.document.id, { limit: LIST_LIMIT }),
      ),
    );
    const snapshots = await Promise.all(
      lists
        .flatMap((page) => page.items)
        .map((publication) => client.getPublicationSnapshot(publication.id)),
    );
    candidates = snapshots.flatMap((read) => {
      const one = candidateOf(read.publication, read.snapshot.root.yaml);
      return one && one.manifest.design === name ? [one] : [];
    });
  }
  const chosen = selectPublication(candidates, { pin, approved }).publication;
  return chosen ? publishedDesign(name, chosen) : null;
}

const publishedDesign = (
  name: string,
  chosen: Candidate,
): PublishedDocumentDesign => ({
  name,
  version: chosen.version,
  publicationId: chosen.publicationId,
  placements: zonePlacements(chosen.manifest.zones),
  logo: coverLogoSetting(chosen.manifest),
  manifest: chosen.manifest,
});

const kept = new WeakMap<
  object,
  Map<string, { at: number; read: Promise<PublishedDocumentDesign | null> }>
>();

/**
 * The published document design `name` (pinned to `pin` when the document names a
 * `design-version:`; else, DG-326, held to the major of the `approved` version an approval
 * recorded), or null when there is none the reader may read: the Design area not opened, no
 * design of that name, no publication of the pinned version. A read that fails rejects, and is
 * not kept.
 */
export function loadPublishedDocumentDesign(
  client: DocumentDesignReader,
  name: string,
  pin: string | null = null,
  approved: string | null = null,
): Promise<PublishedDocumentDesign | null> {
  return keep(
    client,
    kept,
    `${name}\u0000${pin ?? ""}\u0000${approved ?? ""}`,
    (section) => readDesign(client, name, pin, section, approved),
  );
}

/** One design read, held in `store` by `key` (`loadPublishedDocumentDesign`). */
function keep(
  client: DocumentDesignReader,
  store: typeof kept,
  key: string,
  load: (
    section: Promise<DocumentDesignsSection | null>,
  ) => Promise<PublishedDocumentDesign | null>,
): Promise<PublishedDocumentDesign | null> {
  let reads = store.get(client);
  if (!reads) {
    reads = new Map();
    store.set(client, reads);
  }
  const held = reads.get(key);
  if (held && Date.now() - held.at < KEPT_FOR_MS) return held.read;
  // The design is read from the held section's listing, so it expires when that listing does
  // (review 2026-11-20, D2-2): never held past a minute after the listing was read.
  const section = sectionEntry(client);
  const read = load(section.read);
  const entry = { at: Math.min(Date.now(), section.at), read };
  reads.set(key, entry);
  read.catch(() => {
    if (reads.get(key) === entry) reads.delete(key);
  });
  return read;
}

// ── DG-547: the theme package ────────────────────────────────────────────────

const DESIGN_KIND = "document-design";

/**
 * What the resolver reads of a document drawn with the design `name`: the design by name (a
 * document that names none is drawn with the tenant's default, as the server resolves it) and
 * its pins. Pins beside another design's name are not this design's.
 */
function documentData(
  name: string,
  frontMatter: Record<string, unknown> | null,
): Record<string, unknown> {
  const data: Record<string, unknown> = { design: name };
  const own = contentLinks("document", frontMatter).design;
  if (!own || own.name === name)
    for (const key of ["design-version", "package-version"])
      if (frontMatter?.[key] !== undefined && frontMatter[key] !== null)
        data[key] = frontMatter[key];
  return data;
}

/** The versions package texts name, by publication (a publication's text never changes). */
const packageVersions = new WeakMap<object, Map<string, string | null>>();

async function packageVersionOf(
  client: DocumentDesignReader,
  publicationId: string,
): Promise<string | null> {
  let versions = packageVersions.get(client);
  if (!versions) packageVersions.set(client, (versions = new Map()));
  const held = versions.get(publicationId);
  if (held !== undefined) return held;
  const read = await client.getPublicationSnapshot(publicationId);
  const { version } = manifestOf(read.snapshot.root.yaml);
  const found = typeof version === "string" ? version : null;
  versions.set(publicationId, found);
  return found;
}

/**
 * Every version of the theme package `documentId` as the resolver's entries (as the server's
 * `packageEntries`), `firstMajor` the major of its first release. A pin may name any of them.
 */
async function packageHistory(
  client: DocumentDesignReader,
  documentId: string,
  name: string,
): Promise<PackageRecord[]> {
  const publications = [];
  let cursor: string | undefined;
  do {
    const page = await client.listPublications(documentId, {
      limit: LIST_LIMIT,
      cursor,
    });
    publications.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  publications.sort((a, b) => a.number - b.number);
  const versions = await Promise.all(
    publications.map((one) => packageVersionOf(client, one.id)),
  );
  const first = versions.find((one) => one !== null && !one.includes("-"));
  const firstMajor = first ? Number(first.split(".")[0]) : null;
  return publications.flatMap((one, index) => {
    const version = versions[index];
    return version
      ? [
          {
            publicationId: one.id,
            createdAt: one.createdAt,
            name,
            version,
            firstMajor,
            members: one.members ?? [],
          },
        ]
      : [];
  });
}

/**
 * The package versions the design `link` names resolves among; none: it is in no package. A
 * following document with no approval record (`recorded` false), or one pinned to the current
 * version, needs only that one (the highest release, or no release yet). Its entry has no
 * `firstMajor`: that only holds content back by an approval record. A record (DG-326) needs
 * every version, so an older major can be chosen. A design its package no longer holds keeps
 * that package's older versions, as on the server.
 */
async function packageEntriesOf(
  client: DocumentDesignReader,
  section: DocumentDesignsSection,
  { name, pin, packagePin }: Link,
  recorded: boolean,
): Promise<PackageRecord[]> {
  const holds = (member: PackageReleaseMember) =>
    member.kind === DESIGN_KIND && member.name === name;
  const held = section.packages.find((one) => one.members.some(holds));
  const wanted =
    packagePin ?? (pin === null && !recorded ? held?.version : null);
  if (held && wanted === held.version) return [held];
  if (held) return packageHistory(client, held.documentId, held.name);
  const { current } = await section.designs();
  const left = current.find(({ manifest }) => manifest.design === name)?.read
    .publication.package;
  if (!left) return [];
  try {
    return await packageHistory(client, left.documentId, left.name);
  } catch (error) {
    // A package this person may not read is none to them.
    if (isManagedApiError(error) && [403, 404].includes(error.status))
      return [];
    throw error;
  }
}

/**
 * DG-326: the approval record `source` names (`approved` on its publication): null when there is
 * none, the document has no publication, or this person may not read it (the server then resolves
 * nothing from it for them either).
 */
async function approvalOf(
  client: DocumentDesignReader,
  source: ApprovalSource,
): Promise<PublicationApproved | null> {
  try {
    const read =
      "publicationId" in source
        ? await client.getPublicationSnapshot(source.publicationId)
        : await client.getPublishedDocument(source.documentId);
    return read.publication.approved ?? null;
  } catch (error) {
    if (isManagedApiError(error) && [403, 404].includes(error.status))
      return null;
    throw error;
  }
}

/** The records of `record` the design link named `name` takes (the server's `subjectApproved`). */
const resolverApproved = (
  record: PublicationApproved | null,
  name: string,
): ResolverApproved => ({
  design:
    record?.design && record.design.name === name
      ? record.design.version
      : null,
  package: record?.package ?? null,
});

async function readDocumentDesign(
  client: DocumentDesignReader,
  name: string,
  data: Record<string, unknown>,
  ownPin: string | null,
  sectionRead: Promise<DocumentDesignsSection | null>,
  source: ApprovalSource | null,
): Promise<PublishedDocumentDesign | null> {
  const section = await sectionRead;
  if (!section) return null;
  const link = contentLinks("document", data).design!;
  const approved = resolverApproved(
    source ? await approvalOf(client, source) : null,
    link.name,
  );
  const entries = await packageEntriesOf(
    client,
    section,
    link,
    approved.design !== null || approved.package !== null,
  );
  const step = selectPackageVersion(
    createDesignIndex({ packages: entries }),
    link,
    approved,
  );
  if (!step)
    return loadPublishedDocumentDesign(client, name, ownPin, approved.design);
  // A pinned package version that does not exist: no published version, as an unknown
  // `design-version:`, never the latest.
  if ("missing" in step || !step.member) return null;
  const read = await client.getPublicationSnapshot(step.member.publicationId);
  const chosen = candidateOf(read.publication, read.snapshot.root.yaml);
  if (!chosen || chosen.manifest.design !== name) return null;
  return {
    ...publishedDesign(name, chosen),
    through: {
      publicationId: step.publicationId,
      data,
      entries,
      design: chosen,
      approved,
      themePublicationId:
        step.members.find((member) => member.kind === "theme")?.publicationId ??
        null,
    },
  };
}

const keptForDocuments: typeof kept = new WeakMap();

/**
 * The published document design `name` as a document with `frontMatter` draws it: through the
 * design's theme package when it is in one, else `loadPublishedDocumentDesign` with the
 * document's `design-version:`. DG-326: with `source`, as the approval record it names holds
 * the document (`ApprovalSource`). Null and rejections as there; kept as there, per pin and
 * source.
 */
export function loadDocumentDesign(
  client: DocumentDesignReader,
  name: string,
  frontMatter: Record<string, unknown> | null,
  source: ApprovalSource | null = null,
): Promise<PublishedDocumentDesign | null> {
  const data = documentData(name, frontMatter);
  const own = contentLinks("document", frontMatter).design;
  const ownPin = own?.name === name ? own.pin : null;
  const key = [
    name,
    data["design-version"],
    data["package-version"],
    ownPin,
    source && "publicationId" in source ? `p:${source.publicationId}` : null,
    source && "documentId" in source ? `d:${source.documentId}` : null,
  ]
    .map((part) => String(part ?? ""))
    .join("\u0000");
  return keep(client, keptForDocuments, key, (section) =>
    readDocumentDesign(client, name, data, ownPin, section, source),
  );
}

/**
 * The effective theme of a published document design: a packaged one's is resolved as the
 * document (`resolveTheme`), so the theme its package version froze applies; any other's as
 * before (`loadDocumentTheme`). The other published themes are read only when the chain needs
 * them: the design names no theme, pins a version of its own, or its theme extends another.
 */
export async function loadDesignTheme(
  client: ThemeLogoReader,
  design: Pick<PublishedDocumentDesign, "manifest" | "through">,
): Promise<EffectiveTheme | null> {
  const { through } = design;
  if (!through) return loadDocumentTheme(client, design.manifest);
  const frozen: DesignRecord[] = [];
  if (through.themePublicationId) {
    const read = await client.getPublicationSnapshot(
      through.themePublicationId,
    );
    frozen.push({
      publicationId: read.publication.id,
      createdAt: read.publication.createdAt,
      manifest: manifestOf(read.snapshot.root.yaml),
    });
  }
  const resolve = (themes: DesignRecord[], defaultTheme: string | null) =>
    resolveTheme(
      { kind: "document", data: through.data, approved: through.approved },
      createDesignIndex({
        themes,
        documentDesigns: [through.design],
        packages: through.entries,
      }),
      { defaultTheme },
    );
  if (contentLinks(DESIGN_KIND, design.manifest).theme) {
    const alone = resolve(frozen, null);
    if (!alone.problems.length) return alone.effective;
  }
  const published = await readThemes(client, design.manifest);
  if (!published) return null;
  return resolve(
    [
      ...published.records,
      ...frozen.filter(
        (one) =>
          !published.records.some(
            (held) => held.publicationId === one.publicationId,
          ),
      ),
    ],
    published.defaultTheme,
  ).effective;
}

// ── DG-328 G: the cover logo ─────────────────────────────────────────────────

/** A logo role a zone may name (schema/document-design.v1.json `$defs/zone` `content.logo`). */
export type LogoRole = "primary" | "inverse";

/** What a document design says of its cover logo, read from its manifest alone. */
export interface CoverLogoSetting {
  /** The role the cover's logo zone shows (`primary` without a logo zone). */
  role: LogoRole;
  /** Where the logo zone places it; null keeps the family's own place. */
  rect: ZoneRect | null;
  /** The design's own logo (`overrides.logos.<role>`, an artwork slug); null: the theme's. */
  override: string | null;
}

/** No design, or a design that says nothing: the theme's logo (none read: the lockup), in place. */
export const DEFAULT_COVER_LOGO: DocumentCoverMark = Object.freeze({
  art: null,
  rect: null,
});
export type { DocumentCoverMark, ZoneRect };

const slugOf = (value: unknown): string | null =>
  typeof value === "string" && SLUG.test(value) ? value : null;

/**
 * A zone `rect` with four finite shares and no negative size; null otherwise. Its size is kept
 * as stored (the schema allows a `zone-length` above 1, and 0): the centre is `x + w/2`,
 * `y + h/2` of the stored rect, as an art zone's (`zonePlacement`) and the editor's
 * (`rectPlacement`), and the drawn width is clamped where it is painted (`coverLogoMarker`).
 */
function zoneRect(value: unknown): ZoneRect | null {
  const rect = record(value);
  const [x, y, w, h] = [rect.x, rect.y, rect.w, rect.h].map(share);
  if (x === undefined || y === undefined || w === undefined || h === undefined)
    return null;
  if (w < 0 || h < 0) return null;
  return { x, y, w, h };
}

/**
 * The cover logo setting of a document design manifest: the first cover zone showing a logo
 * names its role and, with a `rect`, its place; `overrides.logos.<role>` is the design's own
 * logo artwork.
 */
export function coverLogoSetting(manifest: unknown): CoverLogoSetting {
  const data = record(manifest);
  const zone = Object.values(record(data.zones))
    .map(record)
    .find(
      (one) =>
        one.on === "cover" &&
        (record(one.content).logo === "primary" ||
          record(one.content).logo === "inverse"),
    );
  const role: LogoRole =
    zone && record(zone.content).logo === "inverse" ? "inverse" : "primary";
  return {
    role,
    rect: zone ? zoneRect(zone.rect) : null,
    override: slugOf(record(record(data.overrides).logos)[role]),
  };
}

/**
 * The cover logo of `setting`, first match: the design's own logo, the theme's logo of that role
 * (`themeLogos`, the effective theme's `logos`), else null, the base lockup.
 */
export function coverLogoOf(
  setting: CoverLogoSetting,
  themeLogos: Readonly<Record<string, string | null>> | null,
): DocumentCoverMark {
  return {
    art: coverLogoArt(setting.override, themeLogos?.[setting.role]),
    rect: setting.rect,
    ...(setting.role === "inverse" ? { inverse: true as const } : {}),
  };
}

/** The publication reads the theme logo uses (no draft read among them). */
export type ThemeLogoReader = DocumentDesignReader;

/** The Design area's Themes section (`design-source.ts` `SECTION_SLOTS`). */
const THEMES_SLOT = "design-themes";

/**
 * The published themes a design `manifest` may resolve to: every current one, and all versions
 * of the theme whose older version it pins. Null when the Design area is not opened yet.
 */
async function readThemes(
  client: ThemeLogoReader,
  manifest: Record<string, unknown>,
): Promise<{ records: DesignRecord[]; defaultTheme: string | null } | null> {
  let area: Awaited<ReturnType<ThemeLogoReader["getDesignArea"]>>["value"];
  try {
    area = (await client.getDesignArea({ limit: LIST_LIMIT })).value;
  } catch (error) {
    if (isManagedApiError(error) && error.status === 404) return null;
    throw error;
  }
  const folder = area.children.items.find((item) => item.slot === THEMES_SLOT);
  const records: DesignRecord[] = [];
  let defaultTheme: string | null = null;
  if (folder) {
    const listed = await client.listLibrary({
      folderId: folder.id,
      limit: LIST_LIMIT,
    });
    const current = await Promise.all(
      listed.items
        .filter((item) => item.kind === "theme")
        .map((item) => client.getPublishedDocument(item.id)),
    );
    for (const read of current) {
      const theme = manifestOf(read.snapshot.root.yaml);
      records.push({
        publicationId: read.publication.id,
        createdAt: read.publication.createdAt,
        manifest: theme,
      });
      if (
        read.document.id === area.defaults?.theme &&
        typeof theme.theme === "string"
      )
        defaultTheme = theme.theme;
    }
    // A pinned `theme-version` that is not a theme's current version: that theme's publications.
    const pin = manifest["theme-version"];
    const named = typeof manifest.theme === "string" ? manifest.theme : null;
    if (
      named !== null &&
      (typeof pin === "string" || typeof pin === "number") &&
      !records.some(
        (one) =>
          one.manifest.theme === named && one.manifest.version === String(pin),
      )
    ) {
      const holders = current.filter(
        (read) => manifestOf(read.snapshot.root.yaml).theme === named,
      );
      const lists = await Promise.all(
        holders.map((read) =>
          client.listPublications(read.document.id, { limit: LIST_LIMIT }),
        ),
      );
      const snapshots = await Promise.all(
        lists
          .flatMap((page) => page.items)
          .filter(
            (one) => !records.some((held) => held.publicationId === one.id),
          )
          .map((one) => client.getPublicationSnapshot(one.id)),
      );
      for (const read of snapshots)
        records.push({
          publicationId: read.publication.id,
          createdAt: read.publication.createdAt,
          manifest: manifestOf(read.snapshot.root.yaml),
        });
    }
  }
  return { records, defaultTheme };
}

/**
 * The effective theme a document design `manifest` takes among the published themes. DG-324:
 * `kind` `diagram` resolves a standalone diagram's or illustration's own `theme:` by the same
 * shared resolver (`loadDiagramTheme`).
 */
export async function loadDocumentTheme(
  client: ThemeLogoReader,
  manifest: Record<string, unknown>,
  kind: "document-design" | "diagram" = "document-design",
): Promise<EffectiveTheme | null> {
  const published = await readThemes(client, manifest);
  if (!published) return null;
  return resolveTheme(
    { kind, data: manifest },
    createDesignIndex({ themes: published.records }),
    { defaultTheme: published.defaultTheme },
  ).effective;
}

/**
 * DG-324: the effective theme of a standalone diagram or illustration, whose `manifest` is
 * `{ theme }` (its own `theme:`) or `{}` (the tenant default). A diagram carries no design or
 * package pin, so it has its own reader beside the document ones the pin scan names.
 */
export function loadDiagramTheme(
  client: ThemeLogoReader,
  manifest: Record<string, unknown>,
): Promise<EffectiveTheme | null> {
  return loadDocumentTheme(client, manifest, "diagram");
}

/**
 * DG-608 (reviewer N5): the published theme `name` exactly at `version`, a publication older than
 * its current one included, resolved like a design pinning `theme-version: <version>`.
 */
export function loadThemeVersion(
  client: ThemeLogoReader,
  name: string,
  version: string,
): Promise<EffectiveTheme | null> {
  return loadDocumentTheme(client, { theme: name, "theme-version": version });
}

const keptLogos = new WeakMap<
  object,
  Map<
    string,
    { at: number; read: Promise<Record<string, string | null> | null> }
  >
>();

/**
 * The effective `logos` of the theme a published document design takes (its `theme:`, pinned by
 * `theme-version:`, else the tenant's default theme, else base), resolved by the shared resolver
 * (src/spec/theme-resolution.mjs `resolveTheme`) over the published themes only: a theme draft's
 * logo reaches no document until it is approved. Null when the Design area is not opened yet; a
 * read that fails rejects and is not kept. Kept for a minute per client, design publication and
 * theme package version: two package versions may hold one design publication and two themes.
 */
export function loadThemeLogos(
  client: ThemeLogoReader,
  design: Pick<
    PublishedDocumentDesign,
    "publicationId" | "manifest" | "through"
  >,
): Promise<Record<string, string | null> | null> {
  let reads = keptLogos.get(client);
  if (!reads) {
    reads = new Map();
    keptLogos.set(client, reads);
  }
  const key = `${design.publicationId}\u0000${design.through?.publicationId ?? ""}`;
  const held = reads.get(key);
  if (held && Date.now() - held.at < KEPT_FOR_MS) return held.read;
  const read = loadDesignTheme(client, design).then(
    (theme) => theme?.logos ?? null,
  );
  const entry = { at: Date.now(), read };
  reads.set(key, entry);
  read.catch(() => {
    if (reads.get(key) === entry) reads.delete(key);
  });
  return read;
}

/**
 * The cover logo a document of the published document design `design` draws (`coverLogoOf`):
 * the design's own logo without a theme read; else its theme's, the lockup when the theme has
 * none or cannot be read. Null `design` (no published design): `DEFAULT_COVER_LOGO`.
 */
export async function loadDocumentCoverMark(
  client: ThemeLogoReader,
  design: PublishedDocumentDesign | null,
): Promise<DocumentCoverMark> {
  if (!design) return DEFAULT_COVER_LOGO;
  if (design.logo.override !== null) return coverLogoOf(design.logo, null);
  const logos = await loadThemeLogos(client, design).catch(() => null);
  return coverLogoOf(design.logo, logos);
}
