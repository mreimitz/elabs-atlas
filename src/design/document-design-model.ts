/**
 * DG-328: what a document design's editor changes, kept as one flat map of setting to value so a
 * draft is a diff of strings: Undo, Discard draft, the propose list and the conflict compare all
 * work on the same rows. The keys follow schema/document-design.v1.json:
 *
 * - `family`: `plain` or `whitepaper` (the fixed list).
 * - `colour:<role id>`: `overrides.brand` (`brand.accent`) or `overrides.document` roles, a hex.
 * - `font:display`, `font:body`: `overrides.fonts`.
 * - `logo:primary`: `overrides.logos.primary`, an artwork name.
 * - `zone:<id>`: the zone's `rect`, `x,y,w,h` in shares of the page. The rect places a picture by
 *   its centre (`x + w/2`, `y + h/2`) at width `w`; the picture keeps its own proportions, so `h`
 *   only moves the centre (src/managed/document-export/designs/zones.ts). `x` and `y` go down to
 *   -1 and the centre may sit half a page past an edge (art that bleeds off the page).
 *
 * A key that is absent is inherited: the document design writes nothing and the theme decides.
 * How a key is written into a draft's text: `document-design-text.mjs`.
 */
import type { DocumentLook, DocumentZoneLook } from "./design-fixtures";
import {
  clampZoneRect,
  formatRect,
  parseRect,
} from "./document-design-text.mjs";

export { formatRect, parseRect };

export type DocumentValues = Record<string, string>;

export const DOCUMENT_FAMILIES = [
  {
    id: "basic",
    label: "Basic",
    text: "Text begins on the first page, with running artwork and no separate cover.",
  },
  {
    id: "plain",
    label: "Plain",
    text: "Title on the cover, one column of text.",
  },
  {
    id: "whitepaper",
    label: "Whitepaper",
    text: "A kicker above the title, numbered headings, wider margins.",
  },
] as const;

/** The colours a document design may set (schema `overrides.brand`), and what they colour. */
export const DOCUMENT_COLOURS = [
  { id: "brand.surface", label: "Page", hint: "The page behind the text" },
  {
    id: "brand.ink-strong",
    label: "Headings",
    hint: "Section headings and the Whitepaper title",
  },
  {
    id: "brand.ink",
    label: "Text",
    hint: "Body text and the Plain cover title",
  },
  { id: "brand.accent", label: "Accent", hint: "Rules, bullets, the band" },
] as const;

export const DOCUMENT_FONTS = [
  { id: "display", label: "Headings font", hint: "Titles and headings" },
  { id: "body", label: "Text font", hint: "Body text and captions" },
] as const;

/** The read-only notice's sentence, as the screen and its loading state both draw it. */
export const documentReadOnlyText = (phone: boolean): string =>
  phone
    ? "Published versions are read-only. To change a setting, start a draft on a larger screen."
    : "Published versions are read-only. To change a setting, choose New draft in Document designs.";

/** The families' hint, and the settings' closing line: on the screen and in its loading state. */
export const DOCUMENT_FAMILY_HINT =
  "The families are fixed; a new one needs a release.";
export const documentSettingsNote = (themeLabel: string): string =>
  `Colours, fonts and the logo come from the ${themeLabel} theme unless this design sets them. Page layouts follow in a later release.`;

export interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const colourKey = (role: string) => `colour:${role}`;
export const fontKey = (slot: string) => `font:${slot}`;
export const zoneKey = (id: string) => `zone:${id}`;
export const LOGO_KEY = "logo:primary";

/** A centre to 6 decimals, as the paged view rounds it (zones.ts `round6`). */
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/**
 * Where the paged view puts a picture placed by `rect` (zones.ts `zonePlacement`): its centre,
 * and its width, at least 5% of the page.
 */
export function rectPlacement(rect: ZoneRect): {
  x: number;
  y: number;
  size: number;
} {
  return {
    x: round6(rect.x + rect.w / 2),
    y: round6(rect.y + rect.h / 2),
    size: Math.min(1, Math.max(0.05, rect.w)),
  };
}

/** The pieces an editor moves: art and the logo, on the pages the design lists. */
export function placeableZones(look: DocumentLook): DocumentZoneLook[] {
  return look.zones.filter(
    (zone) => zone.content === "art" || zone.content === "logo",
  );
}

/** What the published version writes, as the flat map. */
export function baselineValues(
  look: DocumentLook,
  overrides: DocumentOverrides | undefined,
): DocumentValues {
  const values: DocumentValues = { family: look.family };
  for (const [role, value] of Object.entries(overrides?.colours ?? {}))
    values[colourKey(role)] = value;
  for (const [slot, value] of Object.entries(overrides?.fonts ?? {}))
    values[fontKey(slot)] = value;
  if (overrides?.logo) values[LOGO_KEY] = overrides.logo;
  for (const zone of look.zones)
    if (zone.rect) values[zoneKey(zone.id)] = formatRect(zone.rect);
  return values;
}

/** What a document design's `overrides` hold, in the editor's terms (schema `overrides`). */
export interface DocumentOverrides {
  colours?: Readonly<Record<string, string>>;
  fonts?: Readonly<{ display?: string; body?: string }>;
  /** The primary logo, an artwork name. */
  logo?: string;
  /** The inverse logo, an artwork name (the Form does not set it; its text does). */
  inverseLogo?: string;
}

/** The look the draft draws: the family and the places the draft gave the zones. */
export function lookOf(
  look: DocumentLook,
  values: DocumentValues,
): DocumentLook {
  return {
    ...look,
    family: values.family ?? look.family,
    zones: look.zones.map((zone) => {
      const rect = parseRect(values[zoneKey(zone.id)]);
      return rect ? { ...zone, rect } : zone;
    }),
  };
}

export const ZONE_LABELS: Readonly<Record<string, string>> = {
  "cover-art": "Cover art",
  "chapter-art": "Page art",
  "cover-logo": "Logo",
};

export function zoneLabel(zone: Pick<DocumentZoneLook, "id">): string {
  return (
    ZONE_LABELS[zone.id] ??
    zone.id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())
  );
}

export function settingLabel(key: string): string {
  if (key === "family") return "Family";
  if (key === LOGO_KEY) return "Logo";
  if (key.startsWith("colour:")) {
    const role = DOCUMENT_COLOURS.find((c) => key === colourKey(c.id));
    return `${role?.label ?? key.slice(7)} colour`;
  }
  if (key.startsWith("font:"))
    return DOCUMENT_FONTS.find((f) => key === fontKey(f.id))?.label ?? "Font";
  if (key.startsWith("zone:"))
    return `${zoneLabel({ id: key.slice(5) })} position`;
  return key;
}

/** A value as the propose list and the compare say it. */
export function shownValue(key: string, value: string | undefined): string {
  if (value === undefined) return "Inherited from the theme";
  if (key === "family")
    return DOCUMENT_FAMILIES.find((f) => f.id === value)?.label ?? value;
  const rect = key.startsWith("zone:") ? parseRect(value) : null;
  if (rect)
    return `${Math.round(rect.x * 100)}% across, ${Math.round(rect.y * 100)}% down, ${Math.round(rect.w * 100)}% wide`;
  return value;
}

/** Every key the two maps disagree on, in a stable order (the settings' own order). */
export function changedKeys(
  baseline: DocumentValues,
  values: DocumentValues,
): string[] {
  const keys = new Set([...Object.keys(baseline), ...Object.keys(values)]);
  const order = (key: string) =>
    key === "family"
      ? 0
      : key.startsWith("colour:")
        ? 1
        : key.startsWith("font:")
          ? 2
          : key === LOGO_KEY
            ? 3
            : 4;
  return [...keys]
    .filter((key) => baseline[key] !== values[key])
    .sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

/**
 * A rectangle kept to what the server accepts and the page draws: `w` from 5% and `h` from 2% of
 * the page to 1, the centre at most half a page past an edge (`x`, `y` never below -1), already at
 * the 4 decimals the draft's text holds (`clampZoneRect`).
 */
export function clampRect(rect: ZoneRect): ZoneRect {
  return clampZoneRect(rect);
}

/** Where an anchored zone sits when the page has not measured it yet: a guess from its anchor. */
export function anchoredRect(zone: DocumentZoneLook): ZoneRect {
  const w = zone.size ?? (zone.content === "logo" ? 0.2 : 0.5);
  // A square piece: its height as a share of the page's height.
  const h = w * (210 / 297);
  const at = zone.anchor ?? "top-left";
  const x = at.includes("right")
    ? 1 - w
    : at === "top" || at === "bottom"
      ? (1 - w) / 2
      : 0;
  const y = at.includes("bottom")
    ? 1 - h
    : at.includes("middle")
      ? (1 - h) / 2
      : 0;
  return { x, y, w, h };
}
