/**
 * DG-293 map cards (owner directive 2026-11-07: the studio mockup's card is the minimum): what a
 * scene or section card shows, React free. A card is a head (type, ownership), a preview band, a
 * copy block (title, one summary line) and an action row; this module decides the head's
 * ownership, the preview band's schematic and the copy, from the scene's own data and the slide
 * source the studio already holds. Nothing here loads an asset: when the DG-226 thumbnail service
 * lands, its picture fills the same band (the `sceneThumbnail` extension) and the schematic stays
 * the fallback.
 *
 * Schematics (the mockup's `.slide-mini`, box-wire-centre diagram and browser frame):
 * - slide: a kicker (a named slot's short text), the slide's title and a lede (its subtitle, or
 *   the first line of its body), over an accent rule;
 * - diagram and illustration: three boxes on a wire, the scene's first step in the centre (its
 *   focal box), its second and third steps beside it, labelled by the scene's step names;
 * - document excerpt: a heading bar and text lines;
 * - demo: a browser frame with the demo's host name;
 * - chart, image and video: a framed glyph (no picture is fetched for the map).
 *
 * A restricted scene (the author may not read its content) shows none of it: no title, preview,
 * summary or ownership; only its type and "Content unavailable" (owner decision, spec §3 "Missing
 * source: no unauthorized metadata"), at the same geometry.
 */
import {
  firstNodeText,
  layoutDisplayName,
  plainSlideText,
  slideShownName,
} from "../../server/managed/story-slide-name.mjs";
import type {
  StoryScene,
  StorySceneType,
  StorySection,
} from "../../server/managed/story-envelope.mjs";
import type {
  PresentationSourceNode,
  PresentationSourceSlide,
} from "../../server/managed/story-source.mjs";
import {
  CONTENT_UNAVAILABLE,
  SCENE_TYPE_NAMES,
  plainTitle,
  titleOf,
  type StudioModel,
} from "./studio-model";
import type { LinkedSectionView } from "./extensions";

/** What a shared section's card says when its source was withdrawn or deleted (DG-294). */
export const SOURCE_UNAVAILABLE = "Source unavailable";

/** Where a card's content comes from (spec §3: Local, Live asset, Shared section). */
export type CardOwnership = "local" | "live" | "shared";

export const OWNERSHIP_NAMES: Record<CardOwnership, string> = {
  local: "Local",
  live: "Live asset",
  shared: "Shared section",
};

export type CardPreview =
  | {
      kind: "slide";
      kicker: string | null;
      title: string | null;
      lede: string | null;
    }
  | {
      kind: "diagram";
      /** Left, centre (the focal box) and right; "" for a box without a step name. */
      boxes: [string, string, string];
    }
  | { kind: "document"; heading: string | null }
  | { kind: "demo"; host: string | null }
  | { kind: "media"; media: "chart" | "whiteboard" | "image" | "video" }
  | { kind: "unavailable" }
  /** A shared section whose source was withdrawn or deleted (DG-294): not a lock. */
  | { kind: "source-unavailable" };

export interface CardFace {
  type: StorySceneType | "section";
  typeName: string;
  /** Null for a restricted scene: its source is not named. */
  ownership: CardOwnership | null;
  preview: CardPreview;
  title: string;
  /** The one summary line under the title; "" when there is nothing worth saying. */
  caption: string;
  restricted: boolean;
  /** A linked section whose source is still being read: the card draws a skeleton title. */
  reading?: boolean;
}

/** The highest build step a slide reveals (`reveal="2-"`), 0 when it builds at once. */
function buildsOf(nodes: readonly PresentationSourceNode[]): number {
  let most = 0;
  for (const node of nodes) {
    if (node.type !== "directive") continue;
    const reveal = node.attributes.find((a) => a.key === "reveal")?.value;
    const step = reveal ? Number(/^\s*(\d+)/.exec(reveal)?.[1] ?? 0) : 0;
    most = Math.max(most, step, buildsOf(node.children));
  }
  return most;
}

const KICKER_MAX = 40;

function slideFace(
  slide: PresentationSourceSlide | undefined,
): Pick<CardFace, "preview" | "caption"> {
  if (!slide)
    return {
      preview: { kind: "slide", kicker: null, title: null, lede: null },
      caption: "",
    };
  const named = slide.regions.filter((r) => r.name);
  const body = slide.regions.filter((r) => !r.name);
  const heading = slide.title ? plainSlideText(slide.title.text) : "";
  const slots = named
    .map((r) => firstNodeText(r.nodes))
    .filter((t): t is string => Boolean(t));
  const title = heading || slots[0] || null;
  const kicker =
    slots.find((t) => t !== title && t.length <= KICKER_MAX) ?? null;
  const lede =
    (slide.subtitle ? plainSlideText(slide.subtitle.text) : "") ||
    firstNodeText(body.flatMap((r) => r.nodes)) ||
    null;
  const layout = slide.attributes.attributes.find(
    (a) => a.key === "layout",
  )?.value;
  const builds = buildsOf(slide.regions.flatMap((r) => r.nodes));
  const caption = [
    layout ? layoutDisplayName(layout) : "",
    builds ? (builds === 1 ? "1 build" : `${builds} builds`) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    preview: {
      kind: "slide",
      kicker,
      title,
      lede: lede && lede !== title ? lede : null,
    },
    caption,
  };
}

function hostOf(ref: string | undefined): string | null {
  if (!ref) return null;
  try {
    return new URL(ref).hostname || null;
  } catch {
    return null;
  }
}

/** `75` as "1:15". */
function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A diagram or illustration scene's ownership: a workspace reference is a live asset. */
function sceneOwnership(scene: StoryScene): CardOwnership {
  if (scene.type === "slide") return "local";
  const ref = scene.entry.ref ?? "";
  return ref && !/^[a-z][a-z0-9+.-]*:\/\//i.test(ref) ? "live" : "local";
}

/** A scene card's face. `restricted`: the author may not read the scene's content. */
export function sceneFace(
  model: StudioModel,
  slides: readonly PresentationSourceSlide[],
  scene: StoryScene,
  restricted: boolean,
): CardFace {
  const type = scene.type;
  const typeName = SCENE_TYPE_NAMES[type] ?? SCENE_TYPE_NAMES.slide;
  if (restricted)
    return {
      type,
      typeName,
      ownership: null,
      preview: { kind: "unavailable" },
      title: CONTENT_UNAVAILABLE,
      caption: "",
      restricted: true,
    };
  // A shared section's scene is the source's, not in this story: its own title names it, then its
  // slide's text, never its id.
  const own = plainTitle(scene.title ?? "").trim();
  const slide =
    type === "slide" ? slides.find((s) => s.attributes.id === scene.id) : null;
  const title =
    own ||
    (slide ? slideShownName(slide) : null) ||
    (model.story?.scenes.includes(scene)
      ? titleOf(model, scene.id ?? "")
      : typeName);
  const ownership = sceneOwnership(scene);
  const steps = scene.beats.map((b) => plainSlideText(b.label ?? ""));
  const stepCount =
    scene.beats.length === 1 ? "1 step" : `${scene.beats.length} steps`;
  const base = { type, typeName, ownership, title, restricted: false };
  switch (type) {
    case "slide":
      return {
        ...base,
        ...slideFace(slides.find((s) => s.attributes.id === scene.id)),
      };
    case "diagram":
    case "illustration": {
      const lens =
        scene.entry.lens === "visual"
          ? "Visual lens"
          : scene.entry.lens === "technical"
            ? "Technical lens"
            : "";
      return {
        ...base,
        preview: {
          kind: "diagram",
          boxes: [steps[1] ?? "", steps[0] ?? "", steps[2] ?? ""],
        },
        caption:
          plainSlideText(scene.entry.caption ?? "") ||
          [lens, scene.beats.length ? stepCount : ""]
            .filter(Boolean)
            .join(" · "),
      };
    }
    case "chart":
      return {
        ...base,
        preview: { kind: "media", media: "chart" },
        caption: "",
      };
    case "whiteboard":
      return {
        ...base,
        preview: { kind: "media", media: "whiteboard" },
        caption: "",
      };
    case "document-excerpt":
      return {
        ...base,
        preview: { kind: "document", heading: steps[0] || null },
        caption: plainSlideText(scene.entry.caption ?? ""),
      };
    case "demo": {
      const host = hostOf(scene.entry.ref);
      return {
        ...base,
        preview: { kind: "demo", host },
        caption: host ?? "",
      };
    }
    case "video": {
      const { start, end } = scene.entry;
      const cue =
        typeof start === "number" && typeof end === "number"
          ? `${clock(start)}–${clock(end)}`
          : typeof start === "number"
            ? `From ${clock(start)}`
            : "";
      return {
        ...base,
        preview: { kind: "media", media: "video" },
        caption: plainSlideText(scene.entry.caption ?? "") || cue,
      };
    }
    default:
      return {
        ...base,
        preview: { kind: "media", media: "image" },
        caption: plainSlideText(scene.entry.caption ?? scene.entry.alt ?? ""),
      };
  }
}

/**
 * The names the studio gives linked instances this session, as the map card's face says them: a
 * readable source's current title, and the state when the source shows nothing (restricted or
 * withdrawn), never a copied local title (spec §3). An instance the session has no view of keeps
 * its own name.
 */
export function linkedStateTitles(
  model: StudioModel,
  view: (section: StorySection) => LinkedSectionView | null,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const section of model.story?.sections ?? []) {
    if (section.kind !== "linked" || !section.id) continue;
    const linked = view(section);
    if (linked)
      names.set(section.id, sectionFace(model, section, 0, linked).title);
  }
  return names;
}

/** The linked instances whose source this session is still reading (`StudioModel.reading`). */
export function linkedReading(
  model: StudioModel,
  view: (section: StorySection) => LinkedSectionView | null,
): ReadonlySet<string> {
  const reading = new Set<string>();
  for (const section of model.story?.sections ?? [])
    if (
      section.kind === "linked" &&
      section.id &&
      view(section)?.state === "reading"
    )
      reading.add(section.id);
  return reading;
}

/** A linked section's name, for sentences and screen readers, until its source has been read. */
export const SHARED_SECTION_READING = "Shared section";

/** The caption of a linked section card whose source is still being read. */
export const SHARED_SECTION_READING_CAPTION = "Reading…";

/** A collapsed section card's face; its band holds its members' own previews (`miniFaces`). */
export function sectionFace(
  model: StudioModel,
  section: StorySection,
  count: number,
  /** A linked instance's source this session (DG-294's `linkedSection`); null for an owned one. */
  linked: LinkedSectionView | null = null,
): CardFace {
  const face: CardFace = {
    type: "section",
    typeName: SCENE_TYPE_NAMES.section,
    ownership: section.kind === "linked" ? "shared" : "local",
    preview: { kind: "unavailable" },
    title: titleOf(model, section.id ?? ""),
    caption: count === 1 ? "1 stop" : `${count} stops`,
    restricted: false,
  };
  if (!linked) return face;
  // Its source is still being read: its name and count are not known yet, so neither the
  // "(no title)" fallback nor "0 stops" is said; the card draws a skeleton title (N3).
  if (linked.state === "reading")
    return {
      ...face,
      title: SHARED_SECTION_READING,
      caption: SHARED_SECTION_READING_CAPTION,
      reading: true,
    };
  if (linked.state === "available") {
    const n = linked.scenes.length;
    const name = plainTitle(linked.title).trim();
    return {
      ...face,
      title: name || face.title,
      caption: n === 1 ? "1 stop" : `${n} stops`,
    };
  }
  // Nothing of the source shows: no title, count or miniature (spec §3, owner decision).
  return {
    ...face,
    title:
      linked.state === "restricted" ? CONTENT_UNAVAILABLE : SOURCE_UNAVAILABLE,
    preview:
      linked.state === "restricted"
        ? { kind: "unavailable" }
        : { kind: "source-unavailable" },
    caption: "",
    restricted: linked.state === "restricted",
  };
}
