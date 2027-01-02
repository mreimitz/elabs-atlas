import { parsePresentation } from "./story-source.mjs";
import { presentationReferences, slideReferences } from "./story-compile.mjs";
import { compileStory, storyLinkTarget } from "./story-envelope.mjs";
import { SECTION_DEPTH_BUDGET } from "./story-diagnostics.mjs";

/**
 * DG-224 (RS-18 template contract §8): the targets of a story's slide-body embeds, loaded for
 * one person, and the compiler resolver built from them, so the references stage (L-301 missing
 * or draft, L-302 circular slide embed, L-303 withdrawn) runs on a real save, a preview and an
 * approval. Pure apart from the injected `lookup`: no store, no policy, no I/O.
 *
 * `loadStoryEmbeds({ text, self, lookup })` asks `lookup(documentId)` once per distinct `ws/`
 * target, the source's own embeds first and then, breadth first, the `::slide` embeds of every
 * story target (the chain L-302 follows), at most STORY_EMBED_LOOKUPS lookups in all. `lookup`
 * answers for the person: `{ kind, status: "published" | "draft" | "withdrawn", text? }` or null
 * (unknown, unreadable, wrong kind, trashed without a publication they could read: one answer
 * for all of them). `kind` is the target's dependency source (`story`, `diagram`, `doc`, …);
 * `text` is read only for a story, for its slides. The result `{ self, targets }` is plain JSON
 * (it crosses from a read transaction to the inspection): `targets[documentId]` is
 * `{ kind, status, slides? }` or null, `slides` `[{ id, embeds: [{ documentId, n }] }]` in source
 * order. No title, owner or text of a target is kept.
 *
 * `storyEmbedResolver({ self, targets }, text)` is the compiler resolver
 * (`compilePresentation(text, contract, resolver, { purpose })`): `self` the story being checked
 * (`ws/<id>`, or null for a new one); `resolve(ref)` answers a `ws/<uuid>` reference (a fragment
 * after `#` aside) from `targets`, null when it was not looked up or not found. A reference that is
 * not `ws/` (a `catalog/` entry, an `asset:` image) names no Atlas item and is not this stage's to
 * check: it resolves as published, so it raises no L-301. A malformed `ws/` reference is null.
 * The story's own slides come from `text`, never from its stored revision.
 */

/** The most targets one check looks up (the source's own first). */
export const STORY_EMBED_LOOKUPS = 200;
const WS =
  /^ws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#.*)?$/;
/** The answer for a reference that names no Atlas item (not this stage's to check). */
const OUTSIDE = Object.freeze({ kind: "outside", status: "published" });

/** The document id of a `ws/<uuid>` reference, null for a malformed `ws/` one, else undefined. */
export function embedDocumentId(ref) {
  if (typeof ref !== "string" || !ref.startsWith("ws/")) return undefined;
  return WS.exec(ref)?.[1] ?? null;
}

/**
 * The slide id of each directive of `storyInlineReferenceText(text)`, by the directive's index
 * in `directives` (the parsed directives of that projected text, whose positions are the
 * source's). A directive on no named slide is null.
 */
export function storyDirectiveSlides(text, directives) {
  const slides = new Map(
    presentationReferences(text).map((entry) => [entry.line, entry.slide]),
  );
  let line = 1,
    at = 0;
  return directives.map((directive) => {
    for (; at < directive.range[0]; at++) if (text[at] === "\n") line++;
    return slides.get(line) ?? null;
  });
}

/**
 * A position-preserving view of actual slide embed directives for the document part resolver.
 * The presentation parser owns notes, fences, front matter and region syntax. Everything but
 * its reference-bearing directive lines is blanked, so save diagnostics retain source ranges
 * and neither save nor read treats a note or a fenced example as a dependency.
 */
export function storyInlineReferenceText(text) {
  const lines = new Set(
    presentationReferences(text).map((entry) => entry.line),
  );
  const projected = text
    .split("\n")
    .map((line, index) =>
      lines.has(index + 1) ? line : line.replace(/[^\r]/g, " "),
    )
    .join("\n")
    .split("");
  // #ids, classes and appearance attributes belong to the presentation grammar. The
  // document resolver receives only target identity and compatible part selectors.
  // Restore exact attribute tokens into a blank brace range, preserving UTF-16 offsets.
  // `n` is the slide number of a `::slide` (DG-224), resolved as a story part.
  const identity = new Set(["ref", "part", "section", "node", "scene", "n"]);
  const visit = (nodes) => {
    for (const node of nodes) {
      if (node.type !== "directive") continue;
      if (lines.has(node.line) && node.braceRange) {
        const [from, to] = node.braceRange;
        projected.fill(" ", from + 1, to - 1);
        for (const attribute of node.attributes) {
          if (!attribute.valueRange) continue;
          if (
            !identity.has(attribute.key) &&
            !(
              attribute.key === "step" &&
              /^st-[a-z0-9]{3,8}$/.test(attribute.value)
            )
          )
            continue;
          const [start, stop] = attribute.valueRange;
          const quoted = ["'", '"'].includes(text[start - 1]);
          const end = stop + (quoted ? 1 : 0);
          for (let i = attribute.at; i < end; i++) projected[i] = text[i];
          // Presentation values may use single quotes; document attributes use double
          // quotes. Only delimiters change, so the original value span stays exact.
          if (text[start - 1] === "'") {
            projected[start - 1] = '"';
            projected[stop] = '"';
          }
        }
      }
      visit(node.children);
    }
  };
  for (const slide of parsePresentation(text).slides)
    for (const region of slide.regions) visit(region.nodes);
  return projected.join("");
}

/**
 * The slides of a story source in order, each with the `::slide` embeds it holds. An embed is
 * given to the slide it stands on, which need not have an id or an id of its own.
 */
export function slideEmbedsOf(text) {
  const { slides } = parsePresentation(text);
  return slides.map((slide) => {
    const embeds = [];
    for (const reference of slideReferences(slide)) {
      if (reference.directive !== "slide") continue;
      const documentId = embedDocumentId(reference.ref);
      if (documentId) embeds.push({ documentId, n: reference.n ?? "1" });
    }
    return { id: slide.attributes?.id ?? null, embeds };
  });
}

export async function loadStoryEmbeds({
  text,
  self = null,
  lookup,
  limit = STORY_EMBED_LOOKUPS,
}) {
  const targets = {};
  const queue = [];
  const want = (documentId) => {
    if (documentId && !Object.hasOwn(targets, documentId))
      queue.push(documentId);
  };
  for (const reference of presentationReferences(text))
    want(embedDocumentId(reference.ref));
  let looked = 0;
  while (queue.length && looked < limit) {
    const documentId = queue.shift();
    if (Object.hasOwn(targets, documentId)) continue;
    looked++;
    const found = await lookup(documentId);
    if (!found) {
      targets[documentId] = null;
      continue;
    }
    const target = { kind: found.kind, status: found.status };
    // The story being checked is followed through the text being saved, not its stored one.
    if (found.kind === "story" && documentId !== self)
      target.slides =
        typeof found.text === "string" ? slideEmbedsOf(found.text) : [];
    targets[documentId] = target;
    for (const slide of target.slides ?? [])
      for (const embed of slide.embeds) want(embed.documentId);
  }
  return { self, targets };
}

export function storyEmbedResolver({ self = null, targets = {} } = {}, text) {
  const selfRef = self ? `ws/${self}` : null;
  const ownSlides = typeof text === "string" ? slideEmbedsOf(text) : [];
  const slidesOf = (documentId) =>
    documentId === self ? ownSlides : (targets[documentId]?.slides ?? null);
  const slideId = (documentId, n) =>
    slidesOf(documentId)?.[Number(n) - 1]?.id ?? undefined;
  const memo = new Map();
  function resolve(ref) {
    const documentId = embedDocumentId(ref);
    if (documentId === undefined) return OUTSIDE;
    if (documentId === null) return null;
    if (memo.has(documentId)) return memo.get(documentId);
    const target = Object.hasOwn(targets, documentId)
      ? targets[documentId]
      : null;
    let info = null;
    if (target) {
      info = { kind: target.kind, status: target.status };
      const slides = target.kind === "story" ? slidesOf(documentId) : null;
      if (slides)
        info.slides = slides.map((slide) => ({
          id: slide.id,
          embeds: slide.embeds.map((embed) => ({
            ref: embed.documentId === self ? selfRef : `ws/${embed.documentId}`,
            n: embed.n,
            slide: slideId(embed.documentId, embed.n),
          })),
        }));
    }
    memo.set(documentId, info);
    return info;
  }
  return { self: selfRef, resolve };
}

/**
 * DG-294 (criteria 4 and 6): the linked-section sources a story's section instance tree
 * (story-compile.mjs `compileStorySections`) reads, loaded for one person, so a save and an
 * approval check inputs, the depth budget and cycles over real stories. Pure apart from the
 * injected `lookup`: no store, no policy, no I/O.
 *
 * `loadStorySections({ text, self, lookup })` follows the shared sections of `text` (only the
 * linked members of the section each instance names) down to SECTION_DEPTH_BUDGET levels,
 * asking `lookup(documentId)` once per distinct `ws/` story, at most STORY_EMBED_LOOKUPS in all.
 * `lookup` answers `{ text }` for a current publication the person may read, `{ restricted:
 * true, text }` for a current publication they may not read (read only to find a cycle through
 * it), or null (no story, no publication, trashed). The story being checked (`self`) is never
 * looked up: its own text is the one given. The result `{ self, stories }` is plain JSON:
 * `stories[documentId]` is `{ text }`, `{ restricted: true, sections }` (the linked members
 * `{ id, link }` of each owned section and, DG-613, each route, nothing else of the restricted
 * story) or null.
 *
 * `storySectionLoader({ self, stories })` is the compiler resolver's `loadStory(ref)`.
 */
const linkedMembers = (story) => {
  const linked = new Map(
    story.sections
      .filter((s) => s.kind === "linked" && typeof s.id === "string")
      .map((s) => [s.id, s]),
  );
  const out = {};
  const membersOf = (ids) =>
    [...new Set(ids)]
      .map((id) => linked.get(id))
      .filter((s) => s && typeof s.link === "string")
      .map((s) => ({ id: s.id, link: s.link }));
  for (const section of story.sections)
    if (section.kind === "owned" && typeof section.id === "string")
      out[section.id] = membersOf([...section.scenes, ...section.details]);
  // DG-613: a route may be linked too; its members run through the owned sections on it.
  for (const route of story.routes) {
    const target =
      typeof route.id === "string" ? storyLinkTarget(story, route.id) : null;
    if (target?.kind === "route")
      out[route.id] = membersOf([...target.scenes, ...target.details]);
  }
  return out;
};
const storyOf = (text) => {
  try {
    return compileStory(text, parsePresentation(text).slides).story;
  } catch {
    return null;
  }
};
/** `[{ documentId, sectionId }]` of the `ws/` links in `defs`. */
const linkTargets = (defs) =>
  defs
    .map((def) => {
      const [ref, sectionId = null] = String(def.link).split("#");
      const documentId = embedDocumentId(ref);
      return documentId ? { documentId, sectionId } : null;
    })
    .filter(Boolean);

export async function loadStorySections({
  text,
  self = null,
  lookup,
  limit = STORY_EMBED_LOOKUPS,
}) {
  const stories = {};
  const root = typeof text === "string" ? storyOf(text) : null;
  if (!root) return { self, stories };
  const queue = linkTargets(
    root.sections.filter((s) => s.kind === "linked"),
  ).map((target) => ({ ...target, depth: 1 }));
  const followed = new Set();
  const members = new Map();
  let looked = 0;
  while (queue.length) {
    const { documentId, sectionId, depth } = queue.shift();
    if (documentId === self) continue;
    const key = `${documentId}#${sectionId}`;
    if (followed.has(key)) continue;
    followed.add(key);
    if (!Object.hasOwn(stories, documentId)) {
      if (looked >= limit) continue;
      looked++;
      const found = await lookup(documentId);
      const story =
        typeof found?.text === "string" ? storyOf(found.text) : null;
      if (!story) stories[documentId] = null;
      else {
        members.set(documentId, linkedMembers(story));
        stories[documentId] =
          found.restricted === true
            ? { restricted: true, sections: members.get(documentId) }
            : { text: found.text };
      }
    }
    // A source at the last level is read; the links below it are past the budget (L-314).
    if (!stories[documentId] || depth >= SECTION_DEPTH_BUDGET) continue;
    for (const target of linkTargets(members.get(documentId)[sectionId] ?? []))
      queue.push({ ...target, depth: depth + 1 });
  }
  return { self, stories };
}

export function storySectionLoader({ stories = {} } = {}) {
  return (ref) => {
    const documentId = embedDocumentId(ref);
    const entry =
      documentId && Object.hasOwn(stories, documentId)
        ? stories[documentId]
        : null;
    if (!entry) return null;
    return entry.restricted === true
      ? { restricted: true, sections: entry.sections }
      : entry.text;
  };
}
