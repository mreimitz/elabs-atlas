/**
 * DG-415 (RS-36 contract A1, A3) — the theme fill names and outline values a marketecture tile or
 * region and an architecture node or zone may write, the theme role each fill paints, and the
 * refinement of a wrong `fill`/`titleFill` value's `not-in-enum` issue (the nearest name as a
 * suggestion; a literal colour told to use a fill name). React-free.
 *
 * The `zone-*` names come from the theme's own `diagram` roles (`EXTENSION_DEFAULTS`, pack data),
 * so a role added there is a fill name with no change here.
 */
import { EXTENSION_DEFAULTS } from "../../themes/extension-defaults.mjs";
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
  const role = FILL_ROLE[name];
  return role ? `--atlas-brand-${role.group}-${role.role}` : undefined;
}

/**
 * The CSS named colours, lower case: a literal where a fill name belongs. `transparent` and
 * `currentcolor` are colours too.
 */
const NAMED_COLOURS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet " +
    "brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan " +
    "darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta " +
    "darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue " +
    "darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey " +
    "dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray " +
    "green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush " +
    "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray " +
    "lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
    "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon " +
    "mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue " +
    "mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin " +
    "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen " +
    "paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple " +
    "rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna " +
    "silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle " +
    "tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor"
  ).split(" "),
);

/** A literal colour: `#…`, a colour function (`rgb(…)`, `oklch(…)`, `var(…)`, …) or a CSS colour name. */
export function isColourLiteral(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/.test(text)) return true;
  if (/^[a-z-]+\(.*\)$/.test(text)) return true;
  return NAMED_COLOURS.has(text);
}

/** The keys whose value is a fill name. */
export const FILL_KEYS: ReadonlySet<string> = new Set(["fill", "titleFill"]);

/**
 * `found` (a definition check's `not-in-enum` on a fill key) with a better message: a literal
 * colour is told to use a fill name; anything else gets the nearest name as `suggestion`.
 */
export function refineFillIssue(found: ArchIssue, value: unknown): ArchIssue {
  if (isColourLiteral(value))
    return {
      ...found,
      message: `Use a theme fill name (${FILL_NAMES.join(", ")}), not a colour.`,
    };
  if (typeof value !== "string") return found;
  const near = nearestName(value, FILL_NAMES);
  return near
    ? {
        ...found,
        message: `${found.message} Did you mean "${near}"?`,
        suggestion: near,
      }
    : found;
}
