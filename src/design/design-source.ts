/**
 * DG-325: hosted Atlas's source of the Design read screens. One read of the Design area
 * (`GET /api/v1/design-area`: its sections, the caller's viewer hint and the tenant defaults),
 * then each section's published designs (`GET /api/v1/library?folderId`, the listing a reader
 * may read too; the authors' `shared-drafts` listing is empty for a reader) and their published
 * text (`GET /documents/{id}/published`), mapped onto the DG-322 screens' shapes
 * (`design-data.tsx`). Artwork is the catalog's Design pieces, the default theme's artwork until
 * themes carry their own (DG-323). DG-625: the area read asks for its sections' designs too
 * (`include=designs`), so a server that answers them spares the lists and the per-design reads.
 *
 * A stored theme (schema/theme.v1.json) writes its colours per group (`brand.accent`, `slide.ink`,
 * …) as one colour or a light and a dark one; those are the role ids the screens resolve, layered
 * over the shipped base the prototype draws (`THEMES[0]`).
 *
 * The read returns no usage counts, so the summaries carry none: the screens leave them out.
 */
import { parse } from "yaml";
import { storyStage } from "../spec/story-stage.mjs";
import type { ManagedClient } from "../managed/client";
import { isManagedApiError } from "../managed/client";
import { managedClient } from "../managed/store";
import type {
  DesignAreaBody,
  DocumentKind,
  ManagedFolder,
  PublishedDocumentItem,
  SubjectDisplay,
} from "../managed/guards";
import type { DesignPiece } from "../catalog/design-catalog";
import {
  THEMES,
  type ArtworkPiece,
  type DocumentDesignSummary,
  type DocumentLook,
  type DocumentZoneLook,
  type Person,
  type StoryDesignSummary,
  type ThemeSummary,
  type DesignProposal,
} from "./design-fixtures";
import {
  artworkShape,
  footerCover,
  fixedFor,
  fixedLook,
  logoFor,
  regionLook,
  surfaceRoles,
} from "../../server/managed/story-look.mjs";
import { versionWhen } from "./design-model";
import { storedRole } from "./theme-edit.mjs";
import { documentOverridesOf } from "./document-design-text.mjs";
import type {
  ArtworkAnchor,
  PlacedArtwork,
  ZoneChange,
  Rect,
  RoleValue,
  StoryDesignModel,
  ThemeLayer,
  Zone,
  ZoneKind,
} from "./design-model";
import type { DesignData, DesignSectionKey } from "./design-data";

/** The Design section of each slot. */
export const SECTION_SLOTS: Readonly<Record<DesignSectionKey, string>> = {
  themes: "design-themes",
  stories: "design-stories",
  documents: "design-documents",
};
const SECTION_LABELS: Readonly<Record<DesignSectionKey, string>> = {
  themes: "Themes",
  stories: "Story designs",
  documents: "Document designs",
};
/** The front-matter key that names each kind (`theme:`, `template:`, `design:`). */
const NAME_KEYS: Readonly<Record<DesignSectionKey, string>> = {
  themes: "theme",
  stories: "template",
  documents: "design",
};
export const SECTION_KINDS: Readonly<Record<DesignSectionKey, string>> = {
  themes: "theme",
  stories: "story-template",
  documents: "document-design",
};
const COLOUR_GROUPS = [
  "brand",
  "slide",
  "document",
  "diagram",
  "illustration",
] as const;
const DOCUMENT_LIMIT = 100;
const VERSION_LIMIT = 20;
const PROPOSAL_LIMIT = 50;

/** An entry of a section: its published document, and the name content refers to it by. */
export interface DesignEntry {
  section: DesignSectionKey;
  name: string;
  document: PublishedDocumentItem;
}

export interface HostedDesign {
  data: DesignData;
  /** Every entry by `section:name`, for the address of each card. */
  entries: ReadonlyMap<string, DesignEntry>;
  /** No administrator has opened the Design area yet (the server answers 404). */
  absent: boolean;
}

const person = (subject: SubjectDisplay): Person => ({
  id: subject.id,
  name: subject.displayName,
});

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? value : fallback;

/** One stored colour (`#hex` or `{ light, dark }`) as the screens' role value. */
function roleValue(value: unknown): RoleValue | null {
  if (typeof value === "string") return { light: value, dark: value };
  const v = record(value);
  const light = typeof v.light === "string" ? v.light : undefined;
  const dark = typeof v.dark === "string" ? v.dark : undefined;
  return light || dark ? { light, dark } : null;
}

/** A stored theme's text as a layer over the shipped base; null when it is no theme. */
export function themeLayerOf(
  source: string,
  fallbackLabel: string,
): ThemeLayer | null {
  let manifest: Record<string, unknown>;
  try {
    manifest = record(parse(source));
  } catch {
    return null;
  }
  const name = manifest.theme;
  if (typeof name !== "string" || !name) return null;
  const values: Record<string, RoleValue> = {};
  for (const group of COLOUR_GROUPS)
    for (const [key, value] of Object.entries(record(manifest[group]))) {
      const role = roleValue(value);
      // DG-327: a stored key draws the editor's role (`slide.surface` is the slide background).
      if (role) values[storedRole(group, key)] = role;
    }
  const fonts = strings(manifest.fonts, ["display", "body"]);
  const logos = strings(manifest.logos, ["primary", "inverse"]);
  return {
    name,
    label: text(manifest.label, fallbackLabel),
    version: text(manifest.version, "1.0.0"),
    extends: text(manifest.extends, "base"),
    values,
    ...(fonts ? { fonts } : {}),
    ...(logos ? { logos } : {}),
    ...(manifest.artwork && typeof manifest.artwork === "object"
      ? { artwork: record(manifest.artwork) as ThemeLayer["artwork"] }
      : {}),
  };
}

/** A stored group's named strings (`fonts`, `logos`); null when it writes none. */
function strings<K extends string>(
  value: unknown,
  keys: readonly K[],
): Partial<Record<K, string>> | null {
  const v = record(value);
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) if (typeof v[key] === "string") out[key] = v[key];
  return Object.keys(out).length ? out : null;
}

/** `cover-logo` → "Cover logo". */
export const humanize = (key: string): string => {
  const words = key.replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
};

/** A stored zone's `{ x, y, w, h }` (canvas px); null when it has none. */
function rectOf(value: unknown): Rect | null {
  const v = record(value);
  const [x, y, w, h] = [v.x, v.y, v.w, v.h];
  return [x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))
    ? { x: x as number, y: y as number, w: w as number, h: h as number }
    : null;
}

/** The master's fixed zones by their role in the template (story-template.v1 `fixed`). */
function masterKind(id: string, zone: Record<string, unknown>): ZoneKind {
  if (id === "logo" || zone.logo !== undefined) return "logo";
  if (id === "page-number" || zone.text === "page-number") return "page-number";
  if (id === "confidentiality" || zone.text === "confidentiality")
    return "confidentiality";
  if (zone.artwork !== undefined) return "art";
  return "footer";
}

/**
 * A layout region's kind from its id and slot type (story-template.v1 `regions`): a short text
 * slot (`inline`, `lines`: the cover's presenter and date) is one line of text, never bullets.
 */
function regionKind(id: string, region: Record<string, unknown>): ZoneKind {
  if (id === "title") return "title";
  if (id === "subtitle" || id === "kicker") return "subtitle";
  if (region.type === "image" || /logo|image|media|picture/.test(id))
    return "media";
  if (region.type === "inline" || region.type === "lines") return "text";
  return "body";
}

const ANCHORS: readonly string[] = ["left", "right", "full"];

/**
 * An artwork piece the template names, as a slide draws it: `artwork: contrail-top` is the
 * template's `artwork.contrail-top`, whose `ref` is `design/slide-contrail-top`, with its stored
 * `anchor` and `flip`.
 */
function placedArtwork(
  manifest: Record<string, unknown>,
  key: unknown,
): PlacedArtwork | undefined {
  if (typeof key !== "string" || !key) return undefined;
  const piece = record(record(manifest.artwork)[key]);
  const ref = piece.ref;
  // Only a `design/` picture has a file this screen can load: an `asset:` reference would draw a
  // broken image, so the piece is left out.
  if (typeof ref === "string" && !ref.startsWith("design/")) return undefined;
  return {
    slug:
      typeof ref === "string" && ref.startsWith("design/")
        ? ref.slice("design/".length)
        : key,
    ...(typeof piece.anchor === "string" && ANCHORS.includes(piece.anchor)
      ? { anchor: piece.anchor as ArtworkAnchor }
      : {}),
    flip: piece.flip === true,
    ...(artworkShape(piece) ? { shape: artworkShape(piece) } : {}),
    ...(footerCover(manifest, piece)
      ? { cover: footerCover(manifest, piece) }
      : {}),
  };
}

/**
 * A stored story design's master zones and layouts (story-template.v1: `fixed`, and each
 * layout's `regions.<id>.at`, `surface` and first artwork variant) as the story design editor's
 * model, with the type and placement the slide engine gives them (`story-look.mjs`, the rules
 * the engine reads too). Zones without a position are left out: the editor draws only what has
 * a place on the canvas.
 */
export function storyModelOf(
  manifest: Record<string, unknown>,
): StoryDesignModel {
  const defaultSurface = text(manifest.defaultSurface, "light");
  const master: Zone[] = [];
  for (const [id, value] of Object.entries(record(manifest.fixed))) {
    const zone = record(value);
    const rect = rectOf(zone);
    if (!rect) continue;
    const kind = masterKind(id, zone);
    const piece =
      kind === "art"
        ? placedArtwork(manifest, zone.artwork)
        : kind === "logo"
          ? placedArtwork(
              manifest,
              logoFor(
                zone as { logo?: Record<string, string> },
                manifest,
                defaultSurface,
              ),
            )
          : undefined;
    // A zone naming a piece this screen cannot draw is left out, never a broken image. An empty
    // `artwork` value, which the schema refuses but an unchecked text can hold, keeps its sample
    // wash (`ArtZone`). A zone with no `artwork` key is no art zone at all (`masterKind`).
    if (kind === "art" && zone.artwork && !piece) continue;
    master.push({
      id,
      kind,
      label: humanize(id),
      rect,
      ...(piece && kind === "art" ? { artwork: piece.slug } : {}),
      ...(piece?.anchor ? { anchor: piece.anchor } : {}),
      ...(piece?.flip ? { flip: true } : {}),
      ...(kind === "art" || kind === "logo"
        ? {}
        : { look: fixedLook(manifest, zone, defaultSurface) }),
    });
  }
  const layouts = Object.entries(record(manifest.layouts)).map(
    ([name, value]) => {
      const layout = record(value);
      const surface = text(layout.surface, defaultSurface);
      const regions: Zone[] = [];
      for (const [id, entry] of Object.entries(record(layout.regions))) {
        const region = record(entry);
        const rect = rectOf(region.at);
        if (rect)
          regions.push({
            id,
            kind: regionKind(id, region),
            label: humanize(id),
            rect,
            look: {
              ...regionLook(manifest, name, id, { ...region, at: rect }),
              // DG-619: a region set to the bottom or middle of its box sits there on the
              // canvas, as the slide engine places it (`regionTypeCss`).
              ...(region.valign === "bottom"
                ? { valign: "bottom" as const }
                : region.valign === "middle"
                  ? { valign: "middle" as const }
                  : {}),
            },
          });
      }
      const background = surfaceRoles(manifest, surface).background;
      const artwork = placedArtwork(
        manifest,
        Array.isArray(layout.artwork) ? layout.artwork[0] : undefined,
      );
      // The zones as this layout draws them, on this layout's surface.
      const zones = fixedFor(manifest, name);
      const logoZone = Object.values(zones).find(
        (zone) => zone.logo !== undefined,
      );
      const fixed: Record<string, ZoneChange> = {};
      for (const { id } of master)
        if (!Object.hasOwn(zones, id)) fixed[id] = { hidden: true };
      for (const [id, entry] of Object.entries(zones)) {
        const rect = rectOf(entry);
        const stored = master.find((zone) => zone.id === id);
        if (!rect || !stored) continue;
        const look = stored.look
          ? fixedLook(manifest, entry, surface)
          : undefined;
        const moved = entry !== record(manifest.fixed)[id];
        const recoloured = look && look.colour !== stored.look?.colour;
        if (moved || recoloured)
          fixed[id] = {
            ...(moved ? { rect } : {}),
            ...(recoloured ? { look } : {}),
          };
      }
      const logo = logoZone
        ? placedArtwork(
            manifest,
            logoFor(
              logoZone as { logo?: Record<string, string> },
              manifest,
              surface,
            ),
          )
        : undefined;
      return {
        name,
        title: text(layout.label, humanize(name)),
        ...(surface === "dark" ? { dark: true } : {}),
        regions,
        ...(background ? { background } : {}),
        ...(artwork ? { artwork } : {}),
        ...(logo ? { logo } : {}),
        ...(Object.keys(fixed).length ? { fixed } : {}),
      };
    },
  );
  const fontFamily = record(manifest.fonts).family;
  // DG-327: the design's own colours, drawn over the theme's roles of the same name.
  const tokens: Record<string, string> = {};
  for (const [role, value] of Object.entries(record(manifest.tokens)))
    if (typeof value === "string" && value.trim()) tokens[role] = value;
  const artwork: NonNullable<StoryDesignModel["artwork"]> = {};
  for (const [key, value] of Object.entries(record(manifest.artwork))) {
    const ref = record(value).ref;
    if (typeof ref === "string") artwork[key] = { ref };
  }
  return {
    master,
    layouts,
    ...(manifest.stage ? { stage: storyStage(manifest) } : {}),
    ...(Object.keys(artwork).length ? { artwork } : {}),
    ...(typeof fontFamily === "string" && fontFamily ? { fontFamily } : {}),
    ...(Object.keys(tokens).length ? { tokens } : {}),
  };
}

/** What a document design zone places, in words (`{ logo: primary }` → "Primary logo"). */
function zoneContent(value: unknown): string {
  const content = record(value);
  const [kind, piece] = Object.entries(content)[0] ?? [];
  if (!kind) return "Nothing";
  const what = kind === "art" ? "artwork" : kind;
  return typeof piece === "string" && piece
    ? `${humanize(piece)} ${what}`
    : humanize(what);
}

/**
 * A stored document design's settings as the read screen's label and value pairs: its layout
 * family, the contents page, then each zone (what it places, on which page, where).
 */
export function documentSettingsOf(
  manifest: Record<string, unknown>,
): { label: string; value: string }[] {
  const settings = [
    { label: "Layout", value: humanize(text(manifest.family, "plain")) },
    {
      label: "Contents page",
      value: manifest.contents === false ? "Off" : "On",
    },
  ];
  for (const [id, value] of Object.entries(record(manifest.zones))) {
    const zone = record(value);
    const where = [
      typeof zone.on === "string" ? `on the ${zone.on}` : "",
      typeof zone.anchor === "string" ? zone.anchor.replace(/-/g, " ") : "",
    ]
      .filter(Boolean)
      .join(", ");
    settings.push({
      label: humanize(id),
      value: where
        ? `${zoneContent(zone.content)}, ${where}`
        : zoneContent(zone.content),
    });
  }
  return settings;
}

const FRACTION = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/**
 * A stored document design's pages as `document-look.tsx` draws them: its family, the contents
 * page, and each zone's content, pages, anchor, size, bleed or explicit rect (shares).
 */
export function documentLookOf(
  manifest: Record<string, unknown>,
): DocumentLook {
  const zones: DocumentZoneLook[] = [];
  for (const [id, value] of Object.entries(record(manifest.zones))) {
    const zone = record(value);
    const [kind, piece] = Object.entries(record(zone.content))[0] ?? [];
    const content =
      kind === "logo"
        ? "logo"
        : kind === "art"
          ? "art"
          : kind === "text"
            ? "text"
            : null;
    if (!content) continue;
    const rect = record(zone.rect);
    const [x, y, w, h] = [rect.x, rect.y, rect.w, rect.h].map(FRACTION);
    zones.push({
      id,
      content,
      ...(typeof piece === "string" && piece ? { piece } : {}),
      on: text(zone.on, "cover"),
      ...(typeof zone.anchor === "string" ? { anchor: zone.anchor } : {}),
      ...(FRACTION(zone.size) !== undefined
        ? { size: FRACTION(zone.size) }
        : {}),
      ...(zone.bleed === true ? { bleed: true } : {}),
      ...(x !== undefined &&
      y !== undefined &&
      w !== undefined &&
      h !== undefined
        ? { rect: { x, y, w, h } }
        : {}),
    });
  }
  return {
    family: text(manifest.family, "plain"),
    contents: manifest.contents !== false,
    zones,
  };
}

/** The Artwork screen's order: what readers look for first (covers, logos), then the rest. */
const KIND_ORDER: readonly ArtworkPiece["kind"][] = [
  "Cover",
  "Divider",
  "Logo",
  "Line art",
  "Band",
  "Wash",
];

/**
 * A catalog piece's kind on the Artwork screen: its family (`catalog/design.yaml`), and for a
 * background its use (`cover`, `divider`, `appendix` and `agenda` tags); the streaks, data lines
 * and swooshes are line art.
 */
function artworkKind(piece: DesignPiece): ArtworkPiece["kind"] {
  if (piece.family === "logo") return "Logo";
  if (piece.family !== "background") return "Line art";
  if (piece.tags.includes("cover")) return "Cover";
  if (piece.tags.includes("divider") || piece.tags.includes("appendix"))
    return "Divider";
  if (piece.tags.includes("agenda")) return "Band";
  return "Wash";
}

/**
 * The catalog's Design pieces as the Artwork screen's cards, by kind (covers, dividers, logos,
 * line art, washes), then by name. No use count: nothing the page reads counts the layouts that
 * place a piece, and a made-up zero would read as a fact.
 */
export function artworkOf(pieces: readonly DesignPiece[]): ArtworkPiece[] {
  return pieces
    .map((piece) => {
      // A contrail is a streak by family, but a slide draws it as a panel: at its share of the
      // width, along the top, and mirrored (the template's `flip`), so its dense end is flush right.
      const contrail = piece.tags.includes("contrail");
      return {
        id: piece.slug,
        label: piece.label,
        src: piece.src,
        kind: artworkKind(piece),
        ...(piece.tone === "dark" ? { ground: "dark" as const } : {}),
        anchor: piece.anchor,
        ...((piece.family === "background" && piece.size < 1) || contrail
          ? { panelShare: piece.size }
          : {}),
        ...(contrail ? { mirrored: true } : {}),
      };
    })
    .sort(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        a.label.localeCompare(b.label),
    );
}

/** A stored text's top-level mapping; empty when it does not parse. */
function manifestOf(source: string): Record<string, unknown> {
  try {
    return record(parse(source));
  } catch {
    return {};
  }
}

function sectionOf(
  body: DesignAreaBody,
  section: DesignSectionKey,
): ManagedFolder | null {
  return (
    body.children.items.find(
      (folder) => folder.slot === SECTION_SLOTS[section],
    ) ?? null
  );
}

/**
 * A section's designs with their published text. DG-625: from the area read's own `designs`
 * when it answered this section in full; otherwise (an older server, or a section its budget
 * stopped) the section's library list and one published read per design, as before.
 */
async function sectionDocuments(
  client: ManagedClient,
  body: DesignAreaBody,
  folder: ManagedFolder | null,
  section: DesignSectionKey,
  signal?: AbortSignal,
): Promise<{ document: PublishedDocumentItem; source: string }[]> {
  if (!folder) return [];
  const answered = body.designs?.find((entry) => entry.folderId === folder.id);
  if (answered?.complete)
    return answered.items.filter(
      ({ document }) => document.kind === SECTION_KINDS[section],
    );
  const page = await client.listLibrary({
    folderId: folder.id,
    limit: DOCUMENT_LIMIT,
    signal,
  });
  const ofKind = page.items.filter(
    (document) => document.kind === SECTION_KINDS[section],
  );
  return Promise.all(
    ofKind.map(async (document) => ({
      document,
      source: (await client.getPublishedDocument(document.id, signal)).snapshot
        .root.yaml,
    })),
  );
}

/** One published version of a design, to start a draft from. */
export interface DesignVersionChoice {
  publicationId: string;
  version: string;
  publishedAt: string;
  latest: boolean;
}

/**
 * DG-326: the versions a draft can start from, newest first. A version is what the design's own
 * text says, else its publication number; a version whose text cannot be read still reads as a
 * number rather than failing the list.
 */
export async function loadDesignVersions(
  client: Pick<ManagedClient, "listPublications" | "getPublicationSnapshot">,
  documentId: string,
  signal?: AbortSignal,
): Promise<DesignVersionChoice[]> {
  const page = await client.listPublications(documentId, {
    limit: VERSION_LIMIT,
    signal,
  });
  const newest = [...page.items].sort((a, b) => b.number - a.number);
  const sources = await Promise.allSettled(
    newest.map((publication) =>
      client.getPublicationSnapshot(publication.id, signal),
    ),
  );
  return newest.map((publication, index) => {
    const source = sources[index];
    return {
      publicationId: publication.id,
      version: text(
        source?.status === "fulfilled"
          ? manifestOf(source.value.snapshot.root.yaml).version
          : undefined,
        `${publication.number}.0.0`,
      ),
      publishedAt: publication.createdAt,
      latest: index === 0,
    };
  });
}

const DESIGN_PROPOSAL_NOUN: Partial<
  Record<DocumentKind, DesignProposal["kind"]>
> = {
  theme: "theme",
  "story-template": "story-design",
  "document-design": "document-design",
  "design-package": "theme-package",
};

/**
 * DG-326: the waiting list on the overview: the design proposals this person may review. Other
 * proposals in the same list stay in Reviews. Its version is known only once the report is read,
 * so the list names the design and not a number it would have to guess.
 */
export async function loadWaitingDesignProposals(
  client: Pick<ManagedClient, "listProposals">,
  signal?: AbortSignal,
): Promise<DesignProposal[]> {
  const page = await client.listProposals({
    view: "reviewable",
    status: "submitted",
    limit: PROPOSAL_LIMIT,
    signal,
  });
  return page.items.flatMap((proposal) => {
    const kind = DESIGN_PROPOSAL_NOUN[proposal.kind];
    return kind
      ? [
          {
            id: proposal.id,
            kind,
            subject: proposal.submittedTitle,
            version: "",
            by: person(proposal.author),
            when: versionWhen(proposal.createdAt),
            summary: proposal.summary ?? "",
            changes: 0,
          },
        ]
      : [];
  });
}

/** DG-625: one function for every read of the area, so reading it again starts no system anew. */
const loadSystemWithoutUsage: DesignData["loadSystemWithoutUsage"] = (
  id,
  signal,
) => managedClient().getDesignSystemWithoutUsage(id, signal);

/** Nothing to show yet (loading, or the area not opened): the shipped base and the artwork. */
export function emptyHostedDesign(
  artwork: readonly DesignPiece[],
): HostedDesign {
  return {
    absent: true,
    entries: new Map(),
    data: {
      themes: [THEMES[0]!],
      themeSummaries: [],
      artwork: artworkOf(artwork),
      storyDesigns: [],
      documentDesigns: [],
      owners: [],
      proposals: [],
      changes: { themes: false, stories: false, documents: false },
      administrator: false,
      loadSystemWithoutUsage,
    },
  };
}

/** The Design read screens' data for the signed-in person. */
export async function loadHostedDesign(
  client: ManagedClient,
  artwork: readonly DesignPiece[],
  signal?: AbortSignal,
): Promise<HostedDesign> {
  let body: DesignAreaBody;
  try {
    body = (
      await client.getDesignArea({ limit: 100, include: "designs", signal })
    ).value;
  } catch (error) {
    if (isManagedApiError(error) && error.status === 404)
      return emptyHostedDesign(artwork);
    throw error;
  }
  const sections = {
    themes: sectionOf(body, "themes"),
    stories: sectionOf(body, "stories"),
    documents: sectionOf(body, "documents"),
  };
  const [themeDocs, storyDocs, documentDocs] = await Promise.all([
    sectionDocuments(client, body, sections.themes, "themes", signal),
    sectionDocuments(client, body, sections.stories, "stories", signal),
    sectionDocuments(client, body, sections.documents, "documents", signal),
  ]);
  const defaults = body.defaults;
  const entries = new Map<string, DesignEntry>();
  const nameOf = (
    section: DesignSectionKey,
    document: PublishedDocumentItem,
    source: string,
  ) => {
    let name = document.id;
    try {
      const value = record(parse(source))[NAME_KEYS[section]];
      if (typeof value === "string" && value) name = value;
    } catch {
      // An unreadable text keeps its document ID as its name.
    }
    entries.set(`${section}:${name}`, { section, name, document });
    return name;
  };
  /** The design's own `version:`, else its publication number. */
  const versionOf = (document: PublishedDocumentItem, source: string) =>
    text(manifestOf(source).version, `${document.publicationNumber}.0.0`);
  const versionEntry = (document: PublishedDocumentItem, source: string) => ({
    version: versionOf(document, source),
    status: "published" as const,
    by: person(document.owner),
    when: versionWhen(document.publishedAt),
    // A publication carries no note of its own; the Versions tab shows no empty line.
    note: "",
  });

  const layers: ThemeLayer[] = [THEMES[0]!];
  const themeSummaries: ThemeSummary[] = [];
  for (const { document, source } of themeDocs) {
    const layer = themeLayerOf(source, document.title);
    if (!layer) continue;
    layers.push(layer);
    nameOf("themes", document, source);
    themeSummaries.push({
      name: layer.name,
      isDefault: defaults?.theme === document.id,
      versions: [versionEntry(document, source)],
    });
  }
  const themeLink = (source: string) => {
    try {
      return text(record(parse(source)).theme, "base");
    } catch {
      return "base";
    }
  };
  const storyDesigns: StoryDesignSummary[] = storyDocs.map(
    ({ document, source }) => {
      const name = nameOf("stories", document, source);
      const manifest = manifestOf(source);
      return {
        name,
        // The release seeds a story design titled by its `template:` name; a title that is
        // only the name reads as one ("Corporate"), any other title as written.
        label: text(
          manifest.label,
          document.title === name ? humanize(name) : document.title,
        ),
        version: versionOf(document, source),
        theme: themeLink(source),
        isDefault: defaults?.["story-template"] === document.id,
        versions: [versionEntry(document, source)],
        source,
        model: storyModelOf(manifest),
      };
    },
  );
  const documentDesigns: DocumentDesignSummary[] = documentDocs.map(
    ({ document, source }) => ({
      name: nameOf("documents", document, source),
      label: text(manifestOf(source).label, document.title),
      version: versionOf(document, source),
      theme: themeLink(source),
      isDefault: defaults?.["document-design"] === document.id,
      settings: documentSettingsOf(manifestOf(source)),
      look: documentLookOf(manifestOf(source)),
      // What it sets over its theme: the published page draws it as documents do (F1).
      overrides: documentOverridesOf(manifestOf(source)),
    }),
  );

  const viewer = body.viewer;
  const sectionView = (section: DesignSectionKey) => {
    const folder = sections[section];
    return folder
      ? viewer?.sections.find((entry) => entry.folderId === folder.id)
      : undefined;
  };
  const owners: { person: Person; scope: string }[] = [];
  const seen = new Map<string, string[]>();
  for (const section of ["themes", "stories", "documents"] as const)
    for (const subject of sectionView(section)?.owners ?? []) {
      const scopes = seen.get(subject.id) ?? [];
      if (scopes.length === 0)
        owners.push({ person: person(subject), scope: "" });
      scopes.push(SECTION_LABELS[section]);
      seen.set(subject.id, scopes);
    }
  for (const owner of owners) {
    const scopes = seen.get(owner.person.id) ?? [];
    owner.scope = scopes.length === 3 ? "Whole area" : scopes.join(", ");
  }

  return {
    absent: false,
    entries,
    data: {
      themes: layers,
      themeSummaries,
      artwork: artworkOf(artwork),
      storyDesigns,
      documentDesigns,
      ...(body.packages ? { packages: body.packages } : {}),
      owners,
      proposals: [],
      changes: {
        themes: sectionView("themes")?.changes === true,
        stories: sectionView("stories")?.changes === true,
        documents: sectionView("documents")?.changes === true,
      },
      administrator: viewer?.administrator === true,
      loadSystemWithoutUsage,
    },
  };
}
