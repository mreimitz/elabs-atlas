/**
 * DG-604: the Colours and Type parts of one design system, as the system's Colours and Type pages
 * and the MCP read parts `colours` and `type` show them. Pure and import-only (no I/O): the caller
 * (the design system read, `design-systems.mjs`, which imports this module) passes the system's effective theme, the base
 * system's effective theme, its usage summary and, for the slide type scale, its story design's
 * `scale` and `fonts`.
 *
 * `coloursPart` answers
 *   { families: [{ id, label, count, groups: [{ id, label, rows: [ColourRow] }] }],
 *     pairs: { inks: [{ role, label, kind }], grounds: [{ role, label }],
 *              cells: [{ ink, ground, light: Measure, dark: Measure }] },
 *     base: { id, label, changed, total, unchanged: [label] } | null }
 *   ColourRow = { role, label, purpose, light: Value, dark: Value, drawnOn, contrast, usedBy,
 *                 differs }
 *   Value     = { value, hex, oklch }        (hex `#rrggbb` or null, oklch `oklch(l c h)` or null)
 *   Measure   = { ratio, passes }            (ratio rounded to 0.01, null when not measurable)
 *   contrast  = { on, kind, threshold, light: Measure, dark: Measure, level } | null
 *   usedBy    = { count, everywhere }        (assets drawn with the system whose kind draws it)
 * `typePart` answers
 *   { families: [{ role, label, family, weights: [{ weight, name, style }], embedded, system,
 *                  licence, source, downloads: [{ weight, style, url }] }],
 *     surfaces: ["slides", "documents", "diagrams"],
 *     scale: [{ id, label, surface, size, leading, unit, weight, family }] }
 *
 * Measurement is `measureContrast` (src/spec/colour-contrast.mjs) over the same pairs
 * (`CONTRAST_PAIRS`) the Health block counts, after one change: a role written as
 * `var(--token)` is read through the scheme's own tokens first, because that is the colour the
 * content draws. A colour that still cannot be read (a `color-mix`, a translucent ground) has a
 * null ratio, never a guess.
 */
import {
  CONTRAST_PAIRS,
  CONTRAST_THRESHOLD,
  contrastRatio,
  parseColour,
} from "../../src/spec/colour-contrast.mjs";
import { SCHEMES, SHIPPED_BASE } from "../../src/spec/theme-resolution.mjs";
import { COLOUR_GROUPS } from "../../src/themes/extension-defaults.mjs";
import { LEADING, TITLE_LEADING } from "./story-look.mjs";
import {
  firstFamily,
  hexOf,
  roleGroup,
  roleLabel,
} from "./design-system-roles.mjs";

/** The role families, in page order; `brand` is the palette every surface draws from. */
export const COLOUR_FAMILIES = Object.freeze([
  { id: "brand", label: "All" },
  { id: "slide", label: "Slides" },
  { id: "document", label: "Docs" },
  { id: "diagram", label: "Diagrams" },
  { id: "illustration", label: "Illustrations" },
]);

/** The role groups inside a family, in page order (`roleGroup`). */
const GROUPS = Object.freeze([
  ["surfaces", "Surfaces"],
  ["text", "Text"],
  ["accents", "Accents"],
  ["status", "Status"],
  ["other", "Other"],
]);

/** Brand role names as the prototype words them; any other role takes `roleLabel`. */
const BRAND_LABEL = Object.freeze({
  "brand.surface": "Surface",
  "brand.surface-alt": "Surface, quiet",
  "brand.surface-dark": "Surface, dark",
  "brand.surface-dark-deep": "Surface, deep",
  "brand.ink": "Ink",
  "brand.ink-strong": "Ink, strong",
  "brand.ink-inverse": "Ink on dark",
  "brand.accent-strong": "Accent, strong",
  "brand.accent-2": "Second accent",
  "brand.accent-2-ink": "Second accent text",
  "brand.link-visited": "Link, visited",
});

/** What each brand role is for, one short line. */
const PURPOSE = Object.freeze({
  "brand.surface": "Pages and slide backgrounds",
  "brand.surface-alt": "Bands, table stripes, diagram ground",
  "brand.surface-dark": "Cover and section slides",
  "brand.surface-dark-deep": "The deepest dark ground",
  "brand.ink": "Body text",
  "brand.ink-strong": "Headings",
  "brand.ink-inverse": "Text on dark grounds",
  "brand.muted": "Captions and footers",
  "brand.accent": "Rules, bullets, the one highlight",
  "brand.accent-strong": "Accent text and diagram heroes",
  "brand.accent-2": "A second accent for graphics",
  "brand.accent-2-ink": "Text in the second accent",
  "brand.highlight": "Marks on dark grounds",
  "brand.contrast": "Graphics that must stand apart",
  "brand.rule": "Hairlines and borders",
  "brand.link": "Links",
  "brand.link-visited": "Visited links",
});

/** The asset kind (`usageSummary` `byKind`) that draws each role family. */
const FAMILY_KIND = Object.freeze({
  slide: "story",
  document: "document",
  diagram: "diagram",
  illustration: "illustration",
});

/** The contrast-pairs matrix: text and graphic colours down, grounds across. */
const MATRIX_INKS = Object.freeze([
  ["brand.ink", "Ink", "text"],
  ["brand.ink-strong", "Ink, strong", "text"],
  ["brand.muted", "Muted", "text"],
  ["brand.accent", "Accent", "graphic"],
  ["brand.accent-2", "Second", "graphic"],
  ["brand.highlight", "Highlight", "graphic"],
]);
const MATRIX_GROUNDS = Object.freeze([
  ["brand.surface", "Surface"],
  ["brand.surface-alt", "Quiet"],
  ["brand.surface-dark", "Dark"],
]);

/** The most `var()` steps a role value follows through the tokens. */
const MAX_TOKEN_DEPTH = 4;
const TOKEN = /^var\(\s*(--[A-Za-z0-9-]+)\s*(?:,[^()]*)?\)$/;

/** A role value with `var(--token)` read through `tokens` (bounded); anything else as given. */
export function resolveColour(value, tokens = {}) {
  let current = typeof value === "string" ? value.trim() : null;
  for (let depth = 0; current && depth < MAX_TOKEN_DEPTH; depth += 1) {
    const match = TOKEN.exec(current);
    if (!match) return current;
    const next = tokens[match[1]];
    if (typeof next !== "string") return current;
    current = next.trim();
  }
  return current;
}

const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fixed = (n, digits) => Number(n.toFixed(digits));

/** An opaque colour as `oklch(L C H)` (L 0 to 1, three decimals); null for anything else. */
export function oklchOf(text) {
  const parsed = parseColour(text);
  if (!parsed || parsed.alpha < 1) return null;
  const [r, g, b] = [parsed.r, parsed.g, parsed.b].map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const H = C < 0.0005 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return `oklch(${fixed(L, 3)} ${fixed(C < 0.0005 ? 0 : C, 3)} ${fixed(H, 1)})`;
}

/** One role value of one scheme: as authored, and as HEX and OKLCH when it is an opaque colour. */
function valueOf(effective, scheme, role) {
  const roles = effective?.[scheme]?.roles ?? {};
  const other = scheme === "light" ? "dark" : "light";
  const authored = roles[role] ?? effective?.[other]?.roles?.[role] ?? null;
  const read = resolveColour(authored, effective?.[scheme]?.tokens ?? {});
  const hex = read === null ? "" : hexOf(read);
  return {
    value: authored,
    hex: /^#[0-9a-f]{6}$/.test(hex) ? hex : null,
    oklch: read === null ? null : oklchOf(read),
  };
}

/** One ink on one ground of one scheme, read through the tokens. */
function measure(effective, scheme, ink, ground, threshold) {
  const roles = effective?.[scheme]?.roles ?? {};
  const tokens = effective?.[scheme]?.tokens ?? {};
  const measured = contrastRatio(
    resolveColour(roles[ink], tokens),
    resolveColour(roles[ground], tokens),
  );
  return {
    ratio: measured === null ? null : Math.round(measured * 100) / 100,
    passes: measured === null ? null : measured >= threshold,
  };
}

/** The WCAG level a pair reaches in its worse scheme: AAA, AA, graphics, or null. */
function levelOf(kind, light, dark) {
  const ratios = [light.ratio, dark.ratio].filter((r) => r !== null);
  if (!ratios.length) return null;
  const worst = Math.min(...ratios);
  if (kind === "graphic") return worst >= 3 ? "graphics" : null;
  if (kind === "large") return worst >= 4.5 ? "AAA" : worst >= 3 ? "AA" : null;
  return worst >= 7 ? "AAA" : worst >= 4.5 ? "AA" : null;
}

/** The family's kinds a role reaches through the defaults (`slide.surface` → `brand.surface`). */
function drawingKinds(base) {
  const kinds = new Map();
  const add = (role, kind) => {
    const set = kinds.get(role) ?? new Set();
    set.add(kind);
    kinds.set(role, set);
  };
  for (const group of COLOUR_GROUPS) {
    const kind = FAMILY_KIND[group];
    if (!kind) continue;
    for (const role of Object.keys(base.defaults[group] ?? {})) {
      let key = `${group}.${role}`;
      add(key, kind);
      for (let depth = 0; depth < MAX_TOKEN_DEPTH; depth += 1) {
        const [g, r] = key.split(".");
        const next = base.defaults[g]?.[r];
        if (typeof next !== "string" || next.startsWith("--")) break;
        key = next;
        add(key, kind);
      }
    }
  }
  return kinds;
}

/** Roles every surface paints, whatever the content: they are used "everywhere". */
const EVERYWHERE = new Set(["brand.surface", "brand.ink", "brand.ink-strong"]);

const sameValue = (a, b) =>
  a === b ||
  (a !== null &&
    b !== null &&
    hexOf(a) !== "" &&
    hexOf(a) === hexOf(b) &&
    /^#[0-9a-f]{6}$/.test(hexOf(a)));

const roleTitle = (role) => BRAND_LABEL[role] ?? roleLabel(role);

/**
 * The Colours part. `effective` is the system's effective theme, `baseEffective` the base
 * system's (`mergeThemeLayers([])`, or null for the base system itself), `usage` its
 * `usageSummary` (only `total` and `byKind` are read), `baseLabel` the base system's name. DG-625:
 * a null `usage` is a read that did not count, so every role's `usedBy.count` is null.
 */
export function coloursPart({
  effective,
  baseEffective = null,
  usage = { total: 0, byKind: [] },
  baseLabel = "Base",
  base = SHIPPED_BASE,
}) {
  const pairOf = new Map();
  for (const pair of CONTRAST_PAIRS)
    if (!pairOf.has(pair.role)) pairOf.set(pair.role, pair);
  const kinds = drawingKinds(base);
  const byKind = new Map((usage?.byKind ?? []).map((k) => [k.kind, k.count]));
  const total = usage?.total ?? 0;
  const roles = [
    ...new Set([
      ...Object.keys(effective?.light?.roles ?? {}),
      ...Object.keys(effective?.dark?.roles ?? {}),
    ]),
  ];
  const differs = (role) =>
    baseEffective !== null &&
    SCHEMES.some(
      (scheme) =>
        !sameValue(
          resolveColour(
            effective?.[scheme]?.roles?.[role] ?? null,
            effective?.[scheme]?.tokens ?? {},
          ),
          resolveColour(
            baseEffective?.[scheme]?.roles?.[role] ?? null,
            baseEffective?.[scheme]?.tokens ?? {},
          ),
        ),
    );
  const rowOf = (role) => {
    const pair = pairOf.get(role);
    let contrast = null;
    if (pair) {
      const threshold = CONTRAST_THRESHOLD[pair.kind];
      const light = measure(effective, "light", role, pair.on, threshold);
      const dark = measure(effective, "dark", role, pair.on, threshold);
      contrast = {
        on: pair.on,
        kind: pair.kind,
        threshold,
        light,
        dark,
        level: levelOf(pair.kind, light, dark),
      };
    }
    const reach = kinds.get(role) ?? new Set();
    const count = [...reach].reduce((sum, k) => sum + (byKind.get(k) ?? 0), 0);
    return {
      role,
      label: roleTitle(role),
      purpose: PURPOSE[role] ?? null,
      light: valueOf(effective, "light", role),
      dark: valueOf(effective, "dark", role),
      drawnOn: pair ? pair.on : null,
      contrast,
      usedBy: {
        count:
          usage === null
            ? null
            : EVERYWHERE.has(role)
              ? total
              : Math.min(count, total),
        everywhere: EVERYWHERE.has(role),
      },
      differs: differs(role),
    };
  };
  const families = COLOUR_FAMILIES.map(({ id, label }) => {
    const rows = roles.filter((r) => r.startsWith(`${id}.`)).map(rowOf);
    return {
      id,
      label,
      count: rows.length,
      groups: GROUPS.map(([group, groupLabel]) => ({
        id: group,
        label: groupLabel,
        rows: rows.filter((row) => roleGroup(row.role) === group),
      })).filter((g) => g.rows.length > 0),
    };
  }).filter((family) => family.count > 0);

  const inks = MATRIX_INKS.filter(([role]) => roles.includes(role));
  const grounds = MATRIX_GROUNDS.filter(([role]) => roles.includes(role));
  const pairs = {
    inks: inks.map(([role, label, kind]) => ({ role, label, kind })),
    grounds: grounds.map(([role, label]) => ({ role, label })),
    cells: inks.flatMap(([ink, , kind]) =>
      grounds.map(([ground]) => ({
        ink,
        ground,
        light: measure(
          effective,
          "light",
          ink,
          ground,
          CONTRAST_THRESHOLD[kind],
        ),
        dark: measure(effective, "dark", ink, ground, CONTRAST_THRESHOLD[kind]),
      })),
    ),
  };

  const brand = families.find((f) => f.id === "brand");
  const brandRows = brand ? brand.groups.flatMap((g) => g.rows) : [];
  return {
    families,
    pairs,
    base:
      baseEffective === null
        ? null
        : {
            id: "base",
            label: baseLabel,
            changed: brandRows.filter((row) => row.differs).length,
            total: brandRows.length,
            unchanged: brandRows
              .filter((row) => !row.differs)
              .map((row) => row.label),
          },
  };
}

// ── Type ────────────────────────────────────────────────────────────────────────────────────

/** Weight names, as type specimens word them. */
const WEIGHT_NAME = Object.freeze({
  100: "Thin",
  200: "ExtraLight",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "SemiBold",
  700: "Bold",
  800: "ExtraBold",
  900: "Black",
});

const SYSTEM_FAMILIES = new Set([
  "system-ui",
  "-apple-system",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "sans-serif",
  "serif",
  "monospace",
]);

/**
 * The document type steps: the whitepaper family's print sizes (points), from
 * src/managed/document-export/designs/whitepaper.css. Document families are fixed code layouts, so
 * their sizes are code, not design data; a test reads the stylesheet and holds the two equal.
 */
export const DOCUMENT_TYPE_STEPS = Object.freeze([
  {
    id: "document-title",
    label: "Document title",
    size: 34,
    ratio: 1.08,
    weight: 700,
    role: "heading",
  },
  {
    id: "document-heading-1",
    label: "Heading 1",
    size: 16,
    ratio: 1.2,
    weight: 700,
    role: "heading",
  },
  {
    id: "document-heading-2",
    label: "Heading 2",
    size: 11,
    ratio: 1.3,
    weight: 700,
    role: "heading",
  },
  {
    id: "document-body",
    label: "Body",
    size: 10,
    ratio: 1.4,
    weight: 400,
    role: "body",
  },
]);

/**
 * The diagram type steps (px): the tree family's text (`TREE_TEXT`,
 * src/layout/families/tree-model.ts, components-tokens `text-caption`); a test holds them equal.
 */
export const DIAGRAM_TYPE_STEPS = Object.freeze([
  {
    id: "diagram-label",
    label: "Diagram label",
    size: 13,
    leading: 18,
    weight: 500,
    role: "body",
  },
  {
    id: "diagram-text",
    label: "Diagram text",
    size: 12,
    leading: 16,
    weight: 400,
    role: "body",
  },
]);

/**
 * The slide steps a story design's `scale` names, with their label and leading. `display` is the
 * cover and divider title and leads like a title, as `subtitle` does (`story-look.mjs` leads title
 * and subtitle with `TITLE_LEADING`); `card-title` is the presenter and attribution
 * step and leads like slide text (`story-look.mjs`, `REGION_SCALE` and `regionStep`).
 */
export const SLIDE_STEPS = Object.freeze([
  ["display", "Slide display", TITLE_LEADING, "bold", "heading"],
  ["title", "Slide title", TITLE_LEADING, "bold", "heading"],
  ["subtitle", "Slide subtitle", TITLE_LEADING, "bold", "heading"],
  ["lead", "Slide lead", LEADING.slide, "regular", "body"],
  ["card-title", "Slide card title", LEADING.slide, "regular", "body"],
  ["body", "Slide body", LEADING.slide, "regular", "body"],
  ["small", "Slide small", LEADING.slide, "regular", "body"],
]);
export const SLIDE_WEIGHT = Object.freeze({ bold: 600, regular: 400 });

const weightOf = (value, fallback) =>
  Number.isInteger(value) && value >= 100 && value <= 900 ? value : fallback;

/**
 * The Type part. `effective` is the system's effective theme; `slides` its story design's
 * `{ scale, fonts }` (the manifest's own fields), or null when the system has none.
 */
export function typePart({ effective, slides = null }) {
  const typefaces = effective?.typefaces ?? {};
  const families = [];
  for (const [role, key, label] of [
    ["heading", "display", "Headings"],
    ["body", "body", "Text"],
  ]) {
    const family = firstFamily(effective?.fonts?.[key]);
    if (!family) continue;
    const face = typefaces[family];
    const files = Array.isArray(face?.files) ? face.files : [];
    const seen = new Set();
    const weights = [];
    const downloads = [];
    for (const file of files) {
      if (!Number.isInteger(file?.weight)) continue;
      const style = file.style === "italic" ? "italic" : "normal";
      const id = `${file.weight}:${style}`;
      if (seen.has(id)) continue;
      seen.add(id);
      weights.push({
        weight: file.weight,
        name: WEIGHT_NAME[file.weight] ?? String(file.weight),
        style,
      });
      if (
        typeof file.file === "string" &&
        /^sha256:[0-9a-f]{64}$/.test(file.file)
      )
        downloads.push({
          weight: file.weight,
          style,
          url: `/api/v1/theme-fonts?font=${file.file}`,
        });
    }
    weights.sort((a, b) => a.weight - b.weight || (a.style < b.style ? -1 : 1));
    families.push({
      role,
      label,
      family,
      weights,
      embedded: files.length > 0,
      system: SYSTEM_FAMILIES.has(family),
      licence: typeof face?.licence === "string" ? face.licence : null,
      source: typeof face?.source === "string" ? face.source : null,
      downloads,
    });
  }
  const familyOf = (role) =>
    families.find((f) => f.role === role)?.family ??
    families[0]?.family ??
    null;
  const scale = [];
  const steps =
    slides?.scale && typeof slides.scale === "object" ? slides.scale : {};
  const named = slides?.fonts?.weights ?? {};
  for (const [id, label, ratio, weightName, role] of SLIDE_STEPS) {
    const size = steps[id];
    if (!Number.isInteger(size)) continue;
    scale.push({
      id: `slide-${id}`,
      label,
      surface: "slides",
      size,
      leading: Math.round(size * ratio),
      unit: "px",
      weight: weightOf(named[weightName], SLIDE_WEIGHT[weightName]),
      family: familyOf(role),
    });
  }
  for (const step of DOCUMENT_TYPE_STEPS)
    scale.push({
      id: step.id,
      label: step.label,
      surface: "documents",
      size: step.size,
      leading: Math.round(step.size * step.ratio),
      unit: "pt",
      weight: step.weight,
      family: familyOf(step.role),
    });
  for (const step of DIAGRAM_TYPE_STEPS)
    scale.push({
      id: step.id,
      label: step.label,
      surface: "diagrams",
      size: step.size,
      leading: step.leading,
      unit: "px",
      weight: step.weight,
      family: familyOf(step.role),
    });
  return { families, surfaces: ["slides", "documents", "diagrams"], scale };
}
