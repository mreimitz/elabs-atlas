import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { parseDocument } from "yaml";
import { createContentServices } from "./content-services.mjs";
import { DESIGN_SLUGS } from "./design-catalog.mjs";
import { ZONE_ANCHORS } from "./design-zone-schema.mjs";
import { createAdministratorAuthority } from "./facts.mjs";
import { logSafely } from "./http.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { changeStack } from "./repositories/design-changes.mjs";
import { createReviewServices } from "./review-services.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";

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
const MEDIA_FORMAT = { "image/svg+xml": "svg", "image/png": "png" };
const MAX_THEME_ARTWORK = 64;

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
  row?.revision && MEDIA_FORMAT[row.mediaType]
    ? {
        image: `sha256:${row.revision}`,
        format: MEDIA_FORMAT[row.mediaType],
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
 *   holds it (a stored DG-178 `behind-next` is no zone anchor: it is left out, so it cannot
 *   block the tenant's fold).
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
 * not a theme manifest or the artwork would pass the theme contract's 64 pieces.
 */
export function foldedThemeText(published, overrides) {
  const doc = parseDocument(published);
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
    MAX_THEME_ARTWORK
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
  const requestId = () => `design-fold-${randomUUID()}`;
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
  const mark = (themePublicationId) => {
    const id = requestId();
    const audit = commandAudit(actor, DESIGN_FOLD_AUDIT_ACTION, id);
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (!(await administrators.evidence(tx, { actor, now: state.now })))
        throw new StoreError("forbidden");
      if (
        !(await tx.designChanges.recordFold({
          tenantId,
          themeDocumentId: doc.id,
          themePublicationId,
          actorId: actor.id,
          requestId: id,
        }))
      )
        return false;
      await tx.audit.append({
        ...audit,
        resourceId: tenantId,
        details: { themeDocumentId: doc.id, themePublicationId },
      });
      return true;
    });
  };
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
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon,
  });
  try {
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
              summary: DESIGN_FOLD_SUMMARY,
            });
          });
    let revisionId =
      proposalId || next === "submit" ? doc.headRevisionId : null;
    if (!revisionId) {
      await content.save({
        actor,
        documentId: doc.id,
        input: {
          expectedRevisionId: doc.headRevisionId,
          yaml: text,
          schemaVersion: "1",
          summary: DESIGN_FOLD_SUMMARY,
          reviewBasePublicationId: publication.publicationId,
        },
        ifMatch: aggregateEtag({
          tenantId,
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
    proposalId ??= (
      await review.submit({
        actor,
        input: {
          targetDocumentId: doc.id,
          submittedDocumentId: doc.id,
          submittedRevisionId: revisionId,
          expectedPublicationId: publication.publicationId,
          summary: DESIGN_FOLD_SUMMARY,
        },
        requestId: requestId(),
      })
    ).id;
    const current = await review.proposal({ actor, proposalId });
    await review.approve({
      actor,
      proposalId,
      input: {
        expectedPublicationId: publication.publicationId,
        submittedRevisionId: revisionId,
        comment: "Approved by the design fold.",
      },
      ifMatch: current.etag,
      idempotencyKey: randomUUID(),
      requestId: requestId(),
    });
  } catch (error) {
    if (["conflict", "precondition-failed", "stale-base"].includes(error?.code))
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
