/**
 * DG-228 D2: the Story step of the Create dialog. The narrative starters (Linear deck,
 * Walkthrough with detours, Demo story) are `story` documents of Public › Templates, seeded by
 * the release; the design the author picks (a `story-template` document of Design › Story designs
 * since DG-323, or one left in Public › Templates) names itself in the text and supplies the
 * kinds whose outline `from: outline` builds a linear story from. DG-329: no design is ever taken
 * because it was the first one read. Creating copies a starter's
 * text (never a link) and calls the story create; its `{{placeholders}}` stay in the story and
 * are listed as information (`storyPlaceholders`), the story-level ones apart from the slides'.
 *
 * Pure over scripted data except `loadStoryStartSet`, which reads the templates folder.
 */
import { parse } from "yaml";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  buildOutlineStory,
  outlineKinds,
  readOutlineBrand,
  type OutlineBrand,
} from "../spec/story-starters/outline-story";
import {
  loadStoryDesigns,
  loadStoryStarterTemplates,
  type StoryDesignReader,
} from "./document-create-templates";
import type { DocumentTemplate } from "./document-kinds";
import { findPlaceholders, fillPlaceholder } from "./document-placeholders";
import type { ManagedFolder } from "./guards";
import { setDesignName } from "../story-player/compare/template-pin";

export type StoryStarterId =
  "linear-deck" | "walkthrough-with-detours" | "demo-story";

export interface StoryStarterEntry {
  id: StoryStarterId;
  label: string;
  caption: string;
  /** The title the release seeds the starter under in Public › Templates. */
  seededTitle: string;
}

/** The three narrative starters, in the order the chooser shows them. */
export const STORY_STARTERS: readonly StoryStarterEntry[] = Object.freeze([
  {
    id: "linear-deck",
    label: "Linear deck",
    caption: "Slide after slide in one route.",
    seededTitle: "Linear deck",
  },
  {
    id: "walkthrough-with-detours",
    label: "Walkthrough with detours",
    caption: "A diagram to talk through and one detour route.",
    seededTitle: "Walkthrough with detours",
  },
  {
    id: "demo-story",
    label: "Demo story",
    caption: "Set the scene, show a live demo with a picture to fall back on.",
    seededTitle: "Demo story",
  },
]);

/** One name as a person reads it: `customer-pitch` is "Customer pitch". */
const words = (id: string) =>
  id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " ");

export const STORY_CREATE_LABELS = {
  starters: "Story starter",
  slideKind: "Slides follow",
  slideKindHint: "The slide kind sets which slides the story starts with.",
  readingTemplates: "Reading starters…",
  readingDesigns: "Reading designs…",
  slideKindsComeWithDesign: "The slide kinds come with the design.",
  unavailable: "Not in Public › Templates yet.",
  notSeeded: "Starter unavailable",
  notInDesign: "Not in this design",
  // Why a starter cannot be drawn by the design chosen: said on the card, and if it is pressed.
  designLacksKind: (kind: string) => `This design has no ${words(kind)} kind.`,
  designLacksField: (kind: string, field: string) =>
    `This design's ${words(kind)} kind needs ${words(field).toLowerCase()}, which this starter does not have.`,
  designLacksLayout: (layout: string) =>
    `This design has no ${words(layout)} layout.`,
  movedTo: (from: string, to: string) =>
    `This design cannot draw ${from}. ${to} selected.`,
  storyLevel: "About the whole story",
  slideLevel: "In the slides and scenes",
  design: "Story design",
  placeholdersTitle: "Left to fill in",
  placeholdersHint:
    "These fields contain example prompts. Fill them in when editing your story.",
  noPlaceholders: "Nothing left to fill in.",
  submit: "Create story and open",
  failed: "Could not create the story",
  savesAs: "Saved as a story in this folder.",
  description:
    "Choose a starter, name your story, and Atlas creates it with a default route and opens it.",
  announce: (label: string) => `${label} selected.`,
} as const;

/** What one opening of the Story step reads. */
export interface StoryStartSet {
  /** Public › Templates `story` documents by starter id (absent: not seeded or unreadable). */
  templates: Partial<Record<StoryStarterId, DocumentTemplate>>;
  /** Each readable story design's kinds and layouts, by its name, for `from: outline`. */
  brands: Readonly<Record<string, OutlineBrand>>;
}

const normal = (text: string) => text.trim().toLowerCase();

/** The set from the templates read: each starter matched to its seeded title, each design by name. */
export function storyStartSet(
  stories: readonly DocumentTemplate[],
  brands: readonly DocumentTemplate[],
): StoryStartSet {
  const templates: StoryStartSet["templates"] = {};
  for (const starter of STORY_STARTERS) {
    const found = stories.find(
      (story) => normal(story.title) === normal(starter.seededTitle),
    );
    if (found) templates[starter.id] = found;
  }
  const named: Record<string, OutlineBrand> = {};
  for (const candidate of brands) {
    const brand = readOutlineBrand(candidate.text);
    // The Design area's copy comes first (`loadStoryStartSet`), and keeps the name.
    if (brand && !named[brand.template]) named[brand.template] = brand;
  }
  return { templates, brands: named };
}

/**
 * The design a new story starts from when the author has picked none: the tenant's default, else
 * the only design there is. Several without a default: none, the author picks (never the first).
 */
export function preselectedDesign(
  names: readonly string[],
  tenantDefault: string | null,
): string | null {
  if (tenantDefault && names.includes(tenantDefault)) return tenantDefault;
  return names.length === 1 ? names[0]! : null;
}

/**
 * Reads Public › Templates (the starters) and the story designs: DG-323, those of Design › Story
 * designs, where the release's brand lives, first, then any left in Public › Templates. A failed
 * read leaves its part empty (the chooser then says so).
 */
export async function loadStoryStartSet(
  client: StoryDesignReader,
  known: readonly ManagedFolder[],
): Promise<StoryStartSet> {
  const [stories, designs, brands] = await Promise.all([
    loadStoryStarterTemplates(client, known, "story").catch(
      () => [] as DocumentTemplate[],
    ),
    loadStoryDesigns(client, known).catch(() => [] as DocumentTemplate[]),
    loadStoryStarterTemplates(client, known, "story-template").catch(
      () => [] as DocumentTemplate[],
    ),
  ]);
  return storyStartSet(stories, [...designs, ...brands]);
}

/** The slide kinds `from: outline` can build from `design` (the linear deck's choice). */
export function slideKindChoices(set: StoryStartSet, design: string | null) {
  const brand = design ? set.brands[design] : undefined;
  return brand ? outlineKinds(brand) : [];
}

/**
 * What `brand` lacks to draw `text`, in words; null when it lacks nothing. The same three things
 * the story compile refuses a save for (`server/managed/story-compile.mjs`): the kind, the fields
 * that kind needs, and each slide's layout, its own or the kind's default.
 */
function designGap(brand: OutlineBrand, text: string): string | null {
  let story: ReturnType<typeof parsePresentation>;
  try {
    story = parsePresentation(text);
  } catch {
    return null;
  }
  const front = (story.frontMatter?.data ?? {}) as Record<string, unknown>;
  const kindId = typeof front.kind === "string" ? front.kind : null;
  const kind = kindId ? brand.kinds[kindId] : undefined;
  if (kindId && !kind) return STORY_CREATE_LABELS.designLacksKind(kindId);
  for (const field of kind?.fields ?? [])
    if (!(field in front))
      return STORY_CREATE_LABELS.designLacksField(kindId!, field);
  for (const slide of story.slides) {
    const named = slide.attributes.attributes.find(
      (attribute: { key: string }) => attribute.key === "layout",
    )?.value as string | undefined;
    const layout = named ?? kind?.defaultLayout ?? "title-content";
    if (!brand.layouts[layout])
      return STORY_CREATE_LABELS.designLacksLayout(layout);
  }
  return null;
}

/** Whether `id` is built `from: outline` of `design`, which then cannot lack anything for it. */
const builtFromOutline = (
  set: StoryStartSet,
  id: StoryStarterId,
  design: string | null,
) => id === "linear-deck" && slideKindChoices(set, design).length > 0;

/**
 * Why a starter cannot be chosen with `design`; null when it can. A design not read (no name, or
 * none readable by that name) is not judged here: the save still is.
 */
export function starterRefusal(
  set: StoryStartSet,
  id: StoryStarterId,
  design: string | null,
): { badge: string; reason: string } | null {
  if (builtFromOutline(set, id, design)) return null;
  const template = set.templates[id];
  if (!template)
    return {
      badge: STORY_CREATE_LABELS.notSeeded,
      reason: STORY_CREATE_LABELS.unavailable,
    };
  const brand = design ? set.brands[design] : undefined;
  const reason = brand ? designGap(brand, template.text) : null;
  return reason ? { badge: STORY_CREATE_LABELS.notInDesign, reason } : null;
}

/**
 * Whether a starter can be chosen. The linear deck is built `from: outline` where the design
 * has an outline, else it is its own template; the others are their templates, which the design
 * has to be able to draw.
 */
export function starterAvailable(
  set: StoryStartSet,
  id: StoryStarterId,
  design: string | null,
): boolean {
  return starterRefusal(set, id, design) === null;
}

/**
 * The starter in force: the person's, while `design` can draw it, else the first it can. The pick
 * is kept, so going back to a design that can draw it brings it back. None it can: the pick, and
 * `storyStartText` says why.
 */
export function starterInForce(
  set: StoryStartSet | null,
  pick: StoryStarterId,
  design: string | null,
): StoryStarterId {
  if (!set || starterAvailable(set, pick, design)) return pick;
  return (
    STORY_STARTERS.find((entry) => starterAvailable(set, entry.id, design))
      ?.id ?? pick
  );
}

/**
 * The exact text Create sends for `id` named `name`: the linear deck from the outline of
 * `slideKind` (the first kind when none is given or known) of `design`, otherwise the starter's
 * template text; `{{title}}` takes the name wherever it is, and the text names `design` (null:
 * names none, so the tenant's default draws it). Null text with a reason when there is none.
 */
export function storyStartText(
  set: StoryStartSet,
  id: StoryStarterId,
  slideKind: string | null,
  name: string,
  design: string | null,
): { text: string | null; error: string | null } {
  let source: string | null = null;
  const brand = design ? set.brands[design] : undefined;
  if (id === "linear-deck" && brand) {
    const kinds = outlineKinds(brand);
    const chosen = kinds.find((kind) => kind.id === slideKind) ?? kinds[0];
    if (chosen) source = buildOutlineStory(brand, chosen.id);
  }
  if (source === null) {
    const refusal = starterRefusal(set, id, design);
    if (refusal) return { text: null, error: refusal.reason };
  }
  source ??= set.templates[id]?.text ?? null;
  if (source === null)
    return { text: null, error: STORY_CREATE_LABELS.unavailable };
  const filled = fillPlaceholder(
    setDesignName(source, "template", design),
    "title",
    name.replace(/\s+/g, " "),
  );
  return filled === null
    ? {
        text: null,
        error: "This starter's header could not take the name.",
      }
    : { text: filled, error: null };
}

export interface StoryPlaceholders {
  /** Placeholders of the front matter, plus the cover's promise: about the whole story. */
  story: string[];
  /** Placeholders of the slides, with how often each appears. */
  slides: { name: string; count: number }[];
}

/**
 * The names of the placeholders in the front matter outside the story's scenes and connections:
 * the title and the customer, the routes' audiences. The scenes' own (a diagram's title, a
 * demo's address) are the story's parts and are listed with the slides'.
 */
function storyLevelNames(front: string): Set<string> {
  const names = new Set<string>();
  let data: unknown;
  try {
    data = parse(front.replace(/^---\r?\n/, "").replace(/\r?\n---\s*$/, ""));
  } catch {
    data = null;
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const rest = structuredClone(data) as Record<string, unknown>;
    const story = rest.story;
    if (story && typeof story === "object" && !Array.isArray(story)) {
      delete (story as Record<string, unknown>).scenes;
      delete (story as Record<string, unknown>).connections;
    }
    for (const use of findPlaceholders(JSON.stringify(rest)))
      names.add(use.name);
  } else for (const use of findPlaceholders(front)) names.add(use.name);
  return names;
}

/** The `{{placeholders}}` still in `text`, the story-level ones apart from the slides'. */
export function storyPlaceholders(text: string): StoryPlaceholders {
  const front = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(text);
  const level = front ? storyLevelNames(front[0]) : new Set<string>();
  const story = new Set<string>();
  const slides: { name: string; count: number }[] = [];
  for (const use of findPlaceholders(text)) {
    if (level.has(use.name) || use.name === "promise") story.add(use.name);
    else slides.push({ name: use.name, count: use.count });
  }
  return { story: [...story], slides };
}
