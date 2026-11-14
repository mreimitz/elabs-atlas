/**
 * DG-228 D2: `from: outline`. A brand template's kind lists the layouts a new story of that kind
 * starts with (`kinds.<id>.outline`); this builds the story from it: a linear story whose
 * scenes are all slides, one per outlined layout, in one default route that visits every slide.
 *
 * Pure and React free. It reads only the template's own manifest (kinds and layouts, by their
 * names), so no company, colour or layout name is known here: which regions a slide needs comes
 * from the layout (its `required` regions, the title, the cover's subtitle, and the layout's
 * main region written unnamed, as the starters do). Every value is a `{{placeholder}}` to be
 * filled later; the story-level ones are `title`, `promise`, `audience` and the kind's required
 * front-matter fields.
 */
import { parse } from "yaml";

export interface OutlineRegion {
  type?: string;
  required?: boolean;
  min?: number;
}
export interface OutlineLayout {
  main?: string | null;
  regions: Record<string, OutlineRegion>;
}
export interface OutlineKind {
  description?: string;
  fields?: readonly string[];
  /** The layout of a slide that names none. */
  defaultLayout?: string;
  outline?: readonly string[];
}
/** The part of a brand template manifest the outline reads. */
export interface OutlineBrand {
  template: string;
  kinds: Record<string, OutlineKind>;
  layouts: Record<string, OutlineLayout>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The brand's kinds and layouts from its manifest text; null when it is not a usable manifest. */
export function readOutlineBrand(text: string): OutlineBrand | null {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || typeof raw.template !== "string") return null;
  if (!isRecord(raw.kinds) || !isRecord(raw.layouts)) return null;
  return {
    template: raw.template,
    kinds: raw.kinds as Record<string, OutlineKind>,
    layouts: raw.layouts as Record<string, OutlineLayout>,
  };
}

/** The kinds of the brand that have an outline, in manifest order. */
export function outlineKinds(
  brand: OutlineBrand,
): { id: string; description: string }[] {
  return Object.entries(brand.kinds)
    .filter(([, kind]) => (kind.outline?.length ?? 0) > 0)
    .map(([id, kind]) => ({ id, description: kind.description ?? "" }));
}

const slot = (name: string, body: string) => `::slot{name=${name}}\n${body}`;

function slideText(
  layoutId: string,
  layout: OutlineLayout,
  position: number,
  first: boolean,
): string {
  const key = (region: string) =>
    first && region === "title"
      ? "title"
      : first && region === "subtitle"
        ? "promise"
        : `slide-${position}-${region}`;
  const lines: string[] = [];
  const regions = layout.regions ?? {};
  const body = (name: string, region: OutlineRegion): string => {
    if (region.type === "list")
      return Array.from(
        { length: Math.max(region.min ?? 1, 1) },
        (_, index) => `- {{${key(name)}-${index + 1}}}`,
      ).join("\n");
    return `{{${key(name)}}}`;
  };
  if (regions.title) lines.push(`# {{${key("title")}}}`);
  if (regions.subtitle && first) lines.push(`## {{${key("subtitle")}}}`);
  const main = layout.main ?? null;
  const mainRegion = main ? regions[main] : undefined;
  if (main && mainRegion && (mainRegion.required || main !== "title"))
    lines.push(body(main, mainRegion));
  for (const [name, region] of Object.entries(regions)) {
    if (name === "title" || name === "subtitle" || name === main) continue;
    if (region.type === "image" || !region.required) continue;
    lines.push(slot(name, body(name, region)));
  }
  return `--- {#s-${layoutId}-${position} layout=${layoutId}}\n${lines.join("\n")}\n`;
}

/**
 * The text of a new linear story of `kindId`, or null when the brand has no such kind, no
 * outline, or an outlined layout it does not define. Placeholders are left for the person.
 */
export function buildOutlineStory(
  brand: OutlineBrand,
  kindId: string,
): string | null {
  const kind = brand.kinds[kindId];
  const outline = kind?.outline ?? [];
  if (!kind || outline.length === 0) return null;
  const slides: string[] = [];
  const ids: string[] = [];
  for (const [index, layoutId] of outline.entries()) {
    const layout = brand.layouts[layoutId];
    if (!layout) return null;
    slides.push(slideText(layoutId, layout, index + 1, index === 0));
    ids.push(`s-${layoutId}-${index + 1}`);
  }
  const front = [
    "---",
    `kind: ${kindId}`,
    `template: ${brand.template}`,
    'title: "{{title}}"',
    ...(kind.fields ?? [])
      .filter((field) => field !== "title")
      .map((field) => `${field}: "{{${field}}}"`),
    "story:",
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    '      audience: "{{audience}}"',
    "      default: true",
    `      stops: [${ids.join(", ")}]`,
    "---",
    "",
  ];
  return `${front.join("\n")}\n${slides.join("\n")}`;
}
