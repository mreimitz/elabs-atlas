import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, parse, parseDocument } from "yaml";
import { createContentServices } from "./content-services.mjs";
import { DESIGN_SLUGS } from "./design-catalog.mjs";
import { designLayoutProblem, isDocumentDesign } from "./design-layouts.mjs";
import { ZONE_ANCHORS } from "./design-zone-schema.mjs";
import { createAdministratorAuthority } from "./facts.mjs";
import { logSafely } from "./http.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { changeStack } from "./repositories/design-changes.mjs";
import { createReviewServices } from "./review-services.mjs";
import {
  yamlLimitError,
  yamlProblemDiagnostics,
  yamlWriteProblem,
} from "./safe-yaml.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  MAX_THEME_ARTWORK_PIECES,
  themeArtworkFormat,
} from "../../src/spec/theme-artwork-rules.mjs";

/**
 * DG-323 deliverable B (RS-27 concept §3.3 and §7): the DG-178 design changes a tenant made
 * (replaced pictures, added and retired pieces; migrations 035 and 050, frozen by 082) fold
 * into its default theme's `artwork`, once per tenant, as a reviewed theme revision.
 *
 * Placement: the starter run (starter-content-services.mjs, after the release designs are
 * seeded), not the migration. The fold is a theme revision, a proposal and an approval through
 * the content and review services (validation, version step, digest, audit, events, the
 * as-approved records), which SQL cannot write faithfully; the migration only freezes the
 * tables and adds the per-tenant marker (`design_artwork_folds`) that makes the fold
 * idempotent.
 */

/** The audit action of the marker the fold records. */
export const DESIGN_FOLD_AUDIT_ACTION = "admin.design-fold";
/** The summary of the fold's theme revision and proposal. */
export const DESIGN_FOLD_SUMMARY = "Design changes folded into the theme.";
const FAMILY = /^[a-z][a-z0-9-]*$/;

/**
 * DG-441: a published theme or document design text `text` parsed (`parseDocument`), held to
 * the YAML write bounds its kind's save holds (safe-yaml.mjs `YAML_WRITE_LIMITS`) first: a text
 * stored before DG-64 past one is never parsed, and is refused as `invalid-content` with the
 * bound's diagnostics (`yamlLimitError`), as the save of that text would be.
 */
function boundedDocument(text) {
  if (typeof text !== "string") throw new StoreError("invalid-content");
  const found = yamlWriteProblem(text);
  if (found !== null) throw yamlLimitError(yamlProblemDiagnostics(found));
  return parseDocument(text);
}

const grouped = (rows) => {
  const out = new Map();
  for (const row of rows) {
    const list = out.get(row.slug) ?? [];
    list.push(row);
    out.set(row.slug, list);
  }
  return out;
};
const picture = (row) =>
  row?.revision && themeArtworkFormat(row.mediaType)
    ? {
        image: `sha256:${row.revision}`,
        format: themeArtworkFormat(row.mediaType),
      }
    : null;

/**
 * The theme `artwork` overrides the frozen rows (`pieceRows` and `artRows`, oldest first, as
 * the design-changes repository reads them) leave, by slug:
 *
 * - a retired release piece: null (the slug draws nothing);
 * - a release piece whose picture was replaced: `{ image: "sha256:<revision>", format }`;
 * - an added piece still current: its picture now and the values it was added with (label,
 *   family, anchor, size, bleed, tone, description), each kept only while the theme contract
 *   holds it (a stored DG-178 `behind-next` is no theme artwork anchor: it is left out, so it
 *   cannot block the tenant's fold; a page layout's `behind-next` folds as a document zone).
 *
 * A release piece restored to its own picture, and an added piece that was retired or undone,
 * leave nothing: absent from the theme they are what the release (or nothing) is. `release`
 * the release's piece slugs.
 */
export function foldedArtwork({ pieceRows, artRows, release = DESIGN_SLUGS }) {
  const shipped = new Set(release);
  const pieces = grouped(pieceRows);
  const art = grouped(artRows);
  const out = {};
  const slugs = [...new Set([...shipped, ...pieces.keys()])].sort();
  for (const slug of slugs) {
    const top = changeStack(pieces.get(slug) ?? []).at(-1);
    const replaced = picture(art.get(slug)?.at(-1));
    if (shipped.has(slug)) {
      if (top && !top.entry) out[slug] = null;
      else if (replaced) out[slug] = replaced;
      continue;
    }
    if (!top?.entry) continue;
    const own = replaced ?? picture(top);
    if (!own) continue;
    const entry = top.entry;
    const piece = { ...own };
    if (typeof entry.label === "string" && entry.label.trim())
      piece.label = entry.label.trim().slice(0, 80);
    if (typeof entry.family === "string" && FAMILY.test(entry.family))
      piece.family = entry.family.slice(0, 64);
    if (ZONE_ANCHORS.includes(entry.anchor)) piece.anchor = entry.anchor;
    if (typeof entry.bleed === "boolean") piece.bleed = entry.bleed;
    if (typeof entry.size === "number" && entry.size >= 0.05 && entry.size <= 1)
      piece.size = entry.size;
    if (["light", "dark", "any"].includes(entry.tone)) piece.tone = entry.tone;
    if (typeof entry.description === "string" && entry.description)
      piece.description = entry.description.slice(0, 500);
    out[slug] = piece;
  }
  return out;
}

const nextMinor = (version) => {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ""));
  return match ? `${match[1]}.${Number(match[2]) + 1}.0` : null;
};

/**
 * The theme text `published` (a theme manifest's exact text) with `overrides` set under
 * `artwork`, its version one minor up (adding, retiring or replacing a piece is at most a minor
 * step: design-versions.mjs), comments and the rest of the text kept; null when the theme
 * already carries every override (nothing to write). Throws `invalid-content` when the text is
 * not a theme manifest, is past a YAML write bound (DG-441, `yamlLimitError`, never parsed), or
 * the artwork would pass the theme contract's piece limit.
 */
export function foldedThemeText(published, overrides) {
  const doc = boundedDocument(published);
  if (doc.errors.length || typeof doc.get("theme") !== "string")
    throw new StoreError("invalid-content");
  const current = doc.toJS()?.artwork ?? {};
  const changed = Object.entries(overrides).filter(
    ([slug, value]) =>
      !Object.hasOwn(current, slug) || !isDeepStrictEqual(current[slug], value),
  );
  if (!changed.length) return null;
  const version = nextMinor(doc.get("version"));
  if (!version) throw new StoreError("invalid-content");
  if (
    new Set([...Object.keys(current), ...Object.keys(overrides)]).size >
    MAX_THEME_ARTWORK_PIECES
  )
    throw new StoreError("invalid-content");
  if (!doc.has("artwork") || doc.get("artwork") === null)
    doc.set("artwork", doc.createNode({}));
  for (const [slug, value] of changed)
    doc.setIn(["artwork", slug], doc.createNode(value));
  doc.set("version", version);
  return doc.toString();
}

/**
 * What the fold does with its theme's head: `save` the folded text as a new revision, `submit`
 * the head as it is, or `wait` for a person's draft. A head other than the publication whose text
 * is exactly the fold's is an interrupted fold's draft. A proposal's revision must be its
 * proposer's own (`submitFacts`), so only the administrator who saved that draft submits it;
 * another one saves the same text again as their own revision.
 */
export function foldDraftStep({
  headRevisionId,
  publishedRevisionId,
  headText,
  headActorId,
  text,
  actorId,
}) {
  if (headRevisionId === publishedRevisionId) return "save";
  if (headText !== text) return "wait";
  return headActorId === actorId ? "submit" : "save";
}

/** The refusals of a concurrent change: the fold waits for the next run. */
const CONCURRENT = ["conflict", "precondition-failed", "stale-base"];
const requestId = () => `design-fold-${randomUUID()}`;

/**
 * Records a fold's marker once, with its audit entry, in one transaction that rechecks the
 * actor's session and administrator authority first (the revocation-window gate). `record(tx,
 * requestId)` writes the marker and answers whether this run wrote it (false: another run
 * recorded it first, and nothing is audited).
 */
function gatedMark({
  store,
  c,
  administrators,
  actor,
  action,
  resourceId,
  details,
  record,
}) {
  const id = requestId();
  const audit = commandAudit(actor, action, id);
  return store.transaction(async (tx) => {
    const state = await c.authenticate(tx, actor);
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("forbidden");
    if (!(await record(tx, id))) return false;
    await tx.audit.append({ ...audit, resourceId, details });
    return true;
  });
}

/**
 * Saves `text` as a revision of design document `doc` (unless `next` is `submit` or the head is
 * an open fold proposal's), submits it and approves it, through the content and review
 * services as administrator `actor`. `publication` is the document's current publication the
 * fold's text was made from. Refusals propagate (the caller waits on `CONCURRENT` ones).
 */
async function proposeAndApprove({
  store,
  c,
  settings,
  administratorEvidence,
  shippedIcon,
  actor,
  doc,
  publication,
  next,
  text,
  summary,
  comment,
}) {
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon,
  });
  // An earlier run stopped between its submit and approval: its proposal of this very head is
  // approved, by whichever administrator resumes, so no second one stays open beside it.
  let proposalId =
    doc.headRevisionId === publication.revisionId
      ? null
      : await store.read(async (tx) => {
          await c.authenticate(tx, actor);
          return tx.designChanges.openFoldProposal({
            documentId: doc.id,
            revisionId: doc.headRevisionId,
            publicationId: publication.publicationId,
            summary,
          });
        });
  let revisionId = proposalId || next === "submit" ? doc.headRevisionId : null;
  if (!revisionId) {
    await content.save({
      actor,
      documentId: doc.id,
      input: {
        expectedRevisionId: doc.headRevisionId,
        yaml: text,
        schemaVersion: "1",
        summary,
        reviewBasePublicationId: publication.publicationId,
      },
      ifMatch: aggregateEtag({
        tenantId: settings.tenantId,
        kind: "document",
        id: doc.id,
        version: doc.version,
      }),
      requestId: requestId(),
    });
    revisionId = (
      await store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.documents.get(doc.id);
      })
    ).headRevisionId;
  }
  // A person's own proposal of this head (another summary) stays open beside the fold's, which
  // is approved at once (owner decision 2026-11-29, DG-461): `besideOpen` lifts DG-343's one
  // open proposal per revision for this submit only. DG-547: `serverRelease` publishes a packaged
  // design alone; the package backfill at the end of this delivery gives its package a version.
  proposalId ??= (
    await review.submit({
      actor,
      input: {
        targetDocumentId: doc.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: revisionId,
        expectedPublicationId: publication.publicationId,
        summary,
      },
      requestId: requestId(),
      besideOpen: true,
      serverRelease: true,
    })
  ).id;
  const current = await review.proposal({ actor, proposalId });
  await review.approve({
    actor,
    proposalId,
    input: {
      expectedPublicationId: publication.publicationId,
      submittedRevisionId: revisionId,
      comment,
    },
    ifMatch: current.etag,
    idempotencyKey: randomUUID(),
    requestId: requestId(),
    serverRelease: true,
  });
}

/**
 * Folds tenant `tenantId`'s frozen design changes into its default theme as administrator
 * `actor`, once (`design_artwork_folds`). Returns `{ result }`:
 *
 * - `existing`: the tenant was folded before (nothing read further, nothing written);
 * - `waiting`: no default theme yet, it has no live publication, it has an unpublished draft
 *   that is not the fold's own (a person is editing it: the fold waits for their publication),
 *   or a person decided against its proposal (`reason: "decided"`: rejected, changes requested
 *   or withdrawn, the republish's rule, DG-228 D5). The fold neither saves nor proposes again;
 *   a theme publication that carries the changes ends the wait (`nothing`);
 * - `nothing`: no change to fold (or the theme carries them all): the marker alone;
 * - `folded`: the theme revision was saved, submitted and approved, then the marker recorded
 *   (a fold interrupted after its save resumes that draft: its text is exactly the fold's;
 *   `foldDraftStep`; one interrupted after its submit approves that proposal).
 *
 * Refusals other than a concurrent change (`conflict`, `precondition-failed`, `stale-base`,
 * which return `waiting` for the next run) propagate.
 */
export async function foldDesignArtwork({
  store,
  tenantId,
  administratorEvidence,
  actor,
  logger = () => {},
  clock = Date.now,
  shippedIcon = null,
}) {
  const settings = { store, clock, tenantId };
  const c = createServiceContext({ ...settings, administratorEvidence });
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: administratorEvidence,
  });
  const facts = await store.read(async (tx) => {
    await c.authenticate(tx, actor);
    if (await tx.designChanges.fold({ tenantId })) return { existing: true };
    const themeId = (await tx.designRecords.defaults(tenantId)).theme;
    const doc = themeId ? await tx.documents.get(themeId) : null;
    if (!doc?.publicationId) return { waiting: "no-theme" };
    const [publication] = await tx.designRecords.publications([
      doc.publicationId,
    ]);
    if (!publication?.live) return { waiting: "no-theme" };
    const texts = await tx.designRecords.revisionTexts([
      publication.revisionId,
      doc.headRevisionId,
    ]);
    return {
      doc,
      publication,
      published: texts.get(publication.revisionId),
      head: texts.get(doc.headRevisionId),
      headActorId: (await tx.revisions.get(doc.headRevisionId)).actorId,
      decided: await tx.designChanges.foldProposalDecided({
        documentId: doc.id,
        revisionId:
          doc.headRevisionId === publication.revisionId
            ? null
            : doc.headRevisionId,
        summary: DESIGN_FOLD_SUMMARY,
      }),
      overrides: foldedArtwork({
        pieceRows: await tx.designChanges.pieceRows({ tenantId }),
        artRows: await tx.designChanges.artRows({ tenantId }),
      }),
    };
  });
  const log = (result, extra = {}) => {
    logSafely(logger, { event: "design-fold", result, ...extra });
    return { result, ...extra };
  };
  if (facts.existing) return { result: "existing" };
  if (facts.waiting) return log("waiting", { reason: facts.waiting });
  const { doc, publication } = facts;
  const text = foldedThemeText(facts.published, facts.overrides);
  const mark = (themePublicationId) =>
    gatedMark({
      store,
      c,
      administrators,
      actor,
      action: DESIGN_FOLD_AUDIT_ACTION,
      resourceId: tenantId,
      details: { themeDocumentId: doc.id, themePublicationId },
      record: (tx, requestId) =>
        tx.designChanges.recordFold({
          tenantId,
          themeDocumentId: doc.id,
          themePublicationId,
          actorId: actor.id,
          requestId,
        }),
    });
  if (text === null) {
    await mark(null);
    return log("nothing", { pieces: Object.keys(facts.overrides).length });
  }
  if (facts.decided) return log("waiting", { reason: "decided" });
  const next = foldDraftStep({
    headRevisionId: doc.headRevisionId,
    publishedRevisionId: publication.revisionId,
    headText: facts.head,
    headActorId: facts.headActorId,
    text,
    actorId: actor.id,
  });
  if (next === "wait") return log("waiting", { reason: "draft" });
  try {
    await proposeAndApprove({
      store,
      c,
      settings,
      administratorEvidence,
      shippedIcon,
      actor,
      doc,
      publication,
      next,
      text,
      summary: DESIGN_FOLD_SUMMARY,
      comment: "Approved by the design fold.",
    });
  } catch (error) {
    if (CONCURRENT.includes(error?.code))
      return log("waiting", { reason: "concurrent" });
    throw error;
  }
  const after = await store.read(async (tx) => {
    await c.authenticate(tx, actor);
    return tx.documents.get(doc.id);
  });
  await mark(after.publicationId ?? null);
  return log("folded", {
    pieces: Object.keys(facts.overrides).length,
    publicationId: after.publicationId ?? null,
  });
}

/*
 * DG-328 deliverable F (owner decision 2026-11-19, "Carry them over"): the page layouts a
 * tenant moved with DG-178 (`hosted_design_layouts`, migration 035, frozen by 082) are copied
 * once into its stored document designs, so documents keep their look and Design shows the
 * positions documents use. Like the artwork fold it runs from the starter run, as a reviewed
 * document design revision through the content and review services; the marker
 * (`design_layout_folds`, migration 095) is one row per tenant and design.
 */

/** The audit action of a layout fold's marker. */
export const DESIGN_LAYOUT_FOLD_AUDIT_ACTION = "admin.design-layout-fold";
/** The summary of a layout fold's document design revision and proposal. */
export const DESIGN_LAYOUT_FOLD_SUMMARY =
  "Page layout moves folded into the document design.";
const MAX_ZONES = 32;
const round6 = (value) => Math.round(value * 1e6) / 1e6;
const plainRecord = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

/**
 * One stored placement (`design-layouts.mjs`) as the document design zone that
 * src/managed/document-export/designs/zones.ts `zonePlacement` reads back to it exactly (owner
 * decision 2026-11-19, "Keep exact position"). Every stored placement has one:
 *
 * - `anchor` its `at`: every DG-178 anchor is a document zone anchor (`DOCUMENT_ZONE_ANCHORS`,
 *   `behind-next` among them), so the marker's `data-at` and the side `alternate` mirrors stay;
 * - without `x`/`y`: `size` (a `behind-next` picture spans the page width whatever its size, and
 *   in a band follows `bleed`, as the stored one did);
 * - with `x`/`y` (a hand-moved centre, -0.5 to 1.5 of the page): a square `rect` of width
 *   `size` centred there (`h` only moves the centre), its left or top edge from -1 to 1.475, so
 *   a picture hung off any page edge stays where it hung;
 * - `bleed`, `every` and `alternate: true` as they are.
 */
export function layoutZone(rule) {
  const zone = {
    content: { art: String(rule.art).slice("design/".length) },
    on: rule.on,
    anchor: rule.at,
  };
  if (rule.x === undefined || rule.y === undefined) zone.size = rule.size;
  else {
    const w = rule.size;
    zone.rect = {
      x: round6(rule.x - w / 2),
      y: round6(rule.y - w / 2),
      w,
      h: w,
    };
  }
  zone.bleed = rule.bleed;
  if (rule.every !== undefined) zone.every = rule.every;
  if (rule.alternate === true) zone.alternate = true;
  return zone;
}

/** A layout's placements as zones (`layoutZone`), in its order. */
export function layoutZones(placements) {
  return placements.map(layoutZone);
}

/** Whether a zone is one the page art draws (`zonePlacement` converts it). */
const artZone = (zone) =>
  typeof plainRecord(plainRecord(zone).content).art === "string" &&
  (zone.on === "cover" || zone.on === "chapter");

/** A document design manifest's art zones, `[name, zone]` in their order. */
export function artZoneEntries(manifest) {
  return Object.entries(plainRecord(plainRecord(manifest).zones)).filter(
    ([, zone]) => artZone(zone),
  );
}

const versionStep = (version, major) => {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version ?? ""));
  if (!match) return null;
  return major
    ? `${Number(match[1]) + 1}.0.0`
    : `${match[1]}.${Number(match[2]) + 1}.0`;
};

/**
 * The document design text `published` (a document design manifest's exact text) with its art
 * zones (`artZoneEntries`) replaced by `zones` (`layoutZones`, in the layout's order), or null
 * when it already holds exactly those (nothing to write). The other zones (the cover logo, text
 * zones, art on other pages), their comments and the rest of the text stay; the art zones come
 * after them, in the layout's order, which is the order the page art paints them. A zone keeps
 * the name of the art zone it replaces on the same pages (in order); a new one is
 * `<on>-art`, `<on>-art-2`, ... The version steps one minor up, or one major when an art zone's
 * name is gone (a removed zone is a major change: design-versions.mjs). Throws
 * `invalid-content` when the text is not a document design, is past a YAML write bound (DG-441,
 * `yamlLimitError`, never parsed), or the zones would pass 32.
 */
export function foldedDocumentDesignText(published, zones) {
  const doc = boundedDocument(published);
  if (doc.errors.length || typeof doc.get("design") !== "string")
    throw new StoreError("invalid-content");
  const manifest = doc.toJS() ?? {};
  const before = artZoneEntries(manifest);
  const names = new Set(Object.keys(plainRecord(manifest.zones)));
  const free = {
    cover: before.filter(([, z]) => z.on === "cover").map(([n]) => n),
    chapter: before.filter(([, z]) => z.on === "chapter").map(([n]) => n),
  };
  const used = new Set();
  const after = zones.map((zone) => {
    let name = free[zone.on].shift();
    for (let n = 1; !name || used.has(name); n += 1) {
      const candidate = n === 1 ? `${zone.on}-art` : `${zone.on}-art-${n}`;
      if (!names.has(candidate) && !used.has(candidate)) name = candidate;
    }
    used.add(name);
    return [name, zone];
  });
  if (isDeepStrictEqual(before, after)) return null;
  if (names.size - before.length + after.length > MAX_ZONES)
    throw new StoreError("invalid-content");
  const removed = before.some(([name]) => !used.has(name));
  const version = versionStep(doc.get("version"), removed);
  if (!version) throw new StoreError("invalid-content");
  if (doc.get("zones") == null) doc.set("zones", doc.createNode({}));
  if (!doc.has("zones") || typeof doc.get("zones")?.delete !== "function")
    throw new StoreError("invalid-content");
  // The art zones move to the end in the layout's order. A replaced zone keeps its own node, so
  // its comments (before the name, inside the zone, on a kept field) stay
  // (.claude/rules/dialect-and-data.md); only its fields change.
  const map = doc.get("zones", true);
  const kept = new Map();
  for (const [name] of before) {
    const index = map.items.findIndex(
      (pair) => (isScalar(pair.key) ? pair.key.value : pair.key) === name,
    );
    if (index !== -1) kept.set(name, map.items.splice(index, 1)[0]);
  }
  for (const [name, zone] of after) {
    const pair = kept.get(name);
    if (!pair || !isMap(pair.value)) {
      map.items.push(doc.createPair(name, zone));
      continue;
    }
    for (const field of pair.value.items.map((item) =>
      isScalar(item.key) ? item.key.value : item.key,
    ))
      if (!Object.hasOwn(zone, field)) pair.value.delete(field);
    for (const [field, value] of Object.entries(zone)) {
      const current = pair.value.get(field, true);
      if (!isDeepStrictEqual(current?.toJSON?.() ?? current, value))
        pair.value.set(field, doc.createNode(value));
    }
    map.items.push(pair);
  }
  doc.set("version", version);
  return doc.toString();
}

/**
 * A stored document design text's manifest, `{}` when it is unreadable or (DG-441) past a YAML
 * write bound, which is never parsed: such a text names no design and has no art zones.
 */
const manifestOf = (text) => {
  if (yamlWriteProblem(text) !== null) return {};
  try {
    return plainRecord(parse(text));
  } catch {
    return {};
  }
};

/**
 * Folds tenant `tenantId`'s frozen page layouts (DG-178) into its stored document designs as
 * administrator `actor`, once per design (`design_layout_folds`). Each document design with
 * layout rows and no marker settles on the latest row's placements:
 *
 * - `nothing` (marker): restored to the release's layout (null), no longer a valid layout, or
 *   the published document design already holds exactly its zones (`foldedDocumentDesignText`);
 * - `kept` (marker): a person has published other art zones for the design since its first
 *   publication: theirs stay, the layout is not put over them;
 * - `declined` (marker): a person decided against the fold's proposal (rejected, changes
 *   requested or withdrawn);
 * - `folded` (marker): the document design revision with the layout's zones was saved,
 *   submitted and approved (an interrupted fold resumes as the artwork fold does);
 * - `waiting` (nothing written, the next starter run tries again): no published document design
 *   of that name in Design › Document designs (`no-design`, or `ambiguous` for two), a
 *   person's unpublished draft (`draft`), or a concurrent change (`concurrent`). Every valid
 *   layout has exact zones (`layoutZone`), so none waits for its positions;
 * - `failed` (nothing written): any other refusal while folding that design, logged as
 *   `design-layout-fold-failed` with the design and the code; the other designs still fold, and
 *   the next starter run tries it again.
 *
 * Until a design's marker exists its frozen layout is still listed and drawn, so a document's
 * look never changes while it waits, and the starter check (`starterDesignsWaiting`) waits for
 * it. Returns `{ results: { [design]: result } }`; a refusal reading the facts (before any
 * design) propagates. `context` replaces the service context (its `authenticate`) in tests.
 */
export async function foldDesignLayouts({
  store,
  tenantId,
  administratorEvidence,
  actor,
  logger = () => {},
  clock = Date.now,
  shippedIcon = null,
  context = null,
}) {
  const settings = { store, clock, tenantId };
  const c =
    context ?? createServiceContext({ ...settings, administratorEvidence });
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: administratorEvidence,
  });
  const facts = await store.read(async (tx) => {
    await c.authenticate(tx, actor);
    const rows = await tx.designChanges.layoutRows({ tenantId });
    if (!rows.length) return [];
    const settled = await tx.designChanges.layoutFolds({ tenantId });
    const latest = new Map();
    for (const row of rows)
      if (isDocumentDesign(row.designId) && !settled.has(row.designId))
        latest.set(row.designId, row);
    if (!latest.size) return [];
    const slugs = [
      ...new Set([
        ...DESIGN_SLUGS,
        ...(await tx.designChanges.pieceRows({ tenantId })).map((r) => r.slug),
      ]),
    ];
    const targets = (await tx.designChanges.layoutFoldTargets()).map(
      (target) => ({ ...target, design: manifestOf(target.text).design }),
    );
    const out = [];
    for (const [designId, row] of latest) {
      const placements =
        row.placements === null || designLayoutProblem(row.placements, slugs)
          ? null
          : row.placements;
      const named = targets.filter((target) => target.design === designId);
      const one = { designId, placements, count: named.length };
      if (named.length === 1) {
        const [target] = named;
        const doc = await tx.documents.get(target.documentId);
        const head = await tx.revisions.get(doc.headRevisionId);
        Object.assign(one, {
          target,
          doc,
          publication: {
            publicationId: target.publicationId,
            revisionId: target.revisionId,
          },
          head: (
            await tx.designRecords.revisionTexts([doc.headRevisionId])
          ).get(doc.headRevisionId),
          headActorId: head.actorId,
          decided: await tx.designChanges.foldProposalDecided({
            documentId: doc.id,
            revisionId:
              doc.headRevisionId === target.revisionId
                ? null
                : doc.headRevisionId,
            summary: DESIGN_LAYOUT_FOLD_SUMMARY,
          }),
        });
      }
      out.push(one);
    }
    return out;
  });
  const results = {};
  for (const one of facts) {
    const { designId } = one;
    const log = (result, extra = {}) => {
      logSafely(logger, {
        event: "design-layout-fold",
        design: designId,
        result,
        ...extra,
      });
      results[designId] = result;
    };
    const mark = (outcome, publicationId = null) =>
      gatedMark({
        store,
        c,
        administrators,
        actor,
        action: DESIGN_LAYOUT_FOLD_AUDIT_ACTION,
        resourceId: tenantId,
        details: {
          designId,
          outcome,
          documentId: one.doc?.id ?? null,
          publicationId,
        },
        record: (tx, id) =>
          tx.designChanges.recordLayoutFold({
            tenantId,
            designId,
            outcome,
            documentId: one.doc?.id ?? null,
            publicationId,
            actorId: actor.id,
            requestId: id,
          }),
      });
    try {
      if (one.placements === null) {
        await mark("nothing");
        log("nothing", { reason: "no-layout" });
        continue;
      }
      if (one.count !== 1) {
        log("waiting", { reason: one.count ? "ambiguous" : "no-design" });
        continue;
      }
      const { doc, publication, target } = one;
      const text = foldedDocumentDesignText(
        target.text,
        layoutZones(one.placements),
      );
      if (text === null) {
        await mark("nothing");
        log("nothing", { reason: "carried" });
        continue;
      }
      if (
        target.firstText !== null &&
        !isDeepStrictEqual(
          artZoneEntries(manifestOf(target.text)),
          artZoneEntries(manifestOf(target.firstText)),
        )
      ) {
        await mark("kept");
        log("kept");
        continue;
      }
      if (one.decided) {
        await mark("declined");
        log("declined");
        continue;
      }
      const next = foldDraftStep({
        headRevisionId: doc.headRevisionId,
        publishedRevisionId: publication.revisionId,
        headText: one.head,
        headActorId: one.headActorId,
        text,
        actorId: actor.id,
      });
      if (next === "wait") {
        log("waiting", { reason: "draft" });
        continue;
      }
      try {
        await proposeAndApprove({
          store,
          c,
          settings,
          administratorEvidence,
          shippedIcon,
          actor,
          doc,
          publication,
          next,
          text,
          summary: DESIGN_LAYOUT_FOLD_SUMMARY,
          comment: "Approved by the page layout fold.",
        });
      } catch (error) {
        if (CONCURRENT.includes(error?.code)) {
          log("waiting", { reason: "concurrent" });
          continue;
        }
        throw error;
      }
      const after = await store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.documents.get(doc.id);
      });
      if (
        !after.publicationId ||
        after.publicationId === publication.publicationId
      )
        throw new StoreError("conflict");
      await mark("folded", after.publicationId);
      log("folded", {
        zones: one.placements.length,
        publicationId: after.publicationId,
      });
    } catch (error) {
      // One design's refusal stops no other: it is logged by name and stays unmarked, so its
      // frozen layout is still listed and drawn and the next starter run tries it again.
      if (CONCURRENT.includes(error?.code)) {
        log("waiting", { reason: "concurrent" });
        continue;
      }
      logSafely(logger, {
        event: "design-layout-fold-failed",
        design: designId,
        code: error?.code ?? "internal",
      });
      results[designId] = "failed";
    }
  }
  return { results };
}
