/**
 * DG-604: the Colours and Type parts of a design system as the browser reads them (the shapes
 * `server/managed/design-system-colours-type.mjs` answers), and the pure wording the Colours and
 * Type pages and the overview's brand blocks draw. React free, so tests reach it directly.
 */

export type Scheme = "light" | "dark";

export interface ColourValue {
  /** As authored: a colour, `var(--token)` or `color-mix(...)`. */
  value: string | null;
  /** `#rrggbb`, or null when the value is no single opaque colour. */
  hex: string | null;
  /** `oklch(L C H)`, or null as for `hex`. */
  oklch: string | null;
}

export interface ContrastMeasure {
  /** Rounded to 0.01; null when it cannot be measured. */
  ratio: number | null;
  passes: boolean | null;
}

export interface ColourRow {
  role: string;
  label: string;
  purpose: string | null;
  light: ColourValue;
  dark: ColourValue;
  /** The role this one is drawn on, or null for a ground. */
  drawnOn: string | null;
  contrast: {
    on: string;
    kind: "text" | "large" | "graphic";
    threshold: number;
    light: ContrastMeasure;
    dark: ContrastMeasure;
    level: "AAA" | "AA" | "graphics" | null;
  } | null;
  /** `count` is null while the system's usage is not counted (DG-625). */
  usedBy: { count: number | null; everywhere: boolean };
  /** Whether either mode's value differs from the base system's. */
  differs: boolean;
}

export interface ColoursPart {
  families: {
    id: "brand" | "slide" | "document" | "diagram" | "illustration";
    label: string;
    count: number;
    groups: { id: string; label: string; rows: ColourRow[] }[];
  }[];
  pairs: {
    inks: { role: string; label: string; kind: "text" | "large" | "graphic" }[];
    grounds: { role: string; label: string }[];
    cells: {
      ink: string;
      ground: string;
      light: ContrastMeasure;
      dark: ContrastMeasure;
    }[];
  };
  /** Null for the base system itself. */
  base: {
    id: string;
    label: string;
    changed: number;
    total: number;
    unchanged: string[];
  } | null;
}

export type TypeSurface = "slides" | "documents" | "diagrams";

export interface TypeFamily {
  role: "heading" | "body";
  label: string;
  family: string;
  weights: { weight: number; name: string; style: "normal" | "italic" }[];
  embedded: boolean;
  /** A system font (`system-ui`, `sans-serif`): drawn by the reader's device. */
  system: boolean;
  licence: string | null;
  source: string | null;
  downloads: { weight: number; style: string; url: string }[];
}

export interface TypeStep {
  id: string;
  label: string;
  surface: TypeSurface;
  size: number;
  leading: number;
  unit: "px" | "pt";
  weight: number;
  family: string | null;
}

export interface TypePart {
  families: TypeFamily[];
  surfaces: TypeSurface[];
  scale: TypeStep[];
}

// ── Words ──────────────────────────────────────────────────────────────────────────────────

/** "10.0:1"; an unmeasurable pair reads as a dash. */
export const ratioText = (ratio: number | null): string =>
  ratio === null ? "–" : `${(Math.round(ratio * 10) / 10).toFixed(1)}:1`;

/** The short cell number of the pairs matrix: "10.0". */
export const cellText = (ratio: number | null): string =>
  ratio === null ? "–" : (Math.round(ratio * 10) / 10).toFixed(1);

/**
 * The contrast chip of one row, in the mode shown (the page shows the worse one): "10.0:1 AAA",
 * "7.5:1 graphics", a failing "2.8:1, needs 3:1", or "Background" for a ground. Null when nothing
 * can be measured, including a role that is not a ground yet has no ground to measure against.
 */
export function contrastChip(
  row: ColourRow,
  scheme: Scheme,
  isGround: boolean,
): { text: string; passes: boolean | null } | null {
  if (!row.contrast)
    return isGround ? { text: "Background", passes: null } : null;
  const measured = row.contrast[scheme];
  if (measured.ratio === null) return null;
  if (measured.passes === false)
    return {
      text: `${ratioText(measured.ratio)}, needs ${ratioText(row.contrast.threshold)}`,
      passes: false,
    };
  // The level is the server's (`levelOf`): it knows large text reaches AAA at 4.5:1, and it is
  // already the worse mode's. Never derived here; without one the chip shows the ratio alone.
  const level = row.contrast.level;
  return {
    text: level
      ? `${ratioText(measured.ratio)} ${level}`
      : ratioText(measured.ratio),
    passes: true,
  };
}

/** The used-by link text: "everywhere", "61 assets", "1 asset", "none"; null when not counted. */
export function usedByText(usedBy: ColourRow["usedBy"]): string | null {
  if (usedBy.everywhere) return "everywhere";
  if (usedBy.count === null) return null;
  if (usedBy.count === 0) return "none";
  return `${usedBy.count} ${usedBy.count === 1 ? "asset" : "assets"}`;
}

const list = (items: readonly string[]): string =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/**
 * "Where colours come from": what differs from the base system, in place of the old word
 * "Overridden". `system` is this system's label. Null for the base system.
 */
export function baseNote(
  system: string,
  base: ColoursPart["base"],
): {
  before: string;
  base: string;
  after: string;
  unchanged: string | null;
} | null {
  if (!base) return null;
  return {
    before: `${system} starts from `,
    base: base.label,
    after:
      base.changed === 0
        ? ` and changes none of its ${base.total} colours.`
        : ` and changes ${base.changed} of ${base.total} colours.`,
    unchanged:
      base.changed === 0 || base.unchanged.length === 0
        ? null
        : list(base.unchanged),
  };
}

/** The matrix cell of one ink on one ground. */
export const pairCell = (
  pairs: ColoursPart["pairs"],
  ink: string,
  ground: string,
): ColoursPart["pairs"]["cells"][number] | undefined =>
  pairs.cells.find((cell) => cell.ink === ink && cell.ground === ground);

/** "44/52 · 600"; points carry their unit: "34/37 pt · 700". */
export const stepMetrics = (step: TypeStep): string =>
  `${step.size}/${step.leading}${step.unit === "pt" ? " pt" : ""} · ${step.weight}`;

export const SURFACE_LABEL: Record<TypeSurface, string> = {
  slides: "Slides",
  documents: "Documents",
  diagrams: "Diagrams",
};

/** The scale steps of one surface, or every step for `all`. */
export const stepsFor = (
  scale: readonly TypeStep[],
  surface: TypeSurface | "all",
): TypeStep[] =>
  surface === "all"
    ? [...scale]
    : scale.filter((step) => step.surface === surface);

/** "SemiBold 600 · Bold 700"; italics are named: "Regular 400 · Italic". */
export function weightsText(weights: TypeFamily["weights"]): string {
  return weights
    .map((w) =>
      w.style === "italic"
        ? w.weight === 400
          ? "Italic"
          : `${w.name} Italic`
        : `${w.name} ${w.weight}`,
    )
    .join(" · ");
}

/** The licence line of a family. */
export function licenceText(family: TypeFamily): string {
  if (family.system) return "System font, drawn by the reader's device";
  const embedded = family.embedded
    ? "embedded in exports"
    : "not embedded; readers without it see a fallback";
  return family.licence
    ? `${family.licence}, ${embedded}`
    : `${embedded.charAt(0).toUpperCase()}${embedded.slice(1)}`;
}

/** A CSS font stack that draws `family` (quoted) and falls back to the app's own. */
export const familyStack = (family: string | null): string | undefined =>
  family ? `"${family}", system-ui, sans-serif` : undefined;

/** The sample line each scale step shows. */
export const STEP_SAMPLE: Record<string, string> = {
  "slide-title": "What changed this quarter",
  "slide-subtitle": "Business review",
  "slide-lead": "Three regions, one platform",
  "slide-body": "Three regions ran their own systems",
  "slide-small": "Source: quarterly report",
  "document-title": "The year on one platform",
  "document-heading-1": "Where we started",
  "document-heading-2": "How releases work",
  "document-body": "Three regions ran their own systems until spring.",
  "diagram-label": "Orders API",
  "diagram-text": "Takes orders from every channel",
};

/** The overview's Type caption: "Headings and text · Source Sans 3 600 / 400". */
export function typeCaption(part: TypePart): string | null {
  const heading = part.families.find((f) => f.role === "heading");
  const body = part.families.find((f) => f.role === "body");
  if (!heading && !body) return null;
  const normal = (f: TypeFamily | undefined) =>
    (f?.weights ?? []).filter((w) => w.style === "normal").map((w) => w.weight);
  const headingWeight = Math.max(...normal(heading), 0) || 600;
  const bodyWeight = normal(body).includes(400)
    ? 400
    : (normal(body)[0] ?? 400);
  if (heading && body && heading.family === body.family)
    return `Headings and text · ${heading.family} ${headingWeight} / ${bodyWeight}`;
  return [
    heading ? `Headings · ${heading.family}` : null,
    body ? `Text · ${body.family}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// ── Overview hero ──────────────────────────────────────────────────────────────────────────

export interface HeroColours {
  /** The brand ground: the system's dark surface, light mode. */
  ground: string;
  /** Text on the ground: the system's ink on dark. */
  ink: string;
  /** The dot and the large disc: the system's accent and highlight. */
  accent: string | null;
  highlight: string | null;
  /** The arc: the second accent. */
  second: string | null;
}

/**
 * The colours the overview hero is drawn in, from the Colours part: the brand ground and its ink,
 * only when both are single colours and the ink passes its measured contrast on that ground (the
 * server's `brand.ink-inverse` on `brand.surface-dark` pair). Null otherwise: the hero then draws
 * on the app's own quiet surface, so a system never makes its own title unreadable.
 */
export function heroColours(colours: ColoursPart): HeroColours | null {
  const rows = new Map(
    colours.families
      .flatMap((f) => f.groups.flatMap((g) => g.rows))
      .map((row) => [row.role, row]),
  );
  const ground = rows.get("brand.surface-dark");
  const ink = rows.get("brand.ink-inverse");
  if (!ground?.light.hex || !ink?.light.hex) return null;
  if (ink.contrast?.on !== "brand.surface-dark") return null;
  if (ink.contrast.light.passes !== true) return null;
  const hex = (role: string) => rows.get(role)?.light.hex ?? null;
  return {
    ground: ground.light.hex,
    ink: ink.light.hex,
    accent: hex("brand.accent"),
    highlight: hex("brand.highlight"),
    second: hex("brand.accent-2"),
  };
}
