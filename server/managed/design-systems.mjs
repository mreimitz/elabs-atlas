/**
 * DG-603: the design system read model. A design system is a theme package (DG-547, a
 * `design-package` document) as people see it: its colours, type, logos, the contrast of its
 * colour pairs, a health list and how much readable content draws with it. `base` is the
 * built-in system every signed-in person may read.
 *
 * The shaping functions (`colourRows`, `contrastRows`, `typeRows`, `logoRows`, `healthItems`,
 * `usageSummary`, `boardOf`, `systemSummary`, `systemDetail`) are pure, so unit tests reach them
 * without a database. `loadDesignSystems` does the bounded reads in the caller's read
 * transaction; every decision about who may read what arrives as a callback from
 * read-services.mjs, which charges it to the request's read budget.
 */
import { StoreError } from "./store-errors.mjs";
import {
  CONTRAST_PAIRS,
  CONTRAST_THRESHOLD,
  contrastRatio,
  parseColour,
} from "../../src/spec/colour-contrast.mjs";
import {
  BASE_THEME,
  mergeThemeLayers,
  SCHEMES,
  SHIPPED_BASE,
} from "../../src/spec/theme-resolution.mjs";
import { contentSubjects } from "./design-impact.mjs";
import {
  followerIndex,
  loadDesignEntries,
  resolveSubject,
} from "./design-resolution.mjs";

/** The built-in system's ID. */
export const BASE_SYSTEM = "base";
/** The most systems a list answers (the Design area's package bound, plus base). */
export const MAX_SYSTEMS = 100;
/** The most content documents one request authorizes to count usage. */
export const MAX_USAGE_CHECKS = 500;
/** The most logo rows one system lists. */
export const MAX_LOGOS = 20;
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
/** The stored content kinds whose documents count as usage. */
const USAGE_KINDS = Object.freeze(["story", "doc", "diagram"]);
/** The usage kind of a content group (`contentSubjects`). */
const USAGE_KIND = Object.freeze({
  stories: "story",
  documents: "document",
  diagrams: "diagram",
  illustrations: "illustration",
});

const GROUP_WORDS = Object.freeze([
  ["surfaces", ["surface", "paper", "ground", "band", "wash", "zone"]],
  ["text", ["ink", "muted", "typography", "heading", "title", "link"]],
  [
    "accents",
    [
      "accent",
      "highlight",
      "hero",
      "contrast",
      "bullet",
      "other",
      "pill",
      "shade",
      "infra",
      "rule",
      "table-header",
    ],
  ],
  ["status", ["success", "warning", "danger", "error", "info"]],
]);
const WORD_LABEL = Object.freeze({ infra: "Infrastructure" });

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const roleName = (role) => String(role).split(".").slice(1).join(".") || role;

/** `brand.surface-dark` → "Surface dark"; `diagram.infra` → "Infrastructure". */
export function roleLabel(role) {
  const name = roleName(role);
  return WORD_LABEL[name] ?? capital(name.replace(/[-_.]+/g, " "));
}

/** The swatch group of a colour role, by the words its name starts with. */
export function roleGroup(role) {
  const name = roleName(role);
  for (const [group, words] of GROUP_WORDS)
    if (words.some((w) => name === w || name.startsWith(`${w}-`))) return group;
  return "other";
}

const byte = (unit) =>
  Math.round(Math.min(1, Math.max(0, unit)) * 255)
    .toString(16)
    .padStart(2, "0");

/** An opaque colour as `#rrggbb`; anything else (alpha, a variable, a word) as authored. */
export function hexOf(text) {
  const parsed = parseColour(text);
  if (!parsed || parsed.alpha < 1) return String(text ?? "");
  return `#${byte(parsed.r)}${byte(parsed.g)}${byte(parsed.b)}`;
}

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

/** Every contrast pair (`CONTRAST_PAIRS`) of an effective theme, once per scheme. */
export function contrastRows(effective) {
  const rows = [];
  for (const scheme of SCHEMES)
    for (const { role, on, kind } of CONTRAST_PAIRS) {
      const roles = effective?.[scheme]?.roles ?? {};
      const measured = contrastRatio(roles[role], roles[on]);
      const ratio = measured === null ? null : Math.round(measured * 100) / 100;
      const threshold = CONTRAST_THRESHOLD[kind];
      rows.push({
        role,
        on,
        kind,
        scheme,
        ratio,
        threshold,
        passes: measured === null ? null : measured >= threshold,
      });
    }
  return rows;
}

/** The first family of a CSS font stack, unquoted, or null. */
export function firstFamily(stack) {
  const first = String(stack ?? "")
    .split(",")[0]
    .trim()
    .replace(/^["']|["']$/g, "");
  return first || null;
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

const IMAGE_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** The theme's logos: primary on light, inverse on dark, then its other logo pieces. */
export function logoRows(effective) {
  const artwork = effective?.artwork ?? {};
  const rows = [];
  const add = (slug, ground) => {
    const piece = artwork[slug];
    if (!piece || !IMAGE_PATTERN.test(piece.image ?? "")) return;
    if (rows.some((row) => row.id === slug) || rows.length >= MAX_LOGOS) return;
    rows.push({
      id: slug,
      ground: ["light", "dark", "any"].includes(piece.tone)
        ? piece.tone
        : ground,
      label:
        typeof piece.label === "string" && piece.label
          ? piece.label
          : capital(slug.replace(/[-_]+/g, " ")),
      url: `/api/v1/theme-artwork?image=${piece.image}`,
    });
  };
  const logos = effective?.logos ?? {};
  if (typeof logos.primary === "string") add(logos.primary, "light");
  if (typeof logos.inverse === "string") add(logos.inverse, "dark");
  for (const slug of Object.keys(artwork).sort())
    if (artwork[slug]?.kind === "logo") add(slug, "any");
  return rows;
}

const KIND_NEED = Object.freeze({
  text: "text needs",
  large: "large text needs",
  graphic: "graphics need",
});
const ratioText = (n) => `${Math.round(n * 10) / 10}:1`;

/**
 * The health list: every check once, ok items too. `system` is `{ builtIn }` (base offers no
 * upload or draft); `usage` is `usageSummary`'s answer plus `complete`.
 */
export function healthItems({ contrast, type, logos, usage, builtIn = false }) {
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
  for (const [ground, word] of [
    ["light", "light"],
    ["dark", "dark"],
  ]) {
    const has = logos.some((l) => l.ground === ground || l.ground === "any");
    items.push({
      id: `logo-${ground}`,
      status: has ? "ok" : "warning",
      text: has
        ? `A logo for ${word} backgrounds is set.`
        : `No logo for ${word} backgrounds.`,
      action: has || builtIn ? null : { kind: "upload", page: "logos" },
    });
  }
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

/** `[{ version, kind }]` counted uses as `{ total, byVersion, byKind }`, newest version first. */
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
    usage: { total: usage.total },
    board: boardOf(effective),
  };
}

/** One system's whole overview (`DesignSystem`). */
export function systemDetail(system, effective, usage) {
  const contrast = contrastRows(effective);
  const type = typeRows(effective);
  const logos = logoRows(effective);
  const members = system.members ?? [];
  const builtIn = system.id === BASE_SYSTEM;
  return {
    ...systemSummary(system, effective, usage),
    members,
    colours: colourRows(effective),
    type,
    logos,
    contrast,
    health: healthItems({ contrast, type, logos, usage, builtIn }),
    usage: {
      total: usage.total,
      byVersion: usage.byVersion,
      byKind: usage.byKind,
    },
    counts: {
      slideLayouts: system.slideLayouts ?? 0,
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

/** The base system's own fields. */
function baseSystem(isDefault) {
  return {
    id: BASE_SYSTEM,
    name: BASE_THEME,
    label: "Base",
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
  };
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
export async function loadDesignSystems(
  tx,
  {
    tenantId,
    only = null,
    mayRead,
    defaultThemeId,
    place,
    readsContent,
    prepare = async () => {},
  },
) {
  const designs = await loadDesignEntries(tx, tenantId);
  const candidates = designs.packages
    .filter((entry) => entry.current)
    .filter((entry) => only === null || entry.documentId === only)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, MAX_SYSTEMS);
  const visible = await visibleSystems(candidates, { mayRead, prepare });
  if (only !== null && only !== BASE_SYSTEM && !visible.length)
    throw new StoreError("not-found");
  const themeOf = (entry) => {
    const member = entry.members.find((m) => m.kind === "theme");
    return member
      ? designs.entries.find((e) => e.publicationId === member.publicationId)
      : undefined;
  };
  const content =
    only === null || only === BASE_SYSTEM || visible.length
      ? await contentSubjects(tx, USAGE_KINDS)
      : { subjects: [], truncated: new Set() };
  const themes = visible.map(themeOf).filter(Boolean);
  const loaded = await followerIndex(tx, designs, {
    readable: async ({ publicationId }) => mayRead(publicationId),
    subjects: [
      ...themes.map((t) => ({ kind: "theme", data: t.manifest })),
      ...content.subjects.map((s) => ({ kind: s.kind, data: s.data })),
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
  const uses = await countUses({
    designs,
    loaded,
    content,
    wanted: new Set([
      ...visible.map((e) => e.documentId),
      ...(only === null || only === BASE_SYSTEM ? [BASE_SYSTEM] : []),
    ]),
    readsContent,
    prepare: (subjects) => prepare(subjects.map((s) => s.documentId)),
  });
  const out = [];
  for (const entry of visible) {
    const theme = entry.members.find((m) => m.kind === "theme");
    const placed = await place(entry);
    const system = {
      id: entry.documentId,
      name: entry.name,
      label: entry.manifest.label ?? humanName(entry.name),
      description: systemDescription(entry.manifest, themeOf(entry)?.manifest),
      version: entry.version,
      publicationId: entry.publicationId,
      ...placed,
      isDefault: !!theme && theme.documentId === defaultThemeId,
      members: membersInOrder(entry.members).map((m) => ({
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
      slideLayouts: entry.members
        .filter((m) => m.kind === "story-template")
        .map((m) =>
          designs.entries.find((e) => e.publicationId === m.publicationId),
        )
        .reduce(
          (sum, e) =>
            sum +
            (e?.manifest?.layouts && typeof e.manifest.layouts === "object"
              ? Object.keys(e.manifest.layouts).length
              : 0),
          0,
        ),
    };
    out.push({
      system,
      effective: await effectiveOf(entry),
      usage: {
        ...usageSummary(uses.of(entry.documentId), entry.version),
        complete: uses.complete,
      },
    });
  }
  if (only === null || only === BASE_SYSTEM)
    out.push({
      system: baseSystem(defaultThemeId === null),
      effective: mergeThemeLayers([]),
      usage: {
        ...usageSummary(uses.of(BASE_SYSTEM), SHIPPED_BASE.version),
        complete: uses.complete,
      },
    });
  return out.sort(
    (a, b) =>
      Number(b.system.official) - Number(a.system.official) ||
      Number(b.system.isDefault) - Number(a.system.isDefault) ||
      a.system.label.localeCompare(b.system.label),
  );
}

/**
 * The `candidates` (package entries) whose current publication `mayRead` allows, in order. Their
 * records are first read in one set (`prepare`); a set read past the read budget only leaves
 * each decision to read its own, as before (the budget is counted by the server, never by a
 * failed statement, so the transaction goes on). Any other failure is thrown: a failed
 * statement has aborted the transaction, and every decision after it would fail on that instead.
 */
export async function visibleSystems(candidates, { mayRead, prepare }) {
  if (candidates.length)
    try {
      await prepare(candidates.map((entry) => entry.documentId));
    } catch (error) {
      if (!overBudget(error)) throw error;
    }
  const visible = [];
  for (const entry of candidates)
    if (await mayRead(entry.publicationId)) visible.push(entry);
  return visible;
}

/**
 * The readable content drawn with each wanted system: a subject counts for the package version
 * its design resolved through, else for the package version that froze its theme, else for base
 * when it resolved to base. At most `MAX_USAGE_CHECKS` documents are authorized; past that, or
 * past the read budget, the counts are partial and `complete` is false. The subjects to
 * authorize go to `prepare(subjects)` once, before the first `readsContent`, so the caller can
 * read their records in one set; one past the read budget leaves each `readsContent` to read
 * its own, as before, and any other failure is thrown. `resolve` is `resolveSubject`; a unit test passes a stub.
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
  const byPublication = new Map(
    designs.packages.map((entry) => [entry.publicationId, entry]),
  );
  const freezing = new Map();
  for (const entry of designs.packages)
    for (const m of entry.members)
      if (m.kind === "theme" && !freezing.has(m.publicationId))
        freezing.set(m.publicationId, entry);
  const found = new Map();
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
      const entry =
        byPublication.get(resolution.package?.publicationId) ??
        freezing.get(resolution.theme?.publicationId);
      const use = entry
        ? { id: entry.documentId, version: entry.version }
        : resolution.theme?.name === BASE_THEME &&
            !resolution.theme?.publicationId
          ? { id: BASE_SYSTEM, version: SHIPPED_BASE.version }
          : null;
      if (!use || !wanted.has(use.id)) continue;
      if (checks.length >= MAX_USAGE_CHECKS) {
        complete = false;
        break;
      }
      checks.push({ subject, use });
    }
    // A set read past the budget leaves each decision to read its own, as before.
    if (checks.length)
      try {
        await prepare(checks.map((c) => c.subject));
      } catch (error) {
        if (!overBudget(error)) throw error;
      }
    for (const { subject, use } of checks) {
      if (!(await readsContent(subject))) continue;
      const list = found.get(use.id) ?? [];
      list.push({
        version: use.version,
        kind: USAGE_KIND[subject.group] ?? subject.kind,
      });
      found.set(use.id, list);
    }
  } catch (error) {
    if (!overBudget(error)) throw error;
    complete = false;
  }
  return { of: (id) => found.get(id) ?? [], complete };
}
