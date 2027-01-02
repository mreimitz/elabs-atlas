import {
  storyDirectiveSlides,
  storyInlineReferenceText,
} from "./story-embeds.mjs";
import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { OWNED_KIND, outOfTrash, ownedBy } from "./owned-charts.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { factFailure, requireUuid } from "./facts.mjs";
import {
  DOCUMENT_BUDGETS,
  EMBED_DIRECTIVES,
  STORY_PART_DIRECTIVES,
  documentBodyStart,
  documentReferenceOf,
  isResearchDocument,
  parseDocumentBody,
  referencedBlocks,
} from "./document-references.mjs";
import { INCLUDE_JOIN, includedStretches } from "./document-includes.mjs";
import {
  blockViewAccepts,
  directiveAccepts,
  imageAccepts,
  MAX_DOCUMENT_PINS,
  referenceDiagnostic,
} from "./document-pins.mjs";
import { documentWorkspaceImages } from "./document-assets.mjs";
import { revisionBlockViews } from "./block-pins.mjs";
import {
  createChartHistory,
  PLACEHOLDERS,
  RECORDED,
} from "./chart-history.mjs";
import {
  IMAGE_DESCRIPTOR_TEXT_LIMITS,
  inspectImageDescriptor,
} from "./image-descriptor.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { inspectProductDescriptor } from "./product-descriptor.mjs";
import { wsDocumentId } from "./profile-checks.mjs";
import { validateManagedModel } from "./projections.mjs";
import { createContentCompatibility } from "./content-compatibility.mjs";
import { boardScopeFound } from "./whiteboard-scope.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import {
  overrideContainers,
  overrideEngineOf,
  overrideKey,
  overridePartPastBounds,
  overrideSourceHashes,
} from "./document-overrides.mjs";

/**
 * DG-137 D5: the follow-publication resolver. A document's parts are its
 * pins followed for one reader: each `ws/` embed directive resolves to a
 * status and the exact identity (revision, publication) of what the reader
 * sees, never to part content (no YAML, Markdown, render snapshot, owner,
 * folder or size). A client fetches a part's content through the existing
 * revision and publication reads with exactly those ids. DG-142: the one
 * exception is a readable `::include` of a document, whose target also
 * carries its owner and publication number (`hit().provenance()`); a
 * restricted part never does.
 *
 * Views (`VIEWS`), per part:
 * - `revision-live`: the current publication the reader may read; else the
 *   head draft when the reader may author the part; else, for a trashed part
 *   this revision pins with publication authority, `withdrawn` when the
 *   reader could read that pin were the part not trashed. DG-574: a chart of
 *   the read document itself is its head draft first: whoever may edit the
 *   document sees its charts as they were last saved.
 * - `revision-pinned`: the revision's own pins. A publication pin is
 *   `published` when readable (`withdrawn` when the part is trashed); a
 *   direct pin is `draft` only when the reader may author the part now.
 * - `publication-live`: the part's current readable publication, flagged
 *   `changedSinceApproval` when its revision is not the sealed pin's; a
 *   trashed part is `withdrawn` from the sealed pin. Never a draft.
 * - `publication-approved`: exactly the sealed pins.
 * Anything else is `restricted`, carrying only the directive's index, name,
 * reference as written and status: identical for an unknown, unreadable,
 * wrong-kind and never-pinned part. Nested includes follow the same view
 * with the resolved revision's own pins.
 *
 * Budgets (`DOCUMENT_BUDGETS`): an include whose document is already on the
 * include path is `cycle`; an include inside a document at depth 3 (the root
 * is 0) is `too-deep`; the 61st embed directive across the tree and every
 * later one, and an include that would take the resolved Markdown over
 * 2,000,000 bytes, are `over-budget`. Nothing under a `cycle`, `too-deep`,
 * `over-budget` or `restricted` include is listed or read.
 *
 * DG-142: an include with a `section` attribute walks and counts only the
 * directives and bytes of that section (`sectionRange`, document-includes.mjs)
 * of the included text; nested embeds keep their directive index into that
 * whole text. A section that is not there walks nothing, counts no bytes and
 * the include keeps its own status. Save-time budgets follow, as they use the
 * same walk.
 *
 * DG-142 source budget: every include that nests (whole or `section=`)
 * charges the UTF-8 bytes of its included revision's full text against
 * `sourceBytes` (4,000,000) the first time this walk parses that text, once
 * per distinct revision; the root's own text is not charged. The check comes
 * after cycle, depth and readability (a `restricted` part consumes nothing)
 * and before anything parses the included text: an include that would take
 * the charged text past the cap is `over-budget` and walks nothing. A section
 * include is charged when its text is parsed to find the section, even if the
 * resolved-bytes budget then refuses it (that parse happened); a whole
 * include the resolved-bytes budget refuses is never parsed and charges
 * nothing. A part over the source cap consumes no resolved bytes.
 *
 * DG-146 (research bundles): an include with `part=<path>` of a document
 * walks and counts only that part's body (after its marker and its front
 * matter, up to its end); nested embeds keep their directive index into the
 * whole text. A document with no part of that path (any document that is
 * not a bundle, and `part=documentation` of a document) is a missing part:
 * it walks nothing, counts no bytes and keeps its own status, as a missing
 * section. Finding the part parses the text, so it is charged to the source
 * budget as a section include is, even when the part is missing. Walk and
 * byte rule, shared with the expansion: an include walks only the directives
 * that start inside the stretches `includedStretches` (document-includes.mjs)
 * gives and `includedPart` cuts, and counts those stretches' raw bytes plus
 * `INCLUDE_JOIN` once between two of them. A section or a part include is
 * one stretch; a whole include of a bundle is the topic body and every
 * non-blank part body in reading order, never a marker, a part's front
 * matter or a part left out of the reading order (a null or repeated path,
 * or text past the part bound), and also counts the document's own front
 * matter, as DG-142 counts it for every whole include. A text without a
 * `::part` at all is walked and counted whole without a parse, as before; a
 * whole include of a text holding `::part` is parsed, and charged, before it
 * is counted, as a section include is. The expansion counts its re-levelled,
 * sealed output instead of the raw bytes, so near the limit a flattened text
 * may be over budget where saving did not warn. `section` and `part`
 * together (which the parser refuses) walk nothing.
 *
 * DG-145 (Image assets): with `image`, the root and every resolved include
 * that nests also carry `images`, one entry per distinct `ws/` image target
 * of that text (document-assets.mjs; for an include, only the images that
 * start inside its included stretches), in order of first use, each through
 * the same `lookup`, view and pins as an embed. A target that is not an
 * Image asset the reader can see is `restricted` (only `reference` and
 * `status`, identical for unknown, unreadable and wrong-kind); a readable one
 * is `published`, `draft` or `withdrawn` with `target` and the `image`
 * object `image(hit)` returns (the linked image object's id and content type
 * and, when the descriptor is valid, its title, alt, caption and credit).
 * At most MAX_DOCUMENT_PINS (99) targets per text are listed; later ones are
 * not. Descriptors are charged to `resolvedBytes` only after every embed of
 * the tree is walked, in walk order, so images never change an embed's
 * status (or the save-time diagnostics, which take no images); an image
 * whose descriptor would cross the budget is `over-budget`, carrying only
 * `reference` and `status`. A part flagged `changedSinceApproval` counts in
 * the total as an embed does. Nothing under a `cycle`, `too-deep`,
 * `over-budget` or `restricted` include, and nothing of a missing section
 * or part, is listed.
 *
 * DG-224 (S23, story parts): with `storyPart`, a readable (published or draft) `::scene` or
 * `::section` of a story also carries `scenes` (and `moreScenes` past the list's bound): what
 * `storyPart({ directive, hit })` returns, the scenes the part shows for this reader in this
 * view through the DG-288 story resolver (story-parts.mjs). A restricted scene there is the
 * DG-288 placeholder `{ id, status, fallback }`. A part whose story does not fit the story
 * parts' shared budget pool (null from the hook) is `over-budget`. A withdrawn story part
 * carries no scenes; one whose target is not a story is `restricted`, as any part of a kind its
 * directive does not take (`directiveAccepts`). Without `storyPart` (the save-time budget walk)
 * nothing changes.
 *
 * DG-224 (RS-18 template contract, `::slide{ref= n=}`): with `story` (the root text is a story's
 * slide-body projection, story-embeds.mjs `storyInlineReferenceText`), a root `::slide` is a
 * story part too: its entry is `{ directive, name: "slide", reference, n, status }` (`n` the slide
 * number it names, "1" when absent), resolved as a `::scene` is, and its `scenes` hold the one
 * scene of that slide (story-parts.mjs `partScenes`). A Markdown document has no `::slide`.
 *
 * DG-165 (diagram view blocks): with `blockViews` (`[{ blockId, blockRevisionId, documentId }]`,
 * block-pins.mjs `revisionBlockViews`: the diagram view blocks the root revision pins and the
 * document each pinned block revision draws), every root `::block` directive showing such a
 * block also gets an entry in `embeds`, of the shape a `::diagram` naming that document gets:
 * `directive` (the `::block` directive's own index, so it never collides with a body
 * directive's entry), `name` `diagram`, `reference` `ws/<id>` and `status`, resolved through
 * the same `lookup`, view and root pins. A target that is not a diagram or a component the
 * reader can see is `restricted` (no `target`, identical for unknown, unreadable and
 * wrong-kind); a readable one carries `target`. The entries join the root's in document order;
 * a part flagged `changedSinceApproval` counts in the total once per entry, as an embed does.
 * Blocks of an included document are not listed. Without `blockViews` nothing changes.
 */
export const VIEWS = Object.freeze({
  revision: Object.freeze(["live", "pinned"]),
  publication: Object.freeze(["live", "approved"]),
});
export const RESOLVED_STATUSES = Object.freeze([
  "published",
  "draft",
  "withdrawn",
]);
/**
 * Store errors that are infrastructure or budgets, never "cannot read this part".
 * `policy-unavailable` (a fact failure while loading a part) is 503 here as on
 * the snapshot routes, not `restricted`.
 */
const INFRASTRUCTURE = new Set([
  "unavailable",
  "policy-unavailable",
  "read-budget-exceeded",
  "capacity-exceeded",
  "store-unavailable",
  "transaction-retry-required",
  "transaction-closed",
  "authentication-required",
]);
const utf8Bytes = (text) => Buffer.byteLength(text, "utf8");
/** DG-469: a stored time as an ISO 8601 string; anything unreadable fails closed. */
const isoTime = (value) => {
  const time = value instanceof Date ? value : new Date(value ?? NaN);
  if (Number.isNaN(time.getTime())) throw new StoreError("unavailable");
  return time.toISOString();
};
/**
 * DG-146: only a research document holding `::part` can hold a part boundary
 * (a research bundle), by the parser's own rule; any other text is walked and
 * counted whole, as before parts existed.
 */
const mayHoldParts = (text) =>
  text.includes("::part") && isResearchDocument(text);
/**
 * `budgets` over `DOCUMENT_BUDGETS`: a caller's object without a key (or with
 * it undefined) keeps the default, so a budget added later never fails open.
 */
const budgetsOf = (budgets) => {
  const out = { ...DOCUMENT_BUDGETS };
  for (const [key, value] of Object.entries(budgets ?? {}))
    if (value !== undefined) out[key] = value;
  return out;
};
const isPublicationPin = (pin) => pin?.authority?.type === "publication";

/**
 * The status of one part in `view`, from the probes of that part (each
 * resolves to a hit or null): `current()` its current publication the reader
 * may read, `publication(id)` that publication of it when readable,
 * `draft(revisionId|null)` that revision (null: the head) when the reader may
 * author it, `withdrawn(pin)` the pinned publication of the trashed part
 * when the reader could read it were the part not trashed. `pin` is the
 * containing revision's pin of the part (or null). Null is `restricted`.
 * DG-574: `own()` (optional) is true for a chart of the read document itself.
 */
export async function partStatus(view, pin, probe) {
  const sealed = isPublicationPin(pin) ? pin : null;
  switch (view) {
    case "revision-live": {
      const current = await probe.current();
      if (current && (await probe.own?.())) {
        const head = await probe.draft(null);
        return head && head.target.revisionId !== current.target.revisionId
          ? head
          : current;
      }
      return (
        current ??
        (await probe.draft(null)) ??
        (sealed ? await probe.withdrawn(sealed) : null)
      );
    }
    case "revision-pinned":
      if (!pin) return null;
      if (!sealed) return probe.draft(pin.revisionId);
      return (
        (await probe.publication(sealed.authority.publicationId)) ??
        (await probe.withdrawn(sealed))
      );
    case "publication-live": {
      if (!sealed) return null;
      const current = await probe.current();
      if (current)
        return flagged(
          current,
          current.target.revisionId !== sealed.revisionId,
        );
      const withdrawn = await probe.withdrawn(sealed);
      return withdrawn && flagged(withdrawn, false);
    }
    case "publication-approved":
      if (!sealed) return null;
      return (
        (await probe.publication(sealed.authority.publicationId)) ??
        (await probe.withdrawn(sealed))
      );
    default:
      throw new StoreError("invalid-input");
  }
}
const flagged = (hit, changed) => ({
  ...hit,
  target: { ...hit.target, changedSinceApproval: changed },
});

/**
 * The pure tree walk. `text` and `pins` are the root revision's; `path` the
 * document ids the root stands for (a cycle back to any of them is one).
 * `lookup({ documentId, pin, directive })` resolves one part to null
 * (`restricted`) or a hit: `{ status, target, follows, text, pins, path }`,
 * where `follows` says the part is a document whose includes nest, `text`
 * and `pins` are the resolved revision's and `path` the ids it stands for.
 * Returns the embeds in document order (nested ones under their include)
 * and the number of parts flagged `changedSinceApproval`.
 *
 * DG-138: with `override({ revisionId, container, hit })` (and the root's
 * `revisionId`), a resolved override container (`overrideContainers`) also
 * carries what that returns, `revisionId` being the revision whose text holds
 * the container (the root, or the included document's resolved revision).
 *
 * DG-557: `given` (a Set of references, or null) are the charts that come with
 * the root text itself (`convertedCharts`), as a hit's `given` are those of an
 * included one. A given chart needs no asset, so it is no part: it has no
 * entry, is not looked up and counts against no budget. The entries after it
 * keep their directive's index in the text as answered.
 */
export async function resolveEmbeds({
  text,
  pins,
  path,
  lookup,
  budgets = DOCUMENT_BUDGETS,
  revisionId = null,
  override = null,
  image = null,
  storyPart = null,
  blockViews = null,
  story = false,
  given = null,
}) {
  const limits = budgetsOf(budgets);
  // DG-145: the image lists to fill once every embed is walked, in walk order.
  const imageJobs = [];
  const totals = { embeds: 0, bytes: utf8Bytes(text), source: 0, changed: 0 };
  // DG-142: the included revision texts charged against `limits.sourceBytes`,
  // keyed as `parseOf` keys its parses (a revision without an id is charged
  // every time, as it is parsed every time).
  const charged = new Map();
  const sourceCost = (hit) => {
    const key = hit.target.revisionId;
    return key != null && charged.get(key) === hit.text
      ? 0
      : utf8Bytes(hit.text);
  };
  const charge = (hit, cost) => {
    if (cost === 0) return;
    totals.source += cost;
    if (hit.target.revisionId != null)
      charged.set(hit.target.revisionId, hit.text);
  };
  // DG-142: one parse (and one override-container scan) per revision text
  // within this call, however many sections of it are included.
  const parses = new Map();
  const parseOf = (source, sourceRevisionId) => {
    const known =
      sourceRevisionId == null ? null : parses.get(sourceRevisionId);
    if (known && known.source === source) return known;
    const fresh = {
      source,
      parsed: parseDocumentBody(source, documentBodyStart(source)),
      containers: null,
    };
    if (sourceRevisionId != null) parses.set(sourceRevisionId, fresh);
    return fresh;
  };
  // DG-540: one board load per revision text within this call, however many
  // scoped `::whiteboard` figures show it.
  const boards = new Map();
  const boardOf = (hit) => {
    const key = hit.target.revisionId;
    const known = key == null ? null : boards.get(key);
    if (known && known.source === hit.text) return known.loaded;
    const loaded = { board: loadWhiteboard(hit.text).board };
    if (key != null) boards.set(key, { source: hit.text, loaded });
    return loaded;
  };
  const root = {};
  const embeds = await walk(text, pins, path, 0, revisionId, null, root, given);
  for (const job of imageJobs) job.holder.images = await images(job);
  const blocks = blockViews?.length ? await views(blockViews) : [];
  return {
    embeds: blocks.length
      ? [...embeds, ...blocks].sort((a, b) => a.directive - b.directive)
      : embeds,
    ...(image ? { images: root.images } : {}),
    changedSinceApproval: totals.changed,
  };
  // DG-165: the diagram each pinned diagram view block draws, as a ::diagram naming it would.
  async function views(list) {
    const parsed = parseDocumentBody(text, documentBodyStart(text));
    const drawn = new Map(list.map((view) => [view.blockId, view.documentId]));
    const pinned = new Map(pins.map((pin) => [pin.reference, pin]));
    const out = [];
    for (const { blockId, directives } of referencedBlocks(parsed)) {
      const documentId = drawn.get(blockId);
      if (!documentId) continue;
      const reference = `ws/${documentId}`;
      const hit = await lookup({
        documentId,
        pin: pinned.get(reference) ?? null,
        directive: null,
      });
      const shown = hit && blockViewAccepts(hit.target.kind);
      for (const directive of directives) {
        const entry = { directive, name: "diagram", reference };
        if (!shown) {
          out.push({ ...entry, status: "restricted" });
          continue;
        }
        if (hit.target.changedSinceApproval === true) totals.changed++;
        out.push({ ...entry, status: hit.status, target: hit.target });
      }
    }
    return out;
  }
  async function images({ own, pinned, ranges }) {
    own.images ??= documentWorkspaceImages(own.source, own.parsed);
    const order = [];
    for (const { id, range } of own.images) {
      if (
        ranges &&
        !ranges.some(([from, to]) => range[0] >= from && range[0] < to)
      )
        continue;
      if (!order.includes(id)) order.push(id);
      if (order.length >= MAX_DOCUMENT_PINS) break;
    }
    const out = [];
    for (const id of order) {
      const reference = `ws/${id}`;
      const hit = await lookup({
        documentId: id,
        pin: pinned.get(reference) ?? null,
        directive: null,
      });
      if (!hit || !imageAccepts(hit.target.kind)) {
        out.push({ reference, status: "restricted" });
        continue;
      }
      const size = utf8Bytes(hit.text);
      if (totals.bytes + size > limits.resolvedBytes) {
        out.push({ reference, status: "over-budget" });
        continue;
      }
      totals.bytes += size;
      if (hit.target.changedSinceApproval === true) totals.changed++;
      out.push({
        reference,
        status: hit.status,
        target: hit.target,
        image: await image(hit),
      });
    }
    return out;
  }
  async function walk(
    source,
    sourcePins,
    onPath,
    depth,
    sourceRevisionId,
    ranges = null,
    holder = null,
    listed = null,
  ) {
    const own = parseOf(source, sourceRevisionId),
      parsed = own.parsed,
      pinned = new Map(sourcePins.map((pin) => [pin.reference, pin]));
    if (image && holder) imageJobs.push({ holder, own, pinned, ranges });
    if (override && !own.containers)
      own.containers = new Map(
        overrideContainers(source, parsed).map((c) => [c.index, c]),
      );
    const containers = own.containers ?? new Map(),
      out = [];
    for (const [index, directive] of parsed.directives.entries()) {
      const slide = story && depth === 0 && directive.name === "slide";
      if (!slide && !EMBED_DIRECTIVES.includes(directive.name)) continue;
      // DG-142/146: only the directives inside the included stretches.
      const at = directive.range[0];
      if (ranges && !ranges.some(([start, end]) => at >= start && at < end))
        continue;
      if (
        directive.name === "chart-asset" &&
        listed?.has(directive.attributes.ref)
      )
        continue;
      // Every embed directive counts, as in the parser's own per-document limit.
      totals.embeds++;
      // A `::slide` is no Markdown directive: the parser gives it no reference of its own.
      const ref = slide
        ? documentReferenceOf(directive.attributes.ref ?? "")
        : directive.ref;
      if (ref?.form !== "ws") continue;
      const entry = {
          directive: index,
          name: directive.name,
          reference: directive.attributes.ref,
          ...(slide ? { n: directive.attributes.n ?? "1" } : {}),
        },
        settle = (status) => out.push({ ...entry, status }),
        id = ref.documentId,
        include = directive.name === "include";
      if (totals.embeds > limits.embeds) {
        settle("over-budget");
        continue;
      }
      if (include && onPath.includes(id)) {
        settle("cycle");
        continue;
      }
      if (include && depth >= limits.includeDepth) {
        settle("too-deep");
        continue;
      }
      let hit = await lookup({
        documentId: id,
        pin: pinned.get(`ws/${id}`) ?? null,
        directive,
      });
      if (!hit || !directiveAccepts(directive, hit.target.kind)) {
        settle("restricted");
        continue;
      }
      // DG-258 (RS-22 contract §10): an include of a product's documentation
      // is the document its `defaults.documentation` names, through the
      // product's own pin of it, included whole; the entry names the product
      // in `via`. No documentation, or one the reader cannot read, is
      // `restricted`. DG-443: a product text past the YAML write bounds a
      // product save holds (safe-yaml.mjs `yamlWriteProblem`; one stored
      // before DG-64 may be) is never parsed: it names no documentation.
      let via = null;
      if (include && hit.target.kind === "product") {
        via = { documentId: hit.target.documentId, kind: "product" };
        const docId =
          yamlWriteProblem(hit.text) === null
            ? wsDocumentId(
                inspectProductDescriptor(hit.text).product?.defaults
                  ?.documentation,
              )
            : null;
        if (docId && onPath.includes(docId)) {
          settle("cycle");
          continue;
        }
        hit = docId
          ? await lookup({
              documentId: docId,
              pin: hit.pins.find((p) => p.reference === `ws/${docId}`) ?? null,
              directive,
            })
          : null;
        if (!hit || hit.target.kind !== "doc") {
          settle("restricted");
          continue;
        }
        hit = { ...hit, path: [via.documentId, ...hit.path] };
      }
      // DG-224: the scenes a readable story part shows (story-parts.mjs).
      let parts = null;
      if (
        storyPart &&
        (slide || STORY_PART_DIRECTIVES.includes(directive.name)) &&
        hit.status !== "withdrawn"
      ) {
        parts = await storyPart({ directive, hit });
        if (!parts) {
          settle("over-budget");
          continue;
        }
      }
      const nests = include && hit.follows;
      // DG-142: a section include walks and counts only its section. DG-146:
      // a part include of a document only that part's body.
      const section = nests ? directive.attributes.section : undefined;
      const part = nests && !via ? directive.attributes.part : undefined;
      const cut = section !== undefined || part !== undefined;
      let stretches = null;
      if (nests) {
        // DG-142: the source budget, before anything parses the included text.
        const cost = sourceCost(hit);
        if (totals.source + cost > limits.sourceBytes) {
          settle("over-budget");
          continue;
        }
        // Finding a section or a part, or the parts of a whole bundle,
        // parses the whole text: charged now.
        const parsesNow = cut || mayHoldParts(hit.text);
        if (parsesNow) {
          charge(hit, cost);
          stretches = includedStretches(
            hit.text,
            { section, part },
            parseOf(hit.text, hit.target.revisionId).parsed,
          );
        }
        let size = 0;
        if (!parsesNow) size = utf8Bytes(hit.text);
        else if (stretches) {
          // A whole include also counts the document's own front matter (DG-142).
          if (!cut)
            size = utf8Bytes(hit.text.slice(0, documentBodyStart(hit.text)));
          for (const [from, to] of stretches)
            size += utf8Bytes(hit.text.slice(from, to));
          // The expansion joins the stretches with INCLUDE_JOIN: counted too.
          size += utf8Bytes(INCLUDE_JOIN) * Math.max(0, stretches.length - 1);
        }
        if (totals.bytes + size > limits.resolvedBytes) {
          settle("over-budget");
          continue;
        }
        totals.bytes += size;
        // A whole include's text is parsed by the walk below: charged now.
        if (!parsesNow) charge(hit, cost);
      }
      if (hit.target.changedSinceApproval === true) totals.changed++;
      const resolved = {
        ...entry,
        status: hit.status,
        target: hit.target,
        ...(via ? { via } : {}),
        ...(parts ?? {}),
      };
      // DG-540: a readable scoped `::whiteboard` says whether the revision it
      // resolves to still has the part its scope names (a frame, a named
      // area, every step; a rectangle always): `found` false is the figure's
      // removed state. Only a readable entry carries it, so a restricted one
      // names no scope.
      if (directive.name === "whiteboard" && directive.fragment?.scope)
        resolved.scope = {
          value: directive.attributes.scope,
          found: boardScopeFound(
            hit.text,
            directive.fragment.scope,
            boardOf(hit),
          ),
        };
      if (containers.has(index))
        resolved.override = await override({
          revisionId: sourceRevisionId,
          container: containers.get(index),
          hit,
        });
      out.push(resolved);
      if (nests && cut && !stretches) {
        resolved.embeds = [];
        if (image) resolved.images = [];
      } else if (nests)
        resolved.embeds = await walk(
          hit.text,
          hit.pins,
          [...onPath, ...hit.path],
          depth + 1,
          hit.target.revisionId,
          // Only the stretches shown; a text without `::part` is walked whole.
          stretches,
          resolved,
          hit.given,
        );
    }
    return out;
  }
}

/** The fixed save-time messages; they name no part and carry nothing of one. */
export const BUDGET_MESSAGES = Object.freeze({
  cycle:
    "This include leads back to a document already on its include path: remove the include or the one that leads back.",
  depth: `Includes nest at most ${DOCUMENT_BUDGETS.includeDepth} levels deep: this include leads deeper.`,
  size: `A document with its includes holds at most ${DOCUMENT_BUDGETS.embeds} embeds and ${DOCUMENT_BUDGETS.resolvedBytes} bytes of resolved Markdown, and draws on at most ${DOCUMENT_BUDGETS.sourceBytes} bytes of included documents: this one leads past that.`,
});
const BUDGET_CODES = Object.freeze({
  cycle: ["ref-cycle", BUDGET_MESSAGES.cycle],
  "too-deep": ["ref-depth", BUDGET_MESSAGES.depth],
  "over-budget": ["out-of-range", BUDGET_MESSAGES.size],
});

/**
 * The save-time budget diagnostics of a resolved tree: each root directive
 * whose own status or any nested one is `cycle`, `too-deep` or
 * `over-budget` gets the matching error at its opening line; `out-of-range`
 * only at the first root directive that crosses a budget, and not when the
 * root alone already holds more embeds than the parser allows (the parser
 * reports that). `existing` diagnostics with the same code and range are
 * not repeated.
 */
export function budgetDiagnostics({
  text,
  embeds,
  existing = [],
  budgets = DOCUMENT_BUDGETS,
}) {
  const parsed = parseDocumentBody(text, documentBodyStart(text)),
    rootEmbeds = parsed.directives.filter((d) =>
      EMBED_DIRECTIVES.includes(d.name),
    ).length,
    seen = new Set(
      existing.map((d) => JSON.stringify([d.code, d.range ?? null])),
    ),
    out = [];
  let crossed = rootEmbeds > budgetsOf(budgets).embeds;
  const statuses = (embed, found = new Set()) => {
    found.add(embed.status);
    for (const nested of embed.embeds ?? []) statuses(nested, found);
    return found;
  };
  for (const embed of embeds) {
    const found = statuses(embed),
      range = parsed.directives[embed.directive].headRange;
    for (const status of ["cycle", "too-deep", "over-budget"]) {
      if (!found.has(status)) continue;
      if (status === "over-budget") {
        if (crossed) continue;
        crossed = true;
      }
      const [code, message] = BUDGET_CODES[status],
        key = JSON.stringify([code, range]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(referenceDiagnostic(code, "error", message, range));
    }
  }
  return out;
}

/**
 * The resolver over the store: the two reads (`revisionReferences`,
 * `publicationReferences`) and the save-time `saveDiagnostics`, all through
 * `createSourceSelection`'s `selected`, the same authority a pin is derived
 * with. Every probe is memoized for one request.
 */
export function createDocumentResolution(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c });
  let content, storyPartsModule;

  /** Null instead of a part-level refusal; infrastructure failures propagate. */
  async function quietly(fn) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof StoreError) || INFRASTRUCTURE.has(e.code)) throw e;
      return null;
    }
  }
  function title(p) {
    const metadata = p.displayMetadata;
    return metadata?.status === "recorded" && typeof metadata.title === "string"
      ? metadata.title
      : "Published document";
  }
  /**
   * One readable part. `facts` are the policy facts that authorized it (they
   * hold the part's document and its owner's subject); `provenance()` reads
   * from them, without a query, the DG-142 fields an `::include` of a
   * document adds to its target: the document's owner (as the published
   * list and its Access panel show it) and, with a publication, its number.
   * A missing owner or a malformed number fails closed (503), never quietly.
   */
  function hit(status, row, r, p, displayTitle, facts) {
    return {
      status,
      target: {
        documentId: row.id,
        kind: row.kind,
        title: displayTitle,
        revisionId: r.id,
        publicationId: p?.id ?? null,
      },
      follows: assetKind(row.kind)?.references === "follow",
      text: r.yaml,
      pins: r.dependencies ?? [],
      // DG-469: when the resolved revision was saved (the stale-pin list's head time).
      createdAt: r.createdAt,
      // DG-145: the image objects the revision links (an Image asset links one).
      assetIds: r.assetIds ?? [],
      path: [...new Set([row.id, r.documentId])],
      // DG-557: what the chart history converts the text of; the title a
      // reader of the publication knows, as read-services.mjs gives it.
      source: {
        document: {
          id: row.id,
          kind: row.kind,
          title: p ? (p.displayMetadata?.title ?? "") : displayTitle,
          headRevisionId: row.headRevisionId,
        },
        revision: r,
      },
      provenance() {
        const owner = facts.subjects[facts.documents[row.id]?.ownerId];
        if (!owner || typeof owner.displayName !== "string") factFailure();
        return {
          owner: { id: owner.id, displayName: owner.displayName },
          ...(p ? { publicationNumber: publicationNumber(p.number) } : {}),
        };
      },
    };
  }
  /** A stored publication number as an integer; anything else fails closed. */
  function publicationNumber(value) {
    if (
      !/^[1-9][0-9]*$/.test(String(value)) ||
      BigInt(value) > BigInt(Number.MAX_SAFE_INTEGER)
    )
      factFailure();
    return Number(value);
  }

  /**
   * DG-557: `{ text, given }` of an authorized revision as its own read answers
   * it: an earlier one with its old charts converted, `given` the references of
   * those charts; else the stored text and null. `keep` as `convert` takes it:
   * a publication is answered with `PLACEHOLDERS`, as read-services.mjs does.
   */
  async function answered(charts, document, revision, keep) {
    const converted = await charts.convert(document, revision, keep);
    return converted
      ? {
          text: converted.yaml,
          given: new Set(converted.convertedCharts.map((c) => c.reference)),
        }
      : { text: revision.yaml, given: null };
  }
  /** The opt-in of `convertCharts`, as read-services.mjs reads it. */
  const convertsCharts = (convertCharts) => {
    if (convertCharts !== undefined && typeof convertCharts !== "boolean")
      throw new StoreError("invalid-input");
    return convertCharts === true;
  };

  /**
   * The probes of `partStatus` for one reader, transaction and request. With
   * `charts` (DG-557) the text of an included document is the one its own read
   * answers: a revision's always, a publication's with `publications`.
   */
  function probes(
    tx,
    actor,
    state,
    { charts = null, publications = false } = {},
  ) {
    const memo = new Map();
    const once = (key, fn) => {
      if (!memo.has(key)) memo.set(key, fn());
      return memo.get(key);
    };
    const row = (id) =>
      once(`row:${id}`, () => quietly(() => tx.documents.get(id)));
    const kindOf = (r) => assetKind(r.kind)?.dependencySource ?? null;
    const publication = (id, publicationId) =>
      once(`publication:${id}:${publicationId}`, async () => {
        const target = await row(id);
        if (!target || target.deletedAt != null || !kindOf(target)) return null;
        return quietly(async () => {
          const got = await sources.selected(
            tx,
            actor,
            state,
            { type: "publication", publicationId },
            kindOf(target),
          );
          return got.p.documentId === id
            ? hit("published", target, got.r, got.p, title(got.p), got.f)
            : null;
        });
      });
    const draft = (id, revisionId) =>
      once(`draft:${id}:${revisionId}`, async () => {
        const target = await row(id);
        if (!target || target.deletedAt != null || !kindOf(target)) return null;
        return quietly(async () => {
          const got = await sources.selected(
            tx,
            actor,
            state,
            {
              type: "revision",
              documentId: id,
              revisionId: revisionId ?? target.headRevisionId,
            },
            kindOf(target),
          );
          return got.d.id === id
            ? hit("draft", target, got.r, null, got.d.title, got.f)
            : null;
        });
      });
    const withdrawn = (id, pin) =>
      once(`withdrawn:${id}:${pin.authority.publicationId}`, async () => {
        const target = await row(id),
          publicationId = pin.authority.publicationId;
        if (!target || target.deletedAt == null || !kindOf(target)) return null;
        return quietly(async () => {
          // The tombstone and the pinned publication, read the way a
          // restore reads them; the reader needs no right to the trash.
          const facts = await c.load(
            tx,
            actor,
            state,
            "document.deleted.read",
            { kind: "document", id },
            { view: "publication", publicationId },
          );
          const tombstone = facts.documents[id],
            p = facts.publications[publicationId];
          if (
            !tombstone ||
            tombstone.deletedAt == null ||
            p?.documentId !== id ||
            !facts.revisions[p.revisionId]
          )
            return null;
          // Prospective facts, as the restore rule builds them: could the
          // reader read this publication were the part not in the trash?
          const prospective = {
            ...facts,
            documents: outOfTrash(facts.documents, id),
          };
          const decision = evaluatePolicy({
            facts: prospective,
            actor,
            now: state.now,
            action: "publication.read",
            resource: { kind: "publication", id: publicationId },
            operation: {},
          });
          if (!decision.allowed) {
            if (
              ["policy-unavailable", "capacity-exceeded"].includes(
                decision.code,
              )
            )
              throw new StoreError("unavailable");
            return null;
          }
          // DG-543: a board merged into another keeps the publications consumers pinned:
          // they show as published, their content read as before (facts.mjs
          // `mergedPublication`).
          const merged =
            target.kind === "whiteboard" &&
            (await tx.whiteboardMerges?.retiredInto(id));
          return hit(
            merged ? "published" : "withdrawn",
            target,
            facts.revisions[p.revisionId],
            p,
            title(p),
            facts,
          );
        });
      });
    // `rootId`: the document being read, whose own charts follow its draft.
    const lookupOf =
      (view, rootId = null) =>
      async ({ documentId, pin, directive }) => {
        const found = await partStatus(view, pin, {
          current: async () => {
            const target = await row(documentId);
            return target?.publicationId
              ? publication(documentId, target.publicationId)
              : null;
          },
          publication: (publicationId) =>
            publication(documentId, publicationId),
          draft: (revisionId) => draft(documentId, revisionId),
          withdrawn: (sealed) => withdrawn(documentId, sealed),
          own: async () => ownedBy(await row(documentId), rootId),
        });
        // DG-142: only a readable `::include` of a document gains its owner
        // and publication number; every other target is left as it is. The
        // memoized hit is shared across directives, so it is copied, never
        // changed. A restricted part (null) carries nothing.
        if (
          !found ||
          directive?.name !== "include" ||
          found.target.kind !== "doc"
        )
          return found;
        const { document, revision } = found.source;
        return {
          ...found,
          ...(charts && (publications || found.target.publicationId === null)
            ? await answered(
                charts,
                document,
                revision,
                found.target.publicationId === null ? RECORDED : PLACEHOLDERS,
              )
            : {}),
          target: { ...found.target, ...found.provenance() },
        };
      };
    /**
     * DG-224: the `storyPart` hook of `resolveEmbeds` in `view`, over these same probes
     * (story-parts.mjs, loaded on first use: it imports the story resolver, which imports this
     * module, so a static import would close a cycle).
     */
    lookupOf.storyPart = async (view) => {
      storyPartsModule ??= import("./story-parts.mjs");
      const { createStoryParts, storyPartLookup } = await storyPartsModule;
      return createStoryParts({
        lookup: storyPartLookup(view, { row, publication, draft, withdrawn }),
      });
    };
    return lookupOf;
  }

  /**
   * DG-138: the `override` of `resolveEmbeds` for one reader, transaction and
   * request. `sourceChanged` is true exactly when the containing revision's
   * row for the container has a source hash and the embed's target revision
   * hashes its source text differently. Only then is the basis named, at most
   * one way: `basisRevisionId` when the basis is a revision of the part's own
   * document the reader may read as the revision snapshot route authorizes it
   * (history.read); else `basisPublicationId` when a publication of the part
   * has the basis as its revision (a proposal from a private copy publishes
   * the copy's revision) and the reader may read it as the publication
   * snapshot route authorizes it (publication.read); else neither. An
   * authorization check over the read budget counts as not readable. Each
   * part revision is read once, each row set listed once, each basis and
   * publication authorized once.
   */
  function overrides(tx, actor, state) {
    content ??= config.contentCompatibility ?? createContentCompatibility();
    const hashes = overrideSourceHashes(content),
      memo = new Map();
    const once = (key, fn) => {
      if (!memo.has(key)) memo.set(key, fn());
      return memo.get(key);
    };
    const rowsOf = (revisionId) =>
      once(`rows:${revisionId}`, async () =>
        revisionId && tx.overrideBases
          ? new Map(
              (await tx.overrideBases.list(revisionId)).map((row) => [
                overrideKey(row),
                row,
              ]),
            )
          : new Map(),
      );
    // Whether the reader may take `action` on `resource`; a check over the
    // read budget is not readable rather than a failed references read.
    const allowed = async (action, resource) => {
      try {
        return (
          (await quietly(async () => {
            const facts = await c.load(tx, actor, state, action, resource, {
              render: true,
            });
            c.decide(facts, actor, state.now, action, resource, {
              render: true,
            });
            return true;
          })) === true
        );
      } catch (e) {
        if (e?.code === "read-budget-exceeded") return false;
        throw e;
      }
    };
    const basisOf = (documentId, revisionId) =>
      once(`basis:${documentId}:${revisionId}`, async () => {
        if (!revisionId) return {};
        if (
          await allowed("history.read", {
            kind: "document",
            id: documentId,
            revisionId,
          })
        )
          return { basisRevisionId: revisionId };
        const ids = tx.overrideBases?.basisPublications
          ? await tx.overrideBases.basisPublications(documentId, revisionId)
          : [];
        for (const id of ids)
          if (
            await once(`publication:${id}`, () =>
              allowed("publication.read", { kind: "publication", id }),
            )
          )
            return { basisPublicationId: id };
        return {};
      });
    return async ({ revisionId, container, hit }) => {
      const row = (await rowsOf(revisionId)).get(overrideKey(container));
      if (!row?.sourceHash) return { sourceChanged: false };
      // Without an override engine no hash exists to compare: never flag.
      const engine = await once("engine", () =>
        overrideEngineOf(content).catch((cause) => {
          throw new StoreError("unavailable", { cause });
        }),
      );
      if (!engine) return { sourceChanged: false };
      // DG-440: a target part past the YAML bounds (stored before DG-64) is never parsed, so
      // its source text cannot be compared: never flagged. A readable part that lacks the
      // step or element still counts as changed.
      if (
        once(`bounds:${hit.target.revisionId}`, () =>
          overridePartPastBounds(hit.text),
        )
      )
        return { sourceChanged: false };
      const now = await hashes(
        hit.target.revisionId,
        hit.text,
        container,
      ).catch((cause) => {
        throw new StoreError("unavailable", { cause });
      });
      if (now === row.sourceHash) return { sourceChanged: false };
      return {
        sourceChanged: true,
        ...(await basisOf(hit.target.documentId, row.basisRevisionId)),
      };
    };
  }

  /**
   * DG-145: the `image` of a resolved Image asset entry for one request: the
   * one image object its revision links (`assetId`) and that object's stored
   * content type, plus the descriptor's title, alt, caption and credit when
   * the revision's descriptor passes `inspectImageDescriptor` (none of them
   * otherwise; DG-443: nor for a descriptor past the YAML write bounds an image
   * save holds, safe-yaml.mjs `yamlWriteProblem`, which is never parsed: one
   * stored before DG-64 may be). A revision that does not link exactly one stored object fails
   * closed (503): the server keeps that link on every save. One object read
   * per distinct revision.
   */
  function imageDescriber(tx) {
    const memo = new Map();
    return (hit) => {
      const key = hit.target.revisionId;
      if (!memo.has(key)) memo.set(key, describe(hit));
      return memo.get(key);
    };
    async function describe(hit) {
      if (hit.assetIds.length !== 1) throw new StoreError("unavailable");
      const [assetId] = hit.assetIds;
      let object;
      try {
        object = await tx.assets.get(assetId);
      } catch (e) {
        if (e?.code === "not-found") throw new StoreError("unavailable");
        throw e;
      }
      if (typeof object?.contentType !== "string")
        throw new StoreError("unavailable");
      const out = { assetId, contentType: object.contentType };
      if (
        yamlWriteProblem(hit.text) === null &&
        inspectImageDescriptor(hit.text).valid
      ) {
        const read = safeYaml(hit.text);
        for (const key of Object.keys(IMAGE_DESCRIPTOR_TEXT_LIMITS))
          if (read.ok && typeof read.value[key] === "string")
            out[key] = read.value[key];
      }
      return out;
    }
  }

  /**
   * DG-469: whether `actor` may save a new revision of `documentId` (`document.write`, as the
   * save route decides it). A refusal, and a check over the read budget, is false; any other
   * infrastructure failure propagates.
   */
  async function mayWrite(tx, actor, state, documentId) {
    const resource = { kind: "document", id: documentId };
    try {
      return (
        (await quietly(async () => {
          const facts = await c.load(
            tx,
            actor,
            state,
            "document.write",
            resource,
          );
          c.decide(facts, actor, state.now, "document.write", resource);
          return true;
        })) === true
      );
    } catch (e) {
      if (e?.code === "read-budget-exceeded") return false;
      throw e;
    }
  }

  /**
   * DG-469: the stale pins of one revision for one reader. A pin is stale when the target's
   * head for this reader, what `revision-live` resolves (its current publication the reader may
   * read, else its head draft the reader may author) and what a save by this reader would pin
   * now (source-selection.mjs `readableTarget`), is another revision than the pinned one. A
   * target the reader cannot read (unknown, unreadable or trashed: no head, or `withdrawn`) has
   * no row and is never named. Neither is a head draft of a private item that a shared
   * document (`excludePrivate`) could not pin (the save refuses it, `publishFirst`). With
   * `older`, only a pin saved before its head is kept (a proposal's review). A row carries only
   * the reference, the target's id and pin kind, and the pinned and head revision ids,
   * publication ids and save times: nothing of the target's content.
   *
   * DG-574: a chart of `documentId` itself needs no such row for its editor, since submitting
   * the document takes the chart's newest saved state along. With `older` it has one, against
   * its head: the approver publishes the pinned state, not what was saved since.
   */
  async function staleRows(
    tx,
    actor,
    state,
    { documentId, pins, excludePrivate, older = false },
  ) {
    const live = probes(tx, actor, state)("revision-live", documentId);
    const rows = [];
    for (const pin of (pins ?? []).slice(0, MAX_DOCUMENT_PINS)) {
      if (typeof pin?.documentId !== "string") continue;
      if (
        pin.kind === OWNED_KIND &&
        !older &&
        ownedBy(
          await quietly(() => tx.documents.get(pin.documentId)),
          documentId,
        )
      )
        continue;
      const head = await live({ documentId: pin.documentId, pin });
      if (!head || (head.status !== "published" && head.status !== "draft"))
        continue;
      if (head.target.revisionId === pin.revisionId) continue;
      if (excludePrivate && head.status === "draft") {
        const target = await quietly(() => tx.documents.get(pin.documentId));
        if (!target || target.visibility === "private") continue;
      }
      // A pinned revision that cannot be read leaves out its row, never the whole answer.
      const pinned = await quietly(() => tx.revisions.get(pin.revisionId));
      if (!pinned) continue;
      const pinnedAt = isoTime(pinned?.createdAt),
        headAt = isoTime(head.createdAt);
      if (older && !(Date.parse(pinnedAt) < Date.parse(headAt))) continue;
      rows.push({
        reference: `ws/${pin.documentId}`,
        documentId: pin.documentId,
        kind: pin.kind,
        pinned: {
          revisionId: pin.revisionId,
          publicationId: isPublicationPin(pin)
            ? pin.authority.publicationId
            : null,
          createdAt: pinnedAt,
        },
        head: {
          status: head.status,
          revisionId: head.target.revisionId,
          publicationId: head.target.publicationId ?? null,
          createdAt: headAt,
        },
      });
    }
    // One order whatever order the revision stored its pins in: by target document id.
    return rows.sort((a, b) =>
      a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0,
    );
  }

  /** Read-service error mapping (read-services `guard`): a missing or unreadable root is not-found. */
  async function guard(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e?.code === "read-budget-exceeded")
        throw new StoreError("capacity-exceeded");
      throw e;
    }
  }
  function requireFollows(kind) {
    // Story bodies use the same inline-part resolver as documents. Their envelope's
    // scenes and shared sections remain the story manifest's responsibility.
    if (assetKind(kind)?.references !== "follow")
      throw new StoreError("not-found");
  }
  function respond(model) {
    validateManagedModel("DocumentReferences", model);
    return model;
  }
  /**
   * DG-165: the diagram view blocks a Markdown document's revision `r` pins (none for any other
   * kind); the block revisions are the pinned ones in every view, so a block edited since is
   * seen only after the next save (and, for a publication's readers, its publication).
   */
  const blockViewsOf = (tx, d, r) =>
    d.kind === "doc"
      ? revisionBlockViews(tx, { revisionId: r.id, text: r.yaml })
      : null;

  /**
   * The references of one revision; `answer(model, document, text)` shapes the result. DG-557:
   * they are those of the text the revision's own read answers (history-services.mjs): an earlier
   * one with its old charts converted. `convertCharts: true` says the caller reads publications
   * converted too (read-services.mjs), for the documents it includes.
   */
  function readRevision(
    { actor, documentId, revisionId, view = "live", convertCharts },
    answer = respond,
  ) {
    requireUuid(documentId);
    requireUuid(revisionId);
    const publications = convertsCharts(convertCharts);
    if (!VIEWS.revision.includes(view)) throw new StoreError("invalid-input");
    return guard(() =>
      c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          resource = { kind: "document", id: documentId, revisionId },
          facts = await c.load(tx, actor, state, "history.read", resource, {
            render: true,
            partial: true,
          });
        // Authorized exactly as the revision snapshot, which (DG-301) a
        // part the reader cannot read does not fail; its embed resolves
        // as not available through the quiet probes below.
        c.decide(facts, actor, state.now, "history.read", resource, {
          render: true,
          partial: true,
        });
        const d = facts.documents[documentId],
          r = facts.revisions[revisionId];
        if (!d || !r || r.documentId !== documentId)
          throw new StoreError("not-found");
        requireFollows(d.kind);
        const charts = createChartHistory(tx),
          { text, given } = await answered(charts, d, r, RECORDED),
          probe = probes(tx, actor, state, { charts, publications });
        const resolved = await resolveEmbeds({
          text: d.kind === "story" ? storyInlineReferenceText(text) : text,
          given,
          pins: r.dependencies ?? [],
          path: [documentId],
          lookup: probe(`revision-${view}`, documentId),
          revisionId,
          override: overrides(tx, actor, state),
          image: imageDescriber(tx),
          storyPart: await probe.storyPart(`revision-${view}`),
          story: d.kind === "story",
          blockViews: await blockViewsOf(tx, d, r),
        });
        // DG-469: a Markdown document's stale pins, for a person who may save it only.
        // DG-554 (1.71.0): a story's too (its envelope's and its slides' pins).
        // A render job's read (`onSlides`) answers embeds only: none are computed for it.
        const stalePins =
          answer !== onSlides &&
          (d.kind === "doc" || d.kind === "story") &&
          (await mayWrite(tx, actor, state, documentId))
            ? await staleRows(tx, actor, state, {
                documentId,
                pins: r.dependencies ?? [],
                excludePrivate: d.visibility !== "private",
              })
            : null;
        return answer(
          {
            view,
            documentId,
            revisionId,
            publicationId: null,
            changedSinceApproval: resolved.changedSinceApproval,
            embeds: resolved.embeds,
            images: resolved.images,
            ...(stalePins ? { stalePins } : {}),
          },
          d,
          text,
        );
      }),
    );
  }
  /**
   * The references of one publication; `answer` as in `readRevision`. DG-557: of the stored text,
   * and with `convertCharts: true` of the text the publication's reads answer under that option.
   */
  function readPublication(
    { actor, publicationId, view = "live", convertCharts },
    answer = respond,
  ) {
    requireUuid(publicationId);
    const publications = convertsCharts(convertCharts);
    if (!VIEWS.publication.includes(view))
      throw new StoreError("invalid-input");
    return guard(() =>
      c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          resource = { kind: "publication", id: publicationId },
          facts = await c.load(tx, actor, state, "publication.read", resource, {
            render: true,
          });
        // Authorized exactly as the publication snapshot.
        c.decide(facts, actor, state.now, "publication.read", resource, {
          render: true,
        });
        const p = facts.publications[publicationId],
          r = p && facts.revisions[p.revisionId],
          d = p && facts.documents[p.documentId];
        if (!p || !r || !d) throw new StoreError("not-found");
        requireFollows(d.kind);
        // The sealed pins: approval copies the published revision's pins
        // unchanged into publication_dependencies (repositories/platform.mjs).
        const charts = createChartHistory(tx),
          { text, given } = publications
            ? await answered(
                charts,
                { ...d, title: p.displayMetadata?.title ?? "" },
                r,
                PLACEHOLDERS,
              )
            : { text: r.yaml, given: null },
          probe = probes(tx, actor, state, { charts, publications });
        const resolved = await resolveEmbeds({
          text: d.kind === "story" ? storyInlineReferenceText(text) : text,
          given,
          pins: r.dependencies ?? [],
          path: [...new Set([p.documentId, p.revisionDocumentId])],
          lookup: probe(`publication-${view}`),
          revisionId: p.revisionId,
          override: overrides(tx, actor, state),
          image: imageDescriber(tx),
          storyPart: await probe.storyPart(`publication-${view}`),
          story: d.kind === "story",
          blockViews: await blockViewsOf(tx, d, r),
        });
        return answer(
          {
            view,
            documentId: p.documentId,
            revisionId: p.revisionId,
            publicationId,
            changedSinceApproval: resolved.changedSinceApproval,
            embeds: resolved.embeds,
            images: resolved.images,
          },
          d,
          text,
        );
      }),
    );
  }
  /** A story's embeds with the slide each stands on; any other kind is not-found. */
  function onSlides(model, d, source) {
    respond(model);
    if (d.kind !== "story") throw new StoreError("not-found");
    const text = storyInlineReferenceText(source),
      slides = storyDirectiveSlides(
        source,
        parseDocumentBody(text, documentBodyStart(text)).directives,
      );
    return model.embeds.map((embed) => ({
      slide: slides[embed.directive] ?? null,
      embed,
    }));
  }

  return Object.freeze({
    /** GET /api/v1/documents/{documentId}/revisions/{revisionId}/references. */
    revisionReferences: (input) => readRevision(input),
    /** GET /api/v1/publications/{publicationId}/references. */
    publicationReferences: (input) => readPublication(input),
    /**
     * DG-575: what a story's slides place, as `actor` reads it: the `live` answer of exactly the
     * two reads above (same authorization, same statuses), each root embed with the id of its
     * slide, `[{ slide, embed }]`. With a publication never a draft. For the render grant
     * (story-placed-assets.mjs); no route answers it.
     */
    slideReferences: ({ actor, publicationId, documentId, revisionId }) =>
      publicationId
        ? readPublication({ actor, publicationId }, onSlides)
        : readRevision({ actor, documentId, revisionId }, onSlides),
    /**
     * DG-469: the pins of a Markdown document proposal's submitted revision that are older than
     * their head as the caller (the proposal's reader: its author or a reviewer) reads it, so the
     * approver knows the publication's readers see the pinned revisions (`staleRows` with
     * `older`). Authorized as the review (`proposal.read`); an unknown or unreadable proposal is
     * not-found. Any other kind has none (an empty list).
     */
    proposalStalePins({ actor, proposalId }) {
      requireUuid(proposalId);
      return guard(() =>
        c.store.read(async (tx) => {
          const state = await c.authenticate(tx, actor),
            resource = { kind: "proposal", id: proposalId },
            facts = await c.load(tx, actor, state, "proposal.read", resource, {
              render: true,
            });
          c.decide(facts, actor, state.now, "proposal.read", resource, {
            render: true,
          });
          const p = facts.proposals?.[proposalId],
            d = p && facts.documents[p.submittedDocumentId];
          if (!p || !d) throw new StoreError("not-found");
          if (d.kind !== "doc") return [];
          const r = await tx.revisions.get(p.submittedRevisionId);
          return staleRows(tx, actor, state, {
            documentId: d.id,
            pins: r.dependencies ?? [],
            excludePrivate: false,
            older: true,
          });
        }),
      );
    },
    /**
     * DG-557: what the live view of a publication shows of the part each pin names, as `actor`
     * reads it: `(pin) =>` the hit, or null where it shows none (`partStatus`, the same probes as
     * the reads above). A hit may be `withdrawn` (in the Trash), which readers are drawn no content
     * of, so a caller checks its `status`. In the caller's transaction, each part read once: ask
     * anew after a lock.
     */
    liveParts(tx, actor, state) {
      const lookup = probes(tx, actor, state)("publication-live");
      return (pin) =>
        lookup({
          documentId: pin.authority?.targetDocumentId ?? pin.documentId,
          pin,
          directive: null,
        });
    },
    /**
     * Save-time budgets: the saved text's includes resolved as the saver
     * (revision pinned view, through the pins this save just derived and
     * each part's own pins), in the save's own read transaction. A reference
     * the save did not pin (refused, unknown or unreadable) and a part the
     * saver cannot read are not followed. Returns the diagnostics to add
     * (`budgetDiagnostics`).
     */
    async saveDiagnostics(
      tx,
      actor,
      state,
      { documentId, text, pins, existing = [] },
    ) {
      const resolved = await resolveEmbeds({
        text,
        pins,
        path: documentId ? [documentId] : [],
        lookup: probes(tx, actor, state)("revision-pinned"),
      });
      return budgetDiagnostics({ text, embeds: resolved.embeds, existing });
    },
  });
}
