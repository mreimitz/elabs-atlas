import { createHash } from "node:crypto";

/**
 * DG-575: the charts and diagrams a story's drawn slides place (`::chart-asset`, `::diagram`,
 * `::story`, and the diagram a placed `::scene` or `::slide` of another story shows), resolved
 * as the person who asked, before a render grant is minted.
 *
 * Only an asset that resolves for that person joins the job's reads, each as the one publication
 * or the one document revision the print page then draws. A slide read through a publication
 * places published assets only, also for a person who could edit a newer draft. A restricted,
 * trashed, cyclic or over-budget asset never joins; the page prints its placeholder.
 *
 * Nothing here decides access: `references.slideReferences` (document-resolution.mjs) is the
 * resolution the reader's references routes answer. Its errors are thrown as they are.
 */

/** The embeds the print page draws from a references answer (hosted-slide-embeds.ts). */
const DIAGRAM_NAMES = new Set(["diagram", "story"]);
const CHART_NAME = "chart-asset";
const STORY_PART_NAMES = new Set(["scene", "slide"]);
const isDrawnName = (name) =>
  DIAGRAM_NAMES.has(name) || name === CHART_NAME || STORY_PART_NAMES.has(name);
const READABLE = new Set(["published", "draft"]);
/** Refused statuses an export part keeps; any other refusal is recorded as `restricted`. */
const KEPT_REFUSALS = new Set(["cycle", "too-deep", "over-budget"]);

const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The story a drawn slide belongs to: its publication, or its document revision. */
const rootOf = ({ publicationId, documentId, revisionId }) =>
  publicationId ?? `${documentId}/${revisionId}`;

/** The ids of a target the slide may draw, or null. `published` is the slide's own view. */
function readable(target, published) {
  if (!target?.documentId || !target.revisionId) return null;
  if (published && !target.publicationId) return null;
  return {
    documentId: target.documentId,
    revisionId: target.revisionId,
    publicationId: target.publicationId ?? null,
  };
}

const part = (depth, name, ids) => ({
  depth,
  name,
  status: ids.publicationId ? "published" : "draft",
  ...ids,
});

/**
 * One embed as `{ parts, reads }`: the export parts it prints (a refused one is its status and
 * no id) and the assets the page reads for it.
 */
function placedEmbed(embed, published) {
  const story = STORY_PART_NAMES.has(embed.name);
  const name = story ? "story" : embed.name;
  const fits =
    story ||
    (embed.name === CHART_NAME
      ? embed.target?.kind === "chart"
      : embed.target?.kind === "diagram");
  const ids =
    READABLE.has(embed.status) && fits
      ? readable(embed.target, published)
      : null;
  if (!ids)
    return {
      parts: [
        {
          depth: 1,
          name,
          status: KEPT_REFUSALS.has(embed.status) ? embed.status : "restricted",
          documentId: null,
          revisionId: null,
          publicationId: null,
        },
      ],
      reads: [],
    };
  if (!story) return { parts: [part(1, name, ids)], reads: [ids] };
  // The other story is never read by the page: its answer already holds the scene's tile.
  const diagrams = (embed.scenes ?? [])
    .filter((scene) => scene?.status === "ok" && scene.type === "diagram")
    .map((scene) => readable(scene, published))
    .filter(Boolean);
  return {
    parts: [
      part(1, name, ids),
      ...diagrams.map((diagram) => part(2, "diagram", diagram)),
    ],
    reads: diagrams,
  };
}

/**
 * What the slide pages of `plan` (render-jobs.mjs `planRenderPages`) place, for `actor`, or null
 * when they place nothing:
 *
 * - `references`: the stories whose references the page reads, each a publication id or
 *   `<documentId>/<revisionId>`; only a story with a drawn slide that places something;
 * - `publications`, `revisions`: the placed assets, each once however many slides place it;
 * - `pages`: page key to `{ parts, fingerprint }`, only for pages that place something;
 * - `fingerprint`: every placed asset's resolved ids and state. Two equal ones print the same.
 *
 * Each story is read once, one after another. A story whose references the person cannot read
 * places nothing, and says so in the fingerprint.
 */
export async function storyPlacedAssets({ actor, plan, references } = {}) {
  if (typeof references?.slideReferences !== "function") return null;
  const roots = new Map();
  for (const page of plan) {
    if (page.page !== "slide") continue;
    const root = rootOf(page.entry);
    if (!roots.has(root)) roots.set(root, { entry: page.entry, keys: [] });
    roots.get(root).keys.push(page.key);
  }
  const owners = new Set();
  const publications = new Set();
  const revisions = new Set();
  const pages = new Map();
  for (const [root, { entry, keys }] of roots) {
    const published = Boolean(entry.publicationId);
    let placed;
    try {
      placed = await references.slideReferences(
        published
          ? { actor, publicationId: entry.publicationId }
          : {
              actor,
              documentId: entry.documentId,
              revisionId: entry.revisionId,
            },
      );
    } catch (error) {
      if (error?.code !== "not-found") throw error;
      for (const key of keys)
        pages.set(key, { parts: [], fingerprint: digest(null) });
      continue;
    }
    for (const key of keys) {
      const slide = key.split("/").at(-1);
      const embeds = placed
        .filter((item) => item.slide === slide && isDrawnName(item.embed.name))
        .map((item) => item.embed);
      if (embeds.length === 0) continue;
      owners.add(root);
      const parts = [];
      for (const embed of embeds) {
        const one = placedEmbed(embed, published);
        parts.push(...one.parts);
        for (const ids of one.reads)
          if (ids.publicationId) publications.add(ids.publicationId);
          else revisions.add(`${ids.documentId}/${ids.revisionId}`);
      }
      pages.set(key, { parts, fingerprint: digest(embeds) });
    }
  }
  if (pages.size === 0) return null;
  return Object.freeze({
    references: Object.freeze([...owners].sort()),
    publications: Object.freeze([...publications].sort()),
    revisions: Object.freeze([...revisions].sort()),
    pages,
    fingerprint: digest(
      [...pages].map(([key, page]) => [key, page.fingerprint]),
    ),
  });
}

/** The statuses of an embed or image whose target the page reads (ResolvedEmbed, ResolvedImage). */
const TARGET_STATUSES = new Set(["published", "draft", "withdrawn"]);
/** At most this many nested include levels are followed (the resolver stops before it). */
const MAX_INCLUDE_DEPTH = 8;

/**
 * DG-552: what one document or diagram drawn in a design draft (design-picture-route.tsx) reads
 * besides itself, resolved as `actor` through the reader's own references read, in the shape
 * `storyPlacedAssets` answers (`pages` empty), always (the page reads the references themselves),
 * or null without a references service:
 *
 * - `references`: the document itself (its publication, or `<documentId>/<revisionId>`), whose
 *   live references the page reads;
 * - `publications`, `revisions`: every embed target (also inside an `::include`, as the answer
 *   nests it) and image target the answer resolves for this person, each once; a document read
 *   through a publication reads published targets only, as a slide does;
 * - `fingerprint`: the whole answer. Two equal ones draw the same.
 *
 * Nothing here decides access: a refused embed or image has no target and joins nothing. The
 * resolver's errors are thrown as they are.
 */
export async function documentPlacedAssets({
  actor,
  documentId,
  revisionId,
  publicationId = null,
  references,
} = {}) {
  if (
    typeof references?.revisionReferences !== "function" ||
    typeof references?.publicationReferences !== "function"
  )
    return null;
  const answer = publicationId
    ? await references.publicationReferences({
        actor,
        publicationId,
        view: "live",
      })
    : await references.revisionReferences({
        actor,
        documentId,
        revisionId,
        view: "live",
      });
  const published = Boolean(publicationId);
  const publications = new Set();
  const revisions = new Set();
  const add = (item) => {
    if (!TARGET_STATUSES.has(item?.status)) return;
    const ids = readable(item.target, published);
    if (!ids) return;
    if (ids.publicationId) publications.add(ids.publicationId);
    else revisions.add(`${ids.documentId}/${ids.revisionId}`);
  };
  const walk = (embeds, depth) => {
    if (!Array.isArray(embeds) || depth > MAX_INCLUDE_DEPTH) return;
    for (const embed of embeds) {
      add(embed);
      walk(embed?.embeds, depth + 1);
    }
  };
  walk(answer?.embeds, 0);
  for (const image of answer?.images ?? []) add(image);
  return Object.freeze({
    references: Object.freeze([publicationId ?? `${documentId}/${revisionId}`]),
    publications: Object.freeze([...publications].sort()),
    revisions: Object.freeze([...revisions].sort()),
    pages: new Map(),
    fingerprint: digest([answer?.embeds ?? [], answer?.images ?? []]),
  });
}
