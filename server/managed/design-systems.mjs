/**
 * DG-603: the design system read model. A design system is a theme package (DG-547, a
 * `design-package` document) as people see it: its colours, type, logos, the contrast of its
 * colour pairs, a health list and how much readable content draws with it. `base` is the
 * built-in system every signed-in person may read.
 *
 * The shaping functions (`colourRows`, `contrastRows`, `typeRows`, `healthItems`,
 * `usageSummary`, `boardOf`, `systemSummary`, `systemDetail`) are pure, so unit tests reach them
 * without a database. `loadDesignSystems` does the bounded reads in the caller's read
 * transaction; every decision about who may read what arrives as a callback from
 * read-services.mjs, which charges it to the request's read budget.
 */
import { StoreError } from "./store-errors.mjs";
import {
  CONTRAST_PAIRS,
  CONTRAST_THRESHOLD,
} from "../../src/spec/colour-contrast.mjs";
import {
  BASE_THEME,
  mergeThemeLayers,
  ownChoice,
  SCHEMES,
  SHIPPED_BASE,
} from "../../src/spec/theme-resolution.mjs";
import { contentSubjects, indexSubject } from "./design-impact.mjs";
import { coloursPart, typePart } from "./design-system-colours-type.mjs";
import {
  artworkPart,
  logosPart,
  logoVariantHealthItems,
  MAX_ARTWORK_PIECES,
  MAX_COLOUR_READ_BYTES,
  MAX_COLOUR_SVG_BYTES,
  svgColours,
  zoneArtSlugs,
} from "./design-system-artwork-logos.mjs";
import { slidesByLayout, slidesPart } from "./design-system-slides.mjs";
import {
  diagramsPart,
  documentsPart,
} from "./design-system-documents-diagrams.mjs";
import {
  capital,
  firstFamily,
  hexOf,
  roleGroup,
  roleLabel,
} from "./design-system-roles.mjs";
import {
  followerIndex,
  loadDesignEntries,
  MAX_DESIGN_PUBLICATIONS,
  RESOLVER_KIND,
  resolveSubject,
} from "./design-resolution.mjs";
import { loadPackageEntries } from "./design-packages.mjs";

/** The built-in system's ID. */
export const BASE_SYSTEM = "base";
/** The built-in system's label. */
const BASE_LABEL = "Base";
/** The most systems a list answers (the Design area's package bound, plus base). */
export const MAX_SYSTEMS = 100;
/** The most content documents one request authorizes to count usage. */
export const MAX_USAGE_CHECKS = 500;
/** The most swatches a board shows. */
export const MAX_SWATCHES = 6;
/** The roles a board shows, in order. */
export const BOARD_ROLES = Object.freeze([
  "brand.surface",
  "brand.ink",
  "brand.accent",
  "brand.accent-2",
  "brand.surface-dark",
  "brand.highlight",
]);
/** A theme artwork piece's `image` (DG-605). */
const IMAGE = /^sha256:[0-9a-f]{64}$/;
/** The stored content kinds whose documents count as usage. */
const USAGE_KINDS = Object.freeze(["story", "doc", "diagram"]);
/** The usage kind of a content group (`contentSubjects`). */
const USAGE_KIND = Object.freeze({
  stories: "story",
  documents: "document",
  diagrams: "diagram",
  illustrations: "illustration",
});

export { firstFamily, hexOf, roleGroup, roleLabel };

/** Every resolved colour role of an effective theme, both modes, in role order. */
export function colourRows(effective) {
  const light = effective?.light?.roles ?? {};
  const dark = effective?.dark?.roles ?? {};
  const roles = [...new Set([...Object.keys(light), ...Object.keys(dark)])];
  return roles.map((role) => ({
    role,
    group: roleGroup(role),
    label: roleLabel(role),
    light: hexOf(light[role] ?? dark[role]),
    dark: hexOf(dark[role] ?? light[role]),
  }));
}

/**
 * Every contrast pair (`CONTRAST_PAIRS`) of an effective theme, once per scheme, as the Colours
 * part (`coloursPart`) measured it: one measurement, so the Health block and the Colours page
 * never disagree (DG-604). A role written as `var(--token)` is read through the scheme's tokens; a
 * pair whose role the part has no row for is unmeasured (ratio and passes null). `colours` is the
 * Colours part when the caller already built it.
 */
export function contrastRows(effective, colours = coloursPart({ effective })) {
  const measured = new Map();
  for (const family of colours.families)
    for (const group of family.groups)
      for (const row of group.rows)
        if (row.contrast) measured.set(`${row.role} ${row.contrast.on}`, row);
  const rows = [];
  for (const scheme of SCHEMES)
    for (const { role, on, kind } of CONTRAST_PAIRS) {
      const threshold = CONTRAST_THRESHOLD[kind];
      const row = measured.get(`${role} ${on}`);
      const measure = row?.contrast?.[scheme] ?? { ratio: null, passes: null };
      rows.push({
        role,
        on,
        kind,
        scheme,
        ratio: measure.ratio,
        threshold,
        passes: measure.passes,
      });
    }
  return rows;
}

const GENERIC_FAMILIES = new Set([
  "system-ui",
  "-apple-system",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "sans-serif",
  "serif",
  "monospace",
]);

/** The heading and body type of an effective theme; weights only for embedded families. */
export function typeRows(effective) {
  const typefaces = effective?.typefaces ?? {};
  const rows = [];
  for (const [role, key] of [
    ["heading", "display"],
    ["body", "body"],
  ]) {
    const family = firstFamily(effective?.fonts?.[key]);
    if (!family) continue;
    const files = Array.isArray(typefaces[family]?.files)
      ? typefaces[family].files
      : [];
    rows.push({
      role,
      family,
      weights: [
        ...new Set(
          files.map((f) => f.weight).filter((w) => Number.isInteger(w)),
        ),
      ].sort((a, b) => a - b),
      embedded: files.length > 0,
    });
  }
  return rows;
}

const KIND_NEED = Object.freeze({
  text: "text needs",
  large: "large text needs",
  graphic: "graphics need",
});
const ratioText = (n) => `${Math.round(n * 10) / 10}:1`;

/**
 * The health list: every check once, ok items too. `builtIn` (base) offers no upload or draft;
 * `logos` is the Logos part (`logosPart`, DG-605), so the two "logo variant missing" items say
 * what the Logos page shows; `usage` is `usageSummary`'s answer plus `complete`.
 */
export function healthItems({
  contrast,
  type,
  logos = null,
  usage,
  builtIn = false,
}) {
  const items = [];
  const failing = contrast.filter((row) => row.passes === false);
  const measured = contrast.filter((row) => row.passes !== null);
  items.push({
    id: "contrast",
    status: failing.length ? "warning" : "ok",
    text: failing.length
      ? `${failing.length} of ${measured.length} colour pairs fall below their contrast threshold.`
      : `All ${measured.length} measured colour pairs meet their contrast threshold.`,
    action: null,
  });
  for (const row of failing)
    items.push({
      id: `contrast:${row.role}:${row.on}:${row.scheme}`,
      status: "warning",
      text: `${roleLabel(row.role)} on ${roleLabel(row.on)} is ${ratioText(row.ratio)} in ${row.scheme} mode (${KIND_NEED[row.kind]} ${ratioText(row.threshold)}).`,
      action: builtIn ? null : { kind: "fix-in-draft", page: "colours" },
    });
  items.push(...logoVariantHealthItems(logos, { builtIn }));
  const missing = type.filter(
    (row) => !row.embedded && !GENERIC_FAMILIES.has(row.family),
  );
  items.push({
    id: "fonts",
    status: missing.length ? "warning" : "ok",
    text: missing.length
      ? `${missing.map((row) => row.family).join(", ")} is named but not embedded; readers without it see a fallback.`
      : "Every named typeface is embedded or a system font.",
    action:
      missing.length && !builtIn ? { kind: "upload", page: "type" } : null,
  });
  // DG-625: a read that did not count says nothing about adoption, never "All 0 documents".
  if (usage === null) return items;
  const older = usage.byVersion
    .filter((v) => !v.current)
    .reduce((sum, v) => sum + v.count, 0);
  items.push({
    id: "adoption",
    status: older ? "warning" : "ok",
    text: older
      ? `${older} of ${usage.total} documents use an older version.`
      : `All ${usage.total} documents use the current version.`,
    action: older ? { kind: "open", page: "usage" } : null,
  });
  if (usage.complete === false)
    items.push({
      id: "usage-partial",
      status: "warning",
      text: "Usage counts only part of the workspace: there was more content than one read counts.",
      action: null,
    });
  return items;
}

/**
 * `[{ version, kind, chosen? }]` counted uses as `{ total, chosen, byVersion, byKind }`, newest
 * version first. DG-611-c: `chosen` counts the uses whose asset names its own design (it does not
 * follow a folder or the workspace default), under the same readability rule as `total`.
 */
export function usageSummary(uses, currentVersion) {
  const versions = new Map();
  const kinds = new Map();
  for (const { version, kind } of uses) {
    versions.set(version, (versions.get(version) ?? 0) + 1);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  if (currentVersion !== null && !versions.has(currentVersion))
    versions.set(currentVersion, 0);
  return {
    total: uses.length,
    chosen: uses.filter((use) => use.chosen === true).length,
    byVersion: [...versions]
      .map(([version, count]) => ({
        version,
        count,
        current: version === currentVersion,
      }))
      .sort((a, b) => compareVersions(b.version, a.version)),
    byKind: [...kinds]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count || (a.kind < b.kind ? -1 : 1)),
  };
}

const byCode = (a, b) => (a === b ? 0 : a < b ? -1 : 1);

/**
 * DG-610: the counted assets that are off brand, `{ total, complete, assets }`, by title and then
 * id (code units, so the order never depends on a locale or on what the reader may not open).
 * `complete` is the count's own: false exactly when `health` has `usage-partial`. The assets are
 * at most `MAX_USAGE_CHECKS`, as many as a count authorizes.
 */
function offBrandPart({ offBrand = [], complete }) {
  return {
    total: offBrand.length,
    complete: complete !== false,
    assets: [...offBrand].sort(
      (a, b) => byCode(a.title, b.title) || byCode(a.id, b.id),
    ),
  };
}

function compareVersions(a, b) {
  const parts = (v) =>
    String(v)
      .split(/[.-]/)
      .map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if (x[i] === y[i]) continue;
    if (x[i] === undefined) return 1;
    if (y[i] === undefined) return -1;
    if (typeof x[i] === typeof y[i]) return x[i] < y[i] ? -1 : 1;
    return typeof x[i] === "number" ? 1 : -1;
  }
  return 0;
}

const HEX = /^#[0-9a-f]{6}$/;

/**
 * The card board: up to six swatches, the heading family and counts. A swatch is `#rrggbb` in
 * both modes; a role that is a variable, carries alpha or is missing is left out and the next
 * `brand.*` role fills its place.
 */
export function boardOf(effective) {
  const colours = colourRows(effective);
  const byRole = new Map(colours.map((row) => [row.role, row]));
  const families = new Set(
    typeRows(effective).map((row) => row.family.toLowerCase()),
  );
  return {
    swatches: [
      ...BOARD_ROLES,
      ...colours.map((row) => row.role).filter((r) => r.startsWith("brand.")),
    ]
      .filter((role, i, all) => all.indexOf(role) === i)
      .filter(
        (role) =>
          byRole.has(role) &&
          HEX.test(byRole.get(role).light) &&
          HEX.test(byRole.get(role).dark),
      )
      .slice(0, MAX_SWATCHES)
      .map((role) => ({
        role,
        light: byRole.get(role).light,
        dark: byRole.get(role).dark,
      })),
    font:
      typeRows(effective).find((row) => row.role === "heading")?.family ?? null,
    counts: {
      colours: new Set(colours.flatMap((row) => [row.light, row.dark])).size,
      fonts: families.size,
      artwork: Object.values(effective?.artwork ?? {}).filter(Boolean).length,
    },
  };
}

/**
 * One system's summary. `system` is `{ id, name, label, description, version, publicationId,
 * official, lives, isDefault, owners, lastPublished }`; `effective` its theme; `usage` its
 * `usageSummary`.
 */
export function systemSummary(system, effective, usage) {
  return {
    id: system.id,
    name: system.name,
    label: system.label,
    description: system.description ?? null,
    version: system.version ?? null,
    publicationId: system.publicationId ?? null,
    official: system.official,
    lives: system.lives,
    isDefault: system.isDefault,
    owners: system.owners ?? [],
    lastPublished: system.lastPublished ?? null,
    usage: usage ? { total: usage.total, chosen: usage.chosen ?? 0 } : null,
    board: boardOf(effective),
  };
}

/**
 * One system's whole overview (`DesignSystem`). DG-604: `colours` and `type` are the Colours and
 * Type parts (`design-system-colours-type.mjs`); a system other than base notes what differs from
 * base (`mergeThemeLayers([])`), and its slide type steps come from `system.slides`, its first
 * story design's `{ scale, fonts }`. DG-605: `artwork` and `logos` are the Artwork and Logos parts
 * (`design-system-artwork-logos.mjs`); `pieces` is what `loadDesignSystems` measured of the
 * pieces on a one-system read (`{ usage, authors, colours }`, `artworkPart`'s maps); without it
 * every piece answers null usage, author and colours. DG-606: `slides`, `documents` and `diagrams`
 * are the Slides, Documents and Diagrams parts (`design-system-slides.mjs`,
 * `design-system-documents-diagrams.mjs`); `manifests` maps a member's document ID to its stored
 * manifest on a one-system read (`loadDesignSystems`). A member without one is left out of the
 * Slides part and lists no pages' parts on the Documents part. DG-623: `designUses` is what a
 * one-system read counted per member (`countUses` `designsOf`): `layouts` (member document ID ->
 * layout id -> `{ slides, stories }`) and `documents` (member document ID -> `[{ id, title }]`),
 * each null when the read was partial. Without it every layout answers `usage: null` and every
 * design `usage.documents: null`, never a made-up zero. DG-625: a null `usage` is a read that did
 * not count (`DesignSystemWithoutUsage`): `usage` answers null, every colour's `usedBy.count`
 * too, and `health` has no `adoption` or `usage-partial` item. DG-610: `usage.offBrand`
 * (`countUses` `offBrandOf`) is in the one-system answer alone, never in the list of systems.
 */
export function systemDetail(
  system,
  effective,
  usage,
  pieces = {},
  manifests = new Map(),
  designUses = null,
) {
  const builtIn = system.id === BASE_SYSTEM;
  const colours = coloursPart({
    effective,
    baseEffective: builtIn ? null : mergeThemeLayers([]),
    usage,
  });
  const contrast = contrastRows(effective, colours);
  const type = typeRows(effective);
  const logos = logosPart(effective);
  const members = system.members ?? [];
  const slides = slidesPart(
    members
      .filter((m) => m.kind === "story-template")
      .map((member) => ({
        member,
        manifest: manifests.get(member.documentId) ?? null,
        layoutUses: designUses?.layouts
          ? (designUses.layouts.get(member.documentId) ?? {})
          : null,
      })),
  );
  return {
    ...systemSummary(system, effective, usage),
    members,
    colours,
    type: typePart({ effective, slides: system.slides ?? null }),
    artwork: artworkPart(effective, pieces),
    logos,
    slides,
    documents: documentsPart({
      members,
      manifestOf: (member) => manifests.get(member.documentId),
      usageOf: (member) =>
        designUses?.documents
          ? (designUses.documents.get(member.documentId) ?? [])
          : null,
    }),
    diagrams: diagramsPart(effective),
    contrast,
    health: healthItems({ contrast, type, logos, usage, builtIn }),
    usage: usage
      ? {
          total: usage.total,
          chosen: usage.chosen ?? 0,
          byVersion: usage.byVersion,
          byKind: usage.byKind,
          offBrand: offBrandPart(usage),
        }
      : null,
    counts: {
      // One source: the Slides part's own count (DG-606), never the summary's second tally.
      slideLayouts: slides.layoutCount,
      documentDesigns: members.filter((m) => m.kind === "document-design")
        .length,
      storyDesigns: members.filter((m) => m.kind === "story-template").length,
    },
  };
}

/** The kinds of a package's members in the order the overview lists them: the theme first. */
const MEMBER_ORDER = Object.freeze([
  "theme",
  "story-template",
  "document-design",
]);
/** `members` theme first, then story designs, then document designs, each kind as stored. */
export const membersInOrder = (members) =>
  [...members].sort(
    (a, b) => MEMBER_ORDER.indexOf(a.kind) - MEMBER_ORDER.indexOf(b.kind),
  );

const humanName = (name) => capital(String(name).replace(/[-_]+/g, " "));
/** An authored text: a non-blank string, else null. */
const authored = (value) =>
  typeof value === "string" && value.trim() !== "" ? value : null;
/** A system's description: the package's authored one, else its theme's, else null. */
export const systemDescription = (packageManifest, themeManifest) =>
  authored(packageManifest?.description) ??
  authored(themeManifest?.description);
/** A member's label: its manifest's authored label, else its humanized name. */
export const memberLabel = (member, manifest) =>
  authored(manifest?.label) ?? humanName(member.name);
const overBudget = (error) =>
  ["read-budget-exceeded", "capacity-exceeded"].includes(error?.code);

/** A story design manifest's type fields (`scale`, `fonts`) for the Type part, or null. */
const slidesOf = (manifest) =>
  manifest && typeof manifest === "object"
    ? { scale: manifest.scale ?? null, fonts: manifest.fonts ?? null }
    : null;

/** The base system's own fields. */
function baseSystem(isDefault) {
  return {
    id: BASE_SYSTEM,
    name: BASE_THEME,
    label: BASE_LABEL,
    description: null,
    version: null,
    publicationId: null,
    official: true,
    lives: { area: "built-in", folderId: null, path: [] },
    isDefault,
    owners: [],
    lastPublished: null,
    members: [],
    slideLayouts: 0,
    slides: null,
  };
}

/**
 * DG-603 reviewer carry-over 6: the first `max` entries of `entries` (in their order) whose
 * publication `mayRead(publicationId)` allows. Readability is decided before the cap, so
 * packages the reader may not read never take a place of the ones they may.
 */
export async function firstReadable(entries, mayRead, max) {
  const out = [];
  for (const entry of entries) {
    if (out.length >= max) break;
    if (await mayRead(entry.publicationId)) out.push(entry);
  }
  return out;
}

/**
 * DG-603 reviewer carry-over 3: the members of a package the reader may read on their own
 * (`mayRead(publicationId)`); a member they may not read is not listed (its name, label and
 * IDs stay hidden), though the package's resolved values still draw on it.
 */
export async function readableMembers(members, mayRead) {
  const out = [];
  for (const m of members) if (await mayRead(m.publicationId)) out.push(m);
  return out;
}

/**
 * The systems `actor` may read, with their effective themes and usage, in one read transaction:
 * `[{ system, effective, usage }]`, ordered official first, the default first, then by label.
 * `only` (a package document ID or `base`) narrows the answer to that system; an unknown or
 * unreadable one answers `not-found`. Callbacks (read-services.mjs, charged to the request's
 * budget): `mayRead(publicationId)` → boolean; `defaultThemeId` the readable default theme's
 * document ID or null; `place(entry)` → `{ official, lives, owners, lastPublished }`;
 * `readsContent(subject)` → boolean (`followerReader`); `prepare(documentIds)` reads the records
 * of the documents about to be decided in one set, so each decision after it answers from memory
 * (it decides nothing itself).
 */
export async function loadDesignSystems(tx, options) {
  return (await loadDesignHome(tx, options)).systems;
}

/**
 * DG-611-c (milestone 5): `loadDesignSystems` with the Design home's workspace health:
 * `{ systems, health }`. `health` is null unless the whole list is read (`only` null) and
 * `readsFolder(folderId)` → boolean (`folder.read`) is given; then it is
 * `[trashedChoiceHealth(...)]`, counted over the same content the usage read loaded.
 *
 * DG-625: with `countsUsage` false a one-system read (`only`) reads no content at all, so its work
 * does not grow with the workspace. Which systems and members the reader sees, and the 404, are
 * decided as always; `usage` and `designUses` answer null and no piece has a usage.
 */
export async function loadDesignHome(
  tx,
  {
    tenantId,
    only = null,
    mayRead,
    defaultThemeId,
    place,
    readsContent,
    prepare = async () => {},
    readsFolder = null,
    countsUsage = true,
  },
) {
  const counted = countsUsage || only === null;
  const designs = await loadDesignEntries(tx, tenantId);
  const candidates = designs.packages
    .filter((entry) => entry.current)
    .filter((entry) => only === null || entry.documentId === only)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const visible = await visibleSystems(candidates, {
    mayRead,
    prepare,
    max: MAX_SYSTEMS,
  });
  // `listed` (the readable members) is what names, lists or draws members. Two reads below use
  // every member instead, on purpose. `themeOf` gives the theme the system's resolved values
  // come from (`effectiveOf`, the follower index): a member hidden from the reader is not
  // listed, but the package's resolved values still draw on it (`readableMembers`, DG-603
  // carry-over 3), and the theme is never named here. `isDefault` answers only a boolean
  // against `defaultThemeId`, which is null unless the reader may read the default theme's
  // publication (`readableDefaults` in read-services.mjs), so it is true only for a theme the
  // reader already reads. The description is authored text, not a resolved value: it falls back
  // to the theme's own description (`systemDescription`) only for a reader who may read the
  // theme, so when `listed` holds the theme member (lead decision 2026-12-20).
  const listed = new Map();
  for (const entry of visible)
    listed.set(entry, await readableMembers(entry.members, mayRead));
  if (only !== null && only !== BASE_SYSTEM && !visible.length)
    throw new StoreError("not-found");
  const themeOf = (entry) => {
    const member = entry.members.find((m) => m.kind === "theme");
    return member
      ? designs.entries.find((e) => e.publicationId === member.publicationId)
      : undefined;
  };
  const content =
    counted && (only === null || only === BASE_SYSTEM || visible.length)
      ? await contentSubjects(tx, USAGE_KINDS)
      : { subjects: [], truncated: new Set() };
  const themes = visible.map(themeOf).filter(Boolean);
  const loaded = await followerIndex(tx, designs, {
    readable: async ({ publicationId }) => mayRead(publicationId),
    subjects: [
      ...themes.map((t) => ({ kind: "theme", data: t.manifest })),
      // DG-611: with each subject's nearest folder system, so the index holds the folder
      // packages `countUses` resolves that content against (`indexSubject`, as design-impact).
      ...content.subjects.map(indexSubject),
    ],
  });
  const effectiveOf = async (entry) => {
    const theme = entry && themeOf(entry);
    if (!theme) return mergeThemeLayers([]);
    const resolved = await resolveSubject(
      {
        kind: "theme",
        data: theme.manifest,
        records: theme.records,
        publicationId: theme.publicationId,
      },
      loaded,
      { view: "live" },
    );
    return resolved?.effective ?? mergeThemeLayers([]);
  };
  const uses = counted
    ? await countUses({
        designs,
        loaded,
        content,
        wanted: new Set([
          ...visible.map((e) => e.documentId),
          ...(only === null || only === BASE_SYSTEM ? [BASE_SYSTEM] : []),
        ]),
        readsContent,
        prepare: (subjects) => prepare(subjects.map((s) => s.documentId)),
      })
    : null;
  const usageOf = (id, version) =>
    uses && {
      ...usageSummary(uses.of(id), version),
      offBrand: uses.offBrandOf(id),
      complete: uses.complete,
    };
  const placedOf = (id) => ({
    placed: uses?.piecesOf(id) ?? new Map(),
    complete: uses?.complete ?? false,
  });
  const out = [];
  for (const entry of visible) {
    const theme = entry.members.find((m) => m.kind === "theme");
    const storyDesigns = listed
      .get(entry)
      .filter((m) => m.kind === "story-template")
      .map((m) =>
        designs.entries.find((e) => e.publicationId === m.publicationId),
      );
    const placed = await place(entry);
    const system = {
      id: entry.documentId,
      name: entry.name,
      label: entry.manifest.label ?? humanName(entry.name),
      description: systemDescription(
        entry.manifest,
        theme && listed.get(entry).includes(theme)
          ? themeOf(entry)?.manifest
          : undefined,
      ),
      version: entry.version,
      publicationId: entry.publicationId,
      ...placed,
      isDefault: !!theme && theme.documentId === defaultThemeId,
      members: membersInOrder(listed.get(entry)).map((m) => ({
        kind: m.kind,
        documentId: m.documentId,
        name: m.name,
        label: memberLabel(
          m,
          designs.entries.find((e) => e.publicationId === m.publicationId)
            ?.manifest,
        ),
        version: m.version,
        publicationId: m.publicationId,
      })),
      slides: slidesOf(storyDesigns.find(Boolean)?.manifest),
      slideLayouts: storyDesigns.reduce(
        (sum, e) =>
          sum +
          (e?.manifest?.layouts && typeof e.manifest.layouts === "object"
            ? Object.keys(e.manifest.layouts).length
            : 0),
        0,
      ),
    };
    const effective = await effectiveOf(entry);
    out.push({
      system,
      effective,
      usage: usageOf(entry.documentId, entry.version),
      ...(only === null
        ? {}
        : {
            pieces: await measurePieces(tx, {
              tenantId,
              effective,
              ...placedOf(entry.documentId),
              designs: documentDesignsOf(listed.get(entry), designs),
            }),
            // DG-606: the members' stored manifests, for the Slides and Documents parts; DG-611
            // review (DG-603 carry-over 3): only the members the reader may read.
            manifests: memberManifests(listed.get(entry), designs),
            // DG-623: the uses of each story design's layouts and each document design.
            designUses: uses?.designsOf(entry) ?? null,
          }),
    });
  }
  if (only === null || only === BASE_SYSTEM) {
    const effective = mergeThemeLayers([]);
    out.push({
      system: baseSystem(defaultThemeId === null),
      effective,
      usage: usageOf(BASE_SYSTEM, SHIPPED_BASE.version),
      ...(only === BASE_SYSTEM
        ? {
            pieces: await measurePieces(tx, {
              tenantId,
              effective,
              ...placedOf(BASE_SYSTEM),
              designs: [],
            }),
          }
        : {}),
    });
  }
  const systems = out.sort(
    (a, b) =>
      Number(b.system.official) - Number(a.system.official) ||
      Number(b.system.isDefault) - Number(a.system.isDefault) ||
      a.system.label.localeCompare(b.system.label),
  );
  const health =
    only === null && typeof readsFolder === "function"
      ? [
          trashedChoiceHealth(
            await trashedChoices(tx, {
              designs,
              content,
              readsContent,
              readsFolder,
            }),
          ),
        ]
      : null;
  return { systems, health };
}

/** DG-611-c (milestone 5): the Design home's health item for choices of a trashed system. */
export const TRASHED_CHOICE_HEALTH = "trashed-choice";
/** DG-611-c: the most trashed design-system members one Design home read takes. */
const MAX_TRASHED_MEMBERS = 2000;

/**
 * DG-611-c (milestone 5): of content `subjects` (`contentSubjects`), the ones whose own choice
 * (`ownChoice`: the front-matter key of their kind) names a design that a trashed design
 * system holds (`trashed`, `[{ kind, name }]`, the members of each trashed package's current
 * publication) and no live one does (`live`, the members of every live package's current
 * publication): such content chose a design system that is now in the Trash. Content that
 * follows a folder or the default is never one of them (a folder's setting counts separately).
 * Pure.
 */
export function trashedChoosers(subjects, { trashed, live }) {
  const key = (kind, name) => `${kind}\u0000${name}`;
  const gone = new Set(trashed.map((m) => key(m.kind, m.name)));
  for (const m of live) gone.delete(key(m.kind, m.name));
  if (!gone.size) return [];
  return subjects.filter((subject) => {
    const choice = ownChoice(RESOLVER_KIND[subject.kind], subject.data);
    return choice !== null && gone.has(key(choice.kind, choice.name));
  });
}

/** Official first, then the default, then by label: the order every systems list answers in. */
const systemOrder = (a, b) =>
  Number(b.official) - Number(a.official) ||
  Number(b.isDefault) - Number(a.isDefault) ||
  a.label.localeCompare(b.label);

/**
 * DG-619: the names of the systems `actor` may read (`DesignSystemNames`), for a list that shows
 * nothing else (the sidebar's Design branch): `[{ id, name, label, official, isDefault }]` in
 * `loadDesignSystems`' order, base included. It reads the package publications and decides each
 * one's current publication, nothing more: no design index, no content, no usage count and no
 * theme resolution, which `loadDesignSystems` does for every readable document. Callbacks as
 * `loadDesignSystems` takes them, without `readsContent`.
 */
export async function loadDesignSystemNames(
  tx,
  { mayRead, defaultThemeId, place, prepare = async () => {} },
) {
  const candidates = (await loadPackageEntries(tx, MAX_DESIGN_PUBLICATIONS))
    .filter((entry) => entry.current)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const visible = await visibleSystems(candidates, {
    mayRead,
    prepare,
    max: MAX_SYSTEMS,
  });
  const out = [];
  for (const entry of visible) {
    const theme = entry.members.find((m) => m.kind === "theme");
    out.push({
      id: entry.documentId,
      name: entry.name,
      label: entry.manifest.label ?? humanName(entry.name),
      official: (await place(entry)).official,
      isDefault: !!theme && theme.documentId === defaultThemeId,
    });
  }
  const base = baseSystem(defaultThemeId === null);
  out.push({
    id: base.id,
    name: base.name,
    label: base.label,
    official: base.official,
    isDefault: base.isDefault,
  });
  return out.sort(systemOrder);
}

/**
 * DG-611-c (milestone 5): the Design home's health item from `trashedChoices`' counts
 * `{ folders, assets, complete }`: a warning naming how many readable folders and assets still
 * choose a design system in the Trash, linked to the Trash (`action { kind: "open", page:
 * "trash" }`), else an ok item. Pure.
 */
export function trashedChoiceHealth({ folders, assets, complete }) {
  const count = folders + assets;
  if (!count)
    return {
      id: TRASHED_CHOICE_HEALTH,
      status: "ok",
      text: complete
        ? "No folder or asset chooses a design system in the Trash."
        : "No folder or asset found so far chooses a design system in the Trash; there was more content than one read counts.",
      action: null,
    };
  const many =
    count === 1
      ? "folder or asset still chooses"
      : "folders or assets still choose";
  return {
    id: TRASHED_CHOICE_HEALTH,
    status: "warning",
    text: `${complete ? "" : "At least "}${count} ${many} a trashed design system.`,
    action: { kind: "open", page: "trash" },
  };
}

/**
 * DG-611-c (milestone 5): what still chooses a design system in the Trash, counting only what
 * the reader may read: `folders`, the live folders whose own setting names a trashed package
 * and that `readsFolder` admits (`folder.read`; resolution passes over such a setting, so the
 * folder draws with the next one up, but the choice stays and comes back with a restore), and
 * `assets`, the content of `content` (`contentSubjects`, the usage read's) that
 * `trashedChoosers` finds and `readsContent` admits (`followerReader`, the rule of
 * `usage.total`). `designs` is `loadDesignEntries`' answer. At most `MAX_USAGE_CHECKS` folders
 * and as many assets are decided; past that, past the content the usage read took, or past the
 * read budget, `complete` is false. Two statements (the trashed settings, the trashed members).
 */
export async function trashedChoices(
  tx,
  { designs, content, readsContent, readsFolder },
) {
  const out = { folders: 0, assets: 0, complete: content.truncated.size === 0 };
  const repository = tx.folderDesignSystems;
  if (
    typeof repository?.trashedSettings !== "function" ||
    typeof repository?.trashedPackageMembers !== "function"
  )
    return out;
  try {
    const settings = await repository.trashedSettings({
      limit: MAX_USAGE_CHECKS,
    });
    if (settings.length > MAX_USAGE_CHECKS) {
      out.complete = false;
      settings.length = MAX_USAGE_CHECKS;
    }
    for (const setting of settings)
      if (await readsFolder(setting.folderId)) out.folders += 1;
    const trashed = await repository.trashedPackageMembers({
      limit: MAX_TRASHED_MEMBERS,
    });
    if (trashed.length > MAX_TRASHED_MEMBERS) {
      out.complete = false;
      trashed.length = MAX_TRASHED_MEMBERS;
    }
    const live = designs.packages
      .filter((entry) => entry.current)
      .flatMap((entry) => entry.members);
    let checks = 0;
    for (const subject of trashedChoosers(content.subjects, {
      trashed,
      live,
    })) {
      if (checks >= MAX_USAGE_CHECKS) {
        out.complete = false;
        break;
      }
      checks += 1;
      if (await readsContent(subject)) out.assets += 1;
    }
  } catch (error) {
    if (!overBudget(error)) throw error;
    out.complete = false;
  }
  return out;
}

/**
 * The first `max` `candidates` (package entries) whose current publication `mayRead` allows, in
 * order; readability is decided before the cap (`firstReadable`). Their
 * records are first read in one set (`prepare`); a set read past the read budget only leaves
 * each decision to read its own, as before (the budget is counted by the server, never by a
 * failed statement, so the transaction goes on). Any other failure is thrown: a failed
 * statement has aborted the transaction, and every decision after it would fail on that instead.
 */
export async function visibleSystems(
  candidates,
  { mayRead, prepare, max = Infinity },
) {
  if (candidates.length)
    try {
      await prepare(candidates.map((entry) => entry.documentId));
    } catch (error) {
      if (!overBudget(error)) throw error;
    }
  return firstReadable(candidates, mayRead, max);
}

/**
 * The design system a resolution (`resolveSubject`) draws with, over `designs`
 * (`loadDesignEntries`): `(resolution) => { id, version, entry } | null`, `entry` the package
 * entry (null for base). The package version its design resolved through, else the package
 * version that froze its theme, else base when it resolved to the shipped base theme. One rule
 * for `countUses` and the document list's design (DG-611-c, listing-designs.mjs).
 */
export function resolvedSystem(designs) {
  const byPublication = new Map(
    designs.packages.map((entry) => [entry.publicationId, entry]),
  );
  const freezing = new Map();
  for (const entry of designs.packages)
    for (const m of entry.members)
      if (m.kind === "theme" && !freezing.has(m.publicationId))
        freezing.set(m.publicationId, entry);
  return (resolution) => {
    const entry =
      byPublication.get(resolution?.package?.publicationId) ??
      freezing.get(resolution?.theme?.publicationId);
    if (entry) return { id: entry.documentId, version: entry.version, entry };
    return resolution?.theme?.name === BASE_THEME &&
      !resolution?.theme?.publicationId
      ? { id: BASE_SYSTEM, version: SHIPPED_BASE.version, entry: null }
      : null;
  };
}

/** A package entry's label: its manifest's authored label, else its humanized name. */
export const systemLabel = (entry) =>
  entry ? (entry.manifest?.label ?? humanName(entry.name)) : BASE_LABEL;

/**
 * The readable content drawn with each wanted system: a subject counts for the package version
 * its design resolved through, else for the package version that froze its theme, else for base
 * when it resolved to base. At most `MAX_USAGE_CHECKS` documents are authorized; past that, or
 * past the read budget, the counts are partial and `complete` is false. The subjects to
 * authorize go to `prepare(subjects)` once, before the first `readsContent`, so the caller can
 * read their records in one set; one past the read budget leaves each `readsContent` to read
 * its own, as before, and any other failure is thrown. `resolve` is `resolveSubject`; a unit test passes a stub.
 *
 * DG-623: a readable subject whose design (its own, or the tenant default's, as the resolver
 * applies it) is a member of the system it counts for is also counted for that member: a
 * story's slides by the layout each draws (`slidesByLayout`), a document by its document design.
 * `designsOf(entry)` answers `{ layouts, documents }` (`systemDetail`'s `designUses`), both null
 * when the read was partial, and `layouts` null when a story had more slides than
 * `MAX_COUNTED_SLIDES` (never an undercount).
 *
 * DG-610: `offBrandOf(id)` is the counted assets of a system whose text is off brand, each
 * `{ id, kind, title }`; a text whose brand line says neither on nor off is not among them.
 */
export async function countUses({
  designs,
  loaded,
  content,
  wanted,
  readsContent,
  prepare = async () => {},
  resolve = resolveSubject,
}) {
  const systemOf = resolvedSystem(designs);
  const found = new Map();
  // DG-605: per system, slug -> the readable documents placing it (`artRefs`).
  const placed = new Map();
  // DG-610: per system, the readable assets that are off brand.
  const offBrand = new Map();
  // DG-623: per system, `${kind}\u0000${name}` of a design -> its uses (see `designsOf`).
  const byDesign = new Map();
  // Systems with a story past `MAX_COUNTED_SLIDES`: their layouts are not counted.
  const overSlides = new Set();
  let complete = content.truncated.size === 0;
  // What each subject counts for is decided in memory first; only then are the subjects to
  // authorize read in one set (`prepare`), so each decision after it answers from memory.
  const checks = [];
  try {
    for (const subject of content.subjects) {
      const resolution = await resolve(subject, loaded, {
        view: "live",
      });
      if (!resolution) continue;
      const use = systemOf(resolution);
      if (!use || !wanted.has(use.id)) continue;
      if (checks.length >= MAX_USAGE_CHECKS) {
        complete = false;
        break;
      }
      // DG-623: the design it resolved to decides the layout or document design it counts for.
      // DG-611-c: the asset names its own design (the resolver's `own` step).
      checks.push({
        subject,
        use,
        design: resolution.design,
        chosen: resolution.source?.step === "own",
      });
    }
    // A set read past the budget leaves each decision to read its own, as before.
    if (checks.length)
      try {
        await prepare(checks.map((c) => c.subject));
      } catch (error) {
        if (!overBudget(error)) throw error;
      }
    for (const { subject, use, design, chosen } of checks) {
      if (!(await readsContent(subject))) continue;
      const list = found.get(use.id) ?? [];
      const kind = USAGE_KIND[subject.group] ?? subject.kind;
      list.push({ version: use.version, kind, chosen });
      found.set(use.id, list);
      if (subject.brand === "off") {
        const assets = offBrand.get(use.id) ?? [];
        assets.push({ id: subject.documentId, kind, title: subject.title });
        offBrand.set(use.id, assets);
      }
      if (subject.kind === "doc" && Array.isArray(subject.artRefs)) {
        const bySlug = placed.get(use.id) ?? new Map();
        for (const slug of subject.artRefs) {
          const assets = bySlug.get(slug) ?? [];
          assets.push({
            id: subject.documentId,
            kind: "document",
            title: subject.title ?? null,
          });
          bySlug.set(slug, assets);
        }
        placed.set(use.id, bySlug);
      }
      if (design && typeof design.name === "string") {
        const systemUses = byDesign.get(use.id) ?? new Map();
        const key = `${design.kind}\u0000${design.name}`;
        if (subject.kind === "story" && design.kind === "story-template") {
          if (subject.slideLayouts?.over) overSlides.add(use.id);
          const layouts = systemUses.get(key) ?? new Map();
          for (const [layout, slides] of slidesByLayout(
            subject.slideLayouts,
            design.manifest,
            subject.data?.kind,
          )) {
            const tally = layouts.get(layout) ?? { slides: 0, stories: [] };
            tally.slides += slides;
            tally.stories.push({
              id: subject.documentId,
              title: subject.title ?? null,
              slides,
            });
            layouts.set(layout, tally);
          }
          systemUses.set(key, layouts);
        } else if (
          subject.kind === "doc" &&
          design.kind === "document-design"
        ) {
          const docs = systemUses.get(key) ?? [];
          docs.push({ id: subject.documentId, title: subject.title ?? null });
          systemUses.set(key, docs);
        }
        byDesign.set(use.id, systemUses);
      }
    }
  } catch (error) {
    if (!overBudget(error)) throw error;
    complete = false;
  }
  const designsOf = (entry) => {
    if (!complete) return { layouts: null, documents: null };
    const systemUses = byDesign.get(entry.documentId) ?? new Map();
    const layouts = new Map();
    const documents = new Map();
    for (const m of entry.members ?? []) {
      const uses = systemUses.get(`${m.kind}\u0000${m.name}`);
      if (m.kind === "story-template")
        layouts.set(m.documentId, Object.fromEntries(uses ?? []));
      else if (m.kind === "document-design")
        documents.set(m.documentId, uses ?? []);
    }
    // A story past the slide bound leaves every layout uncounted; documents stay counted.
    return {
      layouts: overSlides.has(entry.documentId) ? null : layouts,
      documents,
    };
  };
  return {
    of: (id) => found.get(id) ?? [],
    piecesOf: (id) => placed.get(id) ?? new Map(),
    offBrandOf: (id) => offBrand.get(id) ?? [],
    designsOf,
    complete,
  };
}

/**
 * DG-606: the stored manifests of a package's story and document designs `members` (the ones
 * the reader may read, `readableMembers`), by document ID.
 */
function memberManifests(members, designs) {
  const out = new Map();
  for (const m of members) {
    if (m.kind !== "story-template" && m.kind !== "document-design") continue;
    const manifest = designs.entries.find(
      (e) => e.publicationId === m.publicationId,
    )?.manifest;
    if (manifest && typeof manifest === "object" && !Array.isArray(manifest))
      out.set(m.documentId, manifest);
  }
  return out;
}

/**
 * The document designs among a package's `members` (the ones the reader may read,
 * `readableMembers`), as `{ documentId, label, manifest }`.
 */
function documentDesignsOf(members, designs) {
  return members
    .filter((m) => m.kind === "document-design")
    .map((m) => {
      const design = designs.entries.find(
        (e) => e.publicationId === m.publicationId,
      );
      return {
        documentId: m.documentId,
        label: memberLabel(m, design?.manifest),
        manifest: design?.manifest ?? null,
      };
    });
}

/**
 * DG-605: what a one-system read measures of its artwork, as `artworkPart`'s maps. `usage` (slug
 * -> assets) joins the readable documents placing a piece (`placed`, from `countUses`) and the
 * package's document designs whose zones show it; it is null when the usage read was partial, so
 * no piece claims a count it did not finish. `authors` and `colours` come from one read-only
 * statement over the stored pictures (`themeArtwork.facts`): who uploaded each, and the colours
 * of each SVG within the byte bounds.
 */
export async function measurePieces(
  tx,
  { tenantId, effective, placed, complete, designs },
) {
  // The pieces `artworkPart` shows: slugs sorted, then capped, so the measured set is the shown one.
  const artwork = effective?.artwork ?? {};
  const pieces = Object.keys(artwork)
    .sort()
    .map((slug) => [slug, artwork[slug]])
    .filter(
      ([, piece]) =>
        typeof piece?.image === "string" && IMAGE.test(piece.image),
    )
    .slice(0, MAX_ARTWORK_PIECES);
  let usage = null;
  if (complete) {
    usage = {};
    for (const [slug] of pieces) {
      const assets = [...(placed.get(slug) ?? [])];
      for (const design of designs)
        if (zoneArtSlugs(design.manifest).includes(slug))
          assets.push({
            id: design.documentId,
            kind: "document-design",
            title: design.label,
          });
      usage[slug] = assets;
    }
  }
  const hashes = [
    ...new Set(pieces.map(([, piece]) => piece.image.slice("sha256:".length))),
  ];
  const facts = hashes.length
    ? await tx.themeArtwork.facts({
        tenantId,
        hashes,
        svgBytes: MAX_COLOUR_SVG_BYTES,
        totalBytes: MAX_COLOUR_READ_BYTES,
      })
    : new Map();
  const authors = {};
  const colours = {};
  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (const [hash, fact] of facts) {
    if (fact.uploadedBy) authors[hash] = fact.uploadedBy;
    if (fact.svg) {
      const drawn = svgColours(decoder.decode(fact.svg));
      if (drawn) colours[hash] = drawn;
    }
  }
  return { usage, authors, colours };
}
