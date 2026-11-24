import { assetKind } from "./asset-kinds.mjs";
import { parsePresentation } from "./story-source.mjs";
import {
  compileStorySource,
  placeholder,
  READABLE_STATUS,
  referenceStatus,
  resolveStory,
  STORY_BUDGETS,
} from "./story-resolution.mjs";

/**
 * DG-224 (amendment 2026-10-31, S23): story parts in a Markdown document. `::scene{ref scene}`
 * embeds one scene of a story, `::section{ref section?}` the scenes of one of its sections or,
 * without `section`, the scenes on its default route. The document resolver
 * (document-resolution.mjs `resolveEmbeds`) resolves the story itself as any part; for a
 * readable story (published or draft) it asks this module which scenes the part shows, for the
 * same reader and in the same view, through the DG-288 story resolver (`resolveStory`). So a
 * reader sees exactly the statuses the story manifest gives that reader: a scene they may not
 * read is the DG-288 placeholder `{ id, status, fallback }` (no title, type, target or
 * thumbnail of it), as on the stage.
 *
 * A readable scene of a part carries only what its thumbnail needs: its key, `ok`, its type,
 * its title, the revision it is read from (`documentId`, `revisionId`, `publicationId` when
 * published, `revisionKind`). Notes, explanations, beats and fallbacks of readable scenes are
 * not sent (a document shows thumbnails, not the stage).
 *
 * Budgets. Every story part of one document resolution draws on one shared pool of the story
 * resolver's budgets (STORY_BUDGETS: 60 embeds, 4,000,000 source bytes, 2,000,000 resolved
 * bytes), separate from the document's own embed budget, so the document's statuses and its
 * save-time budget diagnostics are what they were before story parts. A story's own text is
 * charged to the pool's source bytes once per distinct revision; a part whose story does not
 * fit is `over-budget` (the resolver's status for the directive, nothing listed). Inside a
 * story the pool's remainder is the resolver's budget, so scenes past it are `over-budget`
 * placeholders. A part lists at most STORY_PART_SCENES scenes; `moreScenes` counts the rest.
 */

/** The most scenes one story part lists (the document's own embed budget). */
export const STORY_PART_SCENES = STORY_BUDGETS.embeds;

const utf8Bytes = (text) => Buffer.byteLength(text, "utf8");

/** What a part sends of one manifest scene (or section placeholder): see the module header. */
export function scenePart(entry) {
  if (entry.status !== READABLE_STATUS)
    return placeholder(entry.id, entry.status, entry.fallback ?? "");
  return {
    id: entry.id,
    status: READABLE_STATUS,
    type: entry.type,
    title: entry.title,
    documentId: entry.documentId,
    revisionId: entry.revisionId,
    ...(entry.publicationId ? { publicationId: entry.publicationId } : {}),
    revisionKind: entry.revisionKind,
  };
}

/**
 * The manifest entries `keys` show, in order: a scene key its scene, a shared section's key the
 * scenes of its sequence (nested instances expanded; its details are off the main path), a
 * placeholder (an unreadable scene or shared section) itself. Unknown keys show nothing.
 */
function expand(manifest, keys) {
  const scenes = new Map(manifest.scenes.map((s) => [s.id, s]));
  const sections = new Map(manifest.sections.map((s) => [s.id, s]));
  const out = [];
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key)) return;
    seen.add(key);
    if (scenes.has(key)) out.push(scenes.get(key));
    else if (sections.has(key)) {
      const section = sections.get(key);
      if (section.status !== READABLE_STATUS) out.push(section);
      else for (const inner of section.scenes) visit(inner);
    }
  };
  for (const key of keys) visit(key);
  return out;
}

/**
 * The root-level keys an owned section `id` of the compiled `story` holds on its path (its
 * `scenes`, nested owned sections flattened, as the resolver's `members` flattens them; linked
 * sections as their instance key). A shared section `id` is its own instance key. Null when the
 * story has no section `id`.
 */
export function sectionKeys(story, id) {
  const byId = new Map(story.sections.map((s) => [s.id, s]));
  const section = byId.get(id);
  if (!section) return null;
  if (section.kind !== "owned") return [id];
  const out = [];
  const seen = new Set([id]);
  const walk = (ids) => {
    for (const member of ids) {
      const inner = byId.get(member);
      if (inner?.kind === "owned") {
        if (seen.has(member)) continue;
        seen.add(member);
        walk(inner.scenes);
      } else out.push(member);
    }
  };
  walk(section.scenes);
  return out;
}

/**
 * The scenes a story part shows from a resolved manifest (`resolveStory` output) and the
 * compiled root story (`compileStorySource(text).story`): `::scene` the one scene its `scene`
 * names (a `missing` placeholder when the story has no scene of that id at its top level);
 * `::section` with `section` that section's scenes (none when the story has no such section);
 * without it the scenes on the default route (none when the story declares no default route).
 * DG-224: a story's `::slide{n}` the scene of the story's slide number `n` in source order (the
 * slide `::slide` names, story-embeds.mjs `slideEmbedsOf`), from the story's `text`; a
 * `missing` placeholder when the story has no such slide or no scene of that slide's id.
 */
export function partScenes(directive, manifest, story, text = "") {
  const fragment = directive.fragment ?? {};
  if (directive.name === "slide") {
    const n = Number(directive.attributes?.n ?? "1");
    const id = Number.isInteger(n)
      ? parsePresentation(text).slides[n - 1]?.attributes?.id
      : undefined;
    const found =
      typeof id === "string" ? manifest.scenes.find((s) => s.id === id) : null;
    return [found ?? placeholder(id ?? "", "missing", "")];
  }
  if (directive.name === "scene") {
    const key = fragment.scene;
    const found =
      typeof key === "string"
        ? manifest.scenes.find((s) => s.id === key)
        : null;
    return [found ?? placeholder(key ?? "", "missing", "")];
  }
  if (fragment.section !== undefined)
    return expand(manifest, sectionKeys(story, fragment.section) ?? []);
  const route = manifest.routes.find((r) => r.default);
  return route ? expand(manifest, route.stops) : [];
}

/**
 * The story resolver's `lookup` over the document resolver's probes for one reader, transaction
 * and `view` (`revision-live` and the others): the DG-288 follow model (`referenceStatus`), each
 * hit only when its kind is the one the scene expects. `probe` holds `row(id)`,
 * `publication(id, publicationId)`, `draft(id, revisionId)` and `withdrawn(id, sealedPin)`, as
 * document-resolution.mjs `probes` defines them.
 */
export function storyPartLookup(view, probe) {
  return async ({ documentId, kind, pin }) => {
    const found = await referenceStatus(view, pin, {
      current: async () => {
        const target = await probe.row(documentId);
        return target?.publicationId && target.deletedAt == null
          ? probe.publication(documentId, target.publicationId)
          : null;
      },
      publication: (publicationId) =>
        probe.publication(documentId, publicationId),
      draft: (revisionId) => probe.draft(documentId, revisionId),
      withdrawn: (sealed) => probe.withdrawn(documentId, sealed),
      trashed: async () => {
        const target = await probe.row(documentId);
        return target?.deletedAt != null && target.publicationId
          ? probe.withdrawn(documentId, {
              authority: { publicationId: target.publicationId },
            })
          : null;
      },
    });
    return found && assetKind(found.target.kind)?.dependencySource === kind
      ? found
      : null;
  };
}

/**
 * The `storyPart` hook of `resolveEmbeds` for one document resolution: `({ directive, hit })`
 * (a readable story `hit` of the document resolver) resolves to `{ scenes, moreScenes? }`, or
 * null when the story's text does not fit the pool (the part is then `over-budget`). `lookup`
 * is the story resolver's lookup (`storyPartLookup`). Pure but for `lookup`.
 */
export function createStoryParts({
  lookup,
  budgets = STORY_BUDGETS,
  compile = compileStorySource,
}) {
  const limits = { ...STORY_BUDGETS, ...budgets };
  const used = { embeds: 0, sourceBytes: 0, resolvedBytes: 0 };
  const charged = new Set();
  const compiled = new Map();
  const compileOnce = (text, revisionId) => {
    if (revisionId == null) return compile(text, revisionId);
    if (!compiled.has(revisionId))
      compiled.set(revisionId, compile(text, revisionId));
    return compiled.get(revisionId);
  };
  return async ({ directive, hit }) => {
    const revisionId = hit.target.revisionId;
    if (!charged.has(revisionId)) {
      const cost = utf8Bytes(hit.text);
      if (used.sourceBytes + cost > limits.sourceBytes) return null;
      used.sourceBytes += cost;
      charged.add(revisionId);
    }
    const root = compileOnce(hit.text, revisionId);
    if (!root.story) return { scenes: [] };
    const manifest = await resolveStory({
      root: {
        documentId: hit.target.documentId,
        revisionId,
        publicationId: hit.target.publicationId ?? null,
        revisionKind: hit.status === "draft" ? "draft" : "publication",
        text: hit.text,
        pins: hit.pins ?? [],
      },
      lookup,
      budgets: {
        includeDepth: limits.includeDepth,
        pins: limits.pins,
        embeds: limits.embeds - used.embeds,
        sourceBytes: limits.sourceBytes - used.sourceBytes,
        resolvedBytes: limits.resolvedBytes - used.resolvedBytes,
      },
      compile: compileOnce,
    });
    used.embeds += manifest.usage.embeds;
    used.sourceBytes += manifest.usage.sourceBytes;
    used.resolvedBytes += manifest.usage.resolvedBytes;
    const shown = partScenes(directive, manifest, root.story, hit.text);
    return {
      scenes: shown.slice(0, STORY_PART_SCENES).map(scenePart),
      ...(shown.length > STORY_PART_SCENES
        ? { moreScenes: shown.length - STORY_PART_SCENES }
        : {}),
    };
  };
}
