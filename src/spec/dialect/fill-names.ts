/**
 * DG-415 (RS-36 contract A1, A3) — the theme fill names and outline values a marketecture tile or
 * region and an architecture node or zone may write, the theme role each fill paints, and the
 * refinement of a wrong `fill`/`titleFill` value's `not-in-enum` issue (the nearest name as a
 * suggestion; a literal colour told to use a fill name, or off brand accepted in a strict form,
 * DG-610). React-free.
 *
 * The `zone-*` names come from the theme's own `diagram` roles (`EXTENSION_DEFAULTS`, pack data),
 * so a role added there is a fill name with no change here.
 */
import { EXTENSION_DEFAULTS } from "../../themes/extension-defaults.mjs";
import {
  canonicalColour,
  COLOUR_KEYS,
  CUSTOM_COLOUR_FORMS,
  isColourLiteral,
  parseCustomColour,
  type BrandState,
} from "../brand-rules.mjs"; // DG-610
import type { ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";

/** A theme role: `--atlas-brand-<group>-<role>` (theme-css.mjs `brandProperty`). */
export interface FillRole {
  readonly group: "brand" | "diagram";
  readonly role: string;
}

/** The fixed names, in the order the schema and the docs list them. */
const FIXED: readonly (readonly [string, FillRole, string])[] = [
  ["hero", { group: "diagram", role: "hero" }, "Hero"],
  ["other", { group: "diagram", role: "other" }, "Other"],
  ["zone", { group: "diagram", role: "zone" }, "Zone"],
  ["pill", { group: "diagram", role: "pill" }, "Pill"],
  ["muted", { group: "diagram", role: "muted" }, "Muted"],
  ["accent", { group: "brand", role: "accent" }, "Accent"],
  ["highlight", { group: "brand", role: "highlight" }, "Highlight"],
  ["contrast", { group: "brand", role: "contrast" }, "Contrast"],
  ["paper", { group: "brand", role: "surface" }, "Paper"],
  ["infra", { group: "diagram", role: "infra" }, "Infrastructure"],
];

const words = (slug: string) =>
  slug
    .split("-")
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");

/** `zone-<x>`: every `zone-*` role the theme's `diagram` group defines. */
const ZONES: readonly (readonly [string, FillRole, string])[] = Object.keys(
  (EXTENSION_DEFAULTS as Record<string, Record<string, string>>).diagram ?? {},
)
  .filter((role) => role.startsWith("zone-"))
  .map((role) => [
    role,
    { group: "diagram", role },
    `${words(role.slice("zone-".length))} zone`,
  ]);

const ALL = [...FIXED, ...ZONES];

/** Every name `fill` (and `titleFill`) accepts. */
export const FILL_NAMES: readonly string[] = Object.freeze(
  ALL.map(([name]) => name),
);
export type FillName = string;

/** The theme role each fill name paints. */
export const FILL_ROLE: Readonly<Record<string, FillRole>> = Object.freeze(
  Object.fromEntries(ALL.map(([name, role]) => [name, role])),
);

/** The words a legend writes for a fill name (`Accent`, `Infrastructure`). */
export const FILL_LABEL: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(ALL.map(([name, , label]) => [name, label])),
);

/** `outline:` values. */
export const OUTLINES = ["solid", "dashed"] as const;
export type Outline = (typeof OUTLINES)[number];

/** The words a legend writes for an outline value. */
export const OUTLINE_LABEL: Readonly<Record<Outline, string>> = Object.freeze({
  solid: "Solid outline",
  dashed: "Dashed outline",
});

/** The custom property a fill name paints with (always defined: the corporate fallback or the content root). */
export function fillProperty(name: string): string | undefined {
  // DG-610: an own name only; `constructor` and `__proto__` are not fills.
  const role = Object.hasOwn(FILL_ROLE, name) ? FILL_ROLE[name] : undefined;
  return role ? `--atlas-brand-${role.group}-${role.role}` : undefined;
}

/** The keys whose value is a fill name. */
export const FILL_KEYS: ReadonlySet<string> = new Set(COLOUR_KEYS);

/**
 * DG-610: the value a box paints with: a fill name as written, or the canonical text of a custom
 * colour (never the written one). Undefined for anything else.
 */
export function readFill(value: string | undefined): string | undefined {
  if (value === undefined || Object.hasOwn(FILL_ROLE, value)) return value;
  const colour = parseCustomColour(value);
  return colour ? canonicalColour(colour) : undefined;
}

/**
 * `found` (a definition check's `not-in-enum` on a fill key) as the file's brand mode reads it
 * (DG-610). Off brand, an accepted custom colour is no issue (null), and another colour names the
 * accepted forms and the fill names. On brand, or with a `brand` line that says neither, a colour
 * is told to use a fill name and how to switch the diagram off brand. Anything else gets the
 * nearest name as `suggestion`. Without `brand` the key takes no custom colour in either mode (an
 * illustration element's own `fill`).
 */
export function refineFillIssue(
  found: ArchIssue,
  value: unknown,
  brand?: BrandState,
): ArchIssue | null {
  const names = FILL_NAMES.join(", ");
  if (brand === "off" && parseCustomColour(value)) return null;
  const forms = {
    ...found,
    message: `This is not a colour form Atlas reads. Write ${CUSTOM_COLOUR_FORMS}, or use a theme fill name (${names}).`,
  };
  if (isColourLiteral(value))
    return brand === "off"
      ? forms
      : {
          ...found,
          message: `Use a theme fill name (${names}), not a colour.${brand ? ' To allow custom colours in this diagram, write "brand: off" at its top level.' : ""}`,
        };
  const near =
    typeof value === "string" ? nearestName(value, FILL_NAMES) : undefined;
  if (near)
    return {
      ...found,
      message: `${found.message} Did you mean "${near}"?`,
      suggestion: near,
    };
  return brand === "off" ? forms : found;
}
