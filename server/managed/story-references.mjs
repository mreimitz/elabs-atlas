import { parsePresentation } from "./story-source.mjs";
import { compileStory, storyLinkTarget } from "./story-envelope.mjs";

/**
 * DG-288 part b (RS-26 study 3): the Atlas items a story's `story:` envelope names, which a save
 * records as follow-mode pins (source-selection.mjs `storyReferences`), so they reach
 * `reference_edges`, the part-changed inbox, the approval's draft-part refusal and the DG-132
 * move lockout exactly as a Markdown document's references do. Pure: no store, no I/O.
 *
 * A story names an item in two places, both front matter (study 3 finding 5: `section` is not
 * an embed directive and `EMBED_DIRECTIVES` does not grow):
 * - a shared section, `link: ws/<story id>#<section id>` in `story.sections`: a `section` use
 *   that takes a story;
 * - an asset scene, `ref: ws/<id>` of a `diagram` or `illustration` scene (a diagram or a
 *   component), a `chart` scene (a chart), a `whiteboard` scene (a whiteboard, DG-539), a `document-excerpt` scene (a Markdown document) or an `image` scene (an Image
 *   asset): a `scene` use of that scene type.
 * Only `ws/<uuid>` references are items; any other text (a demo's URL, a fixture key) names no
 * item, pins nothing and is left to the resolver, which shows it as `missing`. A source whose
 * envelope cannot be read names nothing here (the story stage refuses it). Slide body embeds
 * are not read: the slide renderer resolves them (DG-290).
 */

const WS =
  /^ws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#(.*))?$/;

/** The dependency source kind (asset-kinds.mjs `dependencySource`) each use takes. */
export const STORY_USE_KINDS = Object.freeze({
  section: "story",
  diagram: "diagram",
  illustration: "diagram",
  chart: "chart",
  whiteboard: "whiteboard",
  "document-excerpt": "doc",
  image: "image",
});

/** The fixed message of a use whose target is of another kind (no target content in it). */
export const STORY_WRONG_KIND = Object.freeze({
  section:
    "A shared section takes a section of a story, not this kind of item.",
  diagram:
    "A diagram scene takes a diagram or a component, not this kind of item.",
  illustration:
    "An illustration scene takes a diagram or a component, not this kind of item.",
  chart: "A chart scene takes a chart, not this kind of item.",
  whiteboard: "A whiteboard scene takes a whiteboard, not this kind of item.",
  "document-excerpt":
    "A document excerpt scene takes a document, not this kind of item.",
  image: "An image scene takes an Image asset, not this kind of item.",
});

export const STORY_SELF_MESSAGE = "A story cannot link a section of itself.";
export const STORY_SECTION_MISSING =
  "The linked story has no section, stop or route with this id in the pinned revision.";

/** `ws/<uuid>` (lower-case) and its fragment, or null for any other text. */
function wsTarget(ref) {
  const match = typeof ref === "string" ? WS.exec(ref) : null;
  return match ? { documentId: match[1], fragment: match[2] ?? null } : null;
}

/**
 * The items `text` names, one entry per distinct target in order of first use:
 * `[{ documentId, uses: [{ use, id, fragment, line }] }]`, `use` a key of STORY_USE_KINDS, `id`
 * the section instance's or scene's own id (null when the source has none yet), `fragment` the
 * shared section id (null for a scene, or a link without one), `line` the 1-based line or null.
 */
export function storyReferenceTargets(text) {
  if (typeof text !== "string") return [];
  let story;
  try {
    story = compileStory(text, parsePresentation(text).slides).story;
  } catch {
    return [];
  }
  if (!story) return [];
  const found = [];
  for (const section of story.sections)
    if (section.kind === "linked") {
      const target = wsTarget(section.link);
      if (target)
        found.push({
          documentId: target.documentId,
          use: {
            use: "section",
            id: section.id,
            fragment: target.fragment,
            line: section.line,
          },
        });
    }
  for (const scene of story.scenes)
    if (scene.type !== "slide" && Object.hasOwn(STORY_USE_KINDS, scene.type)) {
      const target = wsTarget(scene.entry?.ref);
      if (target)
        found.push({
          documentId: target.documentId,
          use: {
            use: scene.type,
            id: scene.id,
            fragment: null,
            line: scene.line,
          },
        });
    }
  // First use by line; an element without a line keeps its envelope order after the others.
  found.sort(
    (a, b) =>
      (a.use.line ?? Number.MAX_SAFE_INTEGER) -
      (b.use.line ?? Number.MAX_SAFE_INTEGER),
  );
  const targets = new Map();
  for (const { documentId, use } of found) {
    if (!targets.has(documentId))
      targets.set(documentId, { documentId, uses: [] });
    targets.get(documentId).uses.push(use);
  }
  return [...targets.values()];
}

/** Whether `use` takes a target whose dependency source kind is `kind`. */
export function storyUseAccepts(use, kind) {
  return STORY_USE_KINDS[use] === kind;
}

/**
 * The ids a link to the story source `text` may name (`ws/<story>#<id>`): its owned sections
 * and, since DG-613, its scenes and routes (story-envelope.mjs `storyLinkTarget`); never a
 * linked section of its own. Null when its envelope cannot be read.
 */
export function storyLinkIds(text) {
  if (typeof text !== "string") return null;
  let story;
  try {
    story = compileStory(text, parsePresentation(text).slides).story;
  } catch {
    return null;
  }
  if (!story) return null;
  return new Set(
    [...story.sections, ...story.scenes, ...story.routes]
      .map((item) => item.id)
      .filter((id) => storyLinkTarget(story, id) !== null),
  );
}
