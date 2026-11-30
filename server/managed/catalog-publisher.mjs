/**
 * The governed Public catalog's writer (DG-129, owner decisions 2026-10-11).
 *
 * The hosted catalog tables (migration 012) are the projection of the
 * published catalog-entry documents in the Catalog area (DG-299: its root or
 * any folder below it). Two things
 * write them through those documents, never directly:
 *
 * - `ensureConverted` turns every catalog file the tables hold without a
 *   document into one published document in the Catalog root owned by the
 *   administrator running it ("Icons: <vendor>", "Parts: <vendor>",
 *   "Folder tree"). It runs once: on the Docker Desktop stack at start, and
 *   on a hosted server the first time an administrator opens the Public
 *   area after the upgrade. The text is unchanged, so nothing looks
 *   different afterwards. Anyone else is skipped. It runs inside that
 *   person's request, so it stops while the request's write window still has
 *   room (`CONVERT_MARGIN_MS`), and a Public read starts no file once its
 *   budget (`CONVERT_READ_BUDGET_MS`) has passed; the rest converts on their
 *   next visit. A
 *   file whose document was created but whose approval failed is approved
 *   on a later visit, when its unpublished text is still the file's.
 * - `publish` is a curator's catalog change (the catalog page or MCP
 *   `catalog_update`): a new revision of that catalog file's document,
 *   proposed and approved by the same person, so it is live at once. A
 *   curator is an administrator or, DG-299, an owner of the Catalog folder
 *   holding the file (the save and the approval are the ordinary
 *   policy-checked services, so nobody else gets through). A file without a
 *   document yet gets one in the Catalog root, which only an administrator
 *   owns. A change whose approval failed after its revision was saved leaves
 *   that revision as the head, unpublished; it is the curator's own failed
 *   attempt, not a draft (`stranded` in `slot`), so the next change is made
 *   on top of it, or approves it when it holds the same text.
 *
 * - `saveOwn` is anyone's change to their own catalog file in Personal (any
 *   folder of their area, DG-297)
 *   (the catalog page's "Mine" scope): a new revision of that document, no
 *   review and no projection; it reaches Public only through Review.
 *
 * Each step is the ordinary policy-checked service (content create or save,
 * proposal, approval), as the starter seed does it; the approval rewrites
 * the projection in its own transaction. A text that changed since the
 * caller read it is the catalog page's 409 "The catalog changed".
 */
import { randomUUID } from "node:crypto";
import { createServiceContext } from "./service-context.mjs";
import { createAdministratorAuthority } from "./facts.mjs";
import * as tags from "./preconditions.mjs";
import { CatalogError } from "../catalog-core.mjs";

/** The document title of each converted or new catalog file. */
export function catalogTitle(role, vendor) {
  if (role === "hierarchy") return "Folder tree";
  return `${role === "parts" ? "Parts" : "Icons"}: ${vendor}`;
}
/** The catalog source descriptor of a (role, vendor) catalog file. */
export const descriptorOf = (role, vendor) => ({
  format: "atlas-catalog-v1",
  role,
  vendor: role === "hierarchy" ? null : vendor,
});
const STALE = new Set([
  "conflict",
  "stale-base",
  "precondition-failed",
  "catalog-slot-taken",
]);
/** Time the conversion leaves the administrator's request for its own read. */
const CONVERT_MARGIN_MS = 3000;
/** The summary of every revision `publish` saves; part of how `slot` recognises a stranded one. */
const PUBLISH_SUMMARY = "Catalog change by an administrator.";
/**
 * How long a Public read converts before it starts no further file (DG-220):
 * each file is a create, a proposal and an approval, about half a second, so
 * all 22 took 10 s of the 11 s MCP call budget (MCP_CALL_BUDGET_MS). The read
 * answers well inside it; the first file always runs, so every visit gains.
 */
export const CONVERT_READ_BUDGET_MS = 4000;
const changed = () =>
  new CatalogError(409, "The catalog changed. Refresh and try again.");
/** A refused save or approval, as the catalog page's answer. */
function refusal(error) {
  if (error?.name === "StoreError" && STALE.has(error.code)) return changed();
  if (error?.name === "StoreError" && error.code === "invalid-content")
    return new CatalogError(
      400,
      "The catalog file would not be valid after this change. Check the entry and try again.",
    );
  return error;
}

/**
 * `createCatalogPublisher({ store, tenantId, clock?, administratorEvidence,
 * contentServices, reviewServices, folderServices, logger? })`.
 */
export function createCatalogPublisher(config) {
  const {
    contentServices: content,
    reviewServices: review,
    folderServices: folders,
    logger = () => {},
    ...serviceConfig
  } = config;
  if (
    typeof content?.create !== "function" ||
    typeof content?.save !== "function" ||
    typeof review?.submit !== "function" ||
    typeof review?.approve !== "function" ||
    typeof folders?.ensureCatalogArea !== "function"
  )
    throw new Error("Invalid catalog publisher configuration.");
  const c = createServiceContext(serviceConfig),
    tenantId = c.settings.tenantId,
    administrators = createAdministratorAuthority({
      tenantId,
      groupEvidence: serviceConfig.administratorEvidence,
    });
  const requestId = () => `catalog-${randomUUID()}`;
  // Nothing left to convert stays so: after the conversion every new
  // source comes with its document.
  let converted = false;

  /** Proposes `revisionId` to its own document and approves it as `actor`. */
  async function approveOwn(actor, documentId, revisionId, expected) {
    const proposal = await review.submit({
      actor,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: revisionId,
        expectedPublicationId: expected,
        summary: PUBLISH_SUMMARY,
      },
      requestId: requestId(),
    });
    try {
      const current = await review.proposal({
        actor,
        proposalId: proposal.id,
      });
      return await review.approve({
        actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: expected,
          submittedRevisionId: revisionId,
          comment: "Published with the administrator's catalog change.",
        },
        ifMatch: current.etag,
        idempotencyKey: randomUUID(),
        requestId: requestId(),
      });
    } catch (error) {
      // A refused approval leaves no open proposal behind.
      await review
        .proposal({ actor, proposalId: proposal.id })
        .then((current) =>
          review.decide({
            actor,
            proposalId: proposal.id,
            input: { decision: "withdraw", comment: "" },
            ifMatch: current.etag,
            requestId: requestId(),
          }),
        )
        .catch(() => {});
      throw error;
    }
  }
  /** A new published document in the Catalog root (DG-299) holding `text`. */
  async function createPublished(actor, role, vendor, text) {
    const area = await folders.ensureCatalogArea({
      actor,
      requestId: requestId(),
    });
    const created = (
      await content.create({
        actor,
        input: {
          folderId: area.value.id,
          title: catalogTitle(role, vendor),
          kind: "catalog-entry",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
          catalogSource: descriptorOf(role, vendor),
        },
        requestId: requestId(),
      })
    ).value;
    await approveOwn(actor, created.id, created.headRevisionId, null);
    return created.id;
  }
  /** `documentId`'s head (with its text), publication and etag, read as `actor`. */
  async function head(tx, actor, state, documentId) {
    const f = await c.load(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      }),
      d = f.documents[documentId],
      r = f.revisions?.[d.headRevisionId] ?? null;
    return {
      publicationId: d.publicationId,
      headRevisionId: d.headRevisionId,
      text: r?.yaml ?? null,
      schemaVersion: r?.schemaVersion ?? "1",
      // Where the head came from, for `slot`'s stranded check.
      parentRevisionId: r?.parentRevisionId ?? null,
      summary: r?.summary ?? null,
      reviewBasePublicationId: r?.reviewBasePublicationId ?? null,
      etag: tags.aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: String(d.version),
      }),
    };
  }
  /**
   * The holder of the slot, its current publication and head, and the slot's
   * projected text (`text`, what Public shows), read as `actor` in one
   * transaction. `draft` is whether the head holds unpublished text: a
   * revision saved on top of the file's own publication, or any other text
   * before its first one. After a suggestion from another document is
   * approved (DG-129), the publication's revision is that document's and the
   * head keeps the file's older text, which is no draft: Public shows the
   * approved text, and the next change is made from it.
   *
   * `stranded` is a head that `publish` saved directly on top of the current
   * publication, for it, and whose approval then failed: its own summary,
   * parent and review base say so. It is no draft. Anything saved on top of
   * it, or with another summary, still is.
   */
  async function slot(actor, role, vendor) {
    return c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor),
        holder = await tx.catalogs.holder(descriptorOf(role, vendor)),
        stored = await tx.hostedCatalog.read({ tenantId }),
        text =
          stored?.sources.find(
            (s) =>
              s.role === role &&
              (role === "hierarchy" ? true : s.vendor === vendor),
          )?.text ?? null;
      if (holder === null) return { holder: null, text, draft: false };
      const {
        text: headText,
        parentRevisionId,
        summary,
        reviewBasePublicationId,
        ...current
      } = await head(tx, actor, state, holder);
      const published =
        current.publicationId === null
          ? null
          : await tx.publications.get(current.publicationId);
      const unpublished =
        published !== null &&
        published.revisionDocumentId === holder &&
        published.revisionId !== current.headRevisionId;
      const stranded =
        unpublished &&
        summary === PUBLISH_SUMMARY &&
        parentRevisionId === published.revisionId &&
        reviewBasePublicationId === current.publicationId;
      const draft =
        headText !== text && !stranded && (published === null || unpublished);
      return { holder, text, draft, stranded, headText, ...current };
    });
  }

  /**
   * Converts the catalog files without a document (see the module comment).
   * Runs one at a time in this process. `budgetMs` (from the call, so a wait
   * for another run counts) bounds when a file may still start, after the
   * first. Returns `{ converted, skipped }`: `skipped` is "done" when nothing
   * is left, "not-administrator" for anyone else, "deadline" when the
   * request's write window or budget ran short before the last file, null
   * after a complete run.
   */
  let running = Promise.resolve();
  function ensureConverted({ actor, budgetMs = Infinity }) {
    const until = c.clock() + budgetMs;
    const run = running.then(() => convert(actor, until));
    running = run.catch(() => {});
    return run;
  }
  async function convert(actor, until) {
    if (converted) return { converted: 0, skipped: "done" };
    const pending = await c.store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const sources = await tx.hostedCatalog.unconvertedSources({ tenantId });
      if (!sources.length) return [];
      if (!(await administrators.evidence(tx, { actor, now: state.now })))
        return null;
      return sources;
    });
    if (pending === null) return { converted: 0, skipped: "not-administrator" };
    if (!pending.length) {
      converted = true;
      return { converted: 0, skipped: "done" };
    }
    let count = 0,
      deadline = false;
    for (const [index, source] of pending.entries()) {
      if (
        (Number.isFinite(actor?.writableUntil) &&
          actor.writableUntil - c.clock() < CONVERT_MARGIN_MS) ||
        (index > 0 && c.clock() >= until)
      ) {
        deadline = true;
        break;
      }
      try {
        if (source.holder === null)
          await createPublished(actor, source.role, source.vendor, source.text);
        else await resume(actor, source);
        count++;
      } catch (error) {
        // Another server converted it first, or the file does not validate
        // as a document; it stays served from the tables.
        logger({
          event: "catalog-convert-skipped",
          role: source.role,
          code: typeof error?.code === "string" ? error.code : "failed",
        });
      }
    }
    logger({
      event: "catalog-converted",
      converted: count,
      remaining: pending.length - count,
    });
    return { converted: count, skipped: deadline ? "deadline" : null };
  }

  /**
   * Approves the unpublished document an earlier conversion left holding
   * `source`'s slot, when its head still has the file's text; any other
   * draft there is someone's work and is left alone.
   */
  async function resume(actor, source) {
    const current = await c.store.read(async (tx) =>
      head(tx, actor, await c.authenticate(tx, actor), source.holder),
    );
    if (current.publicationId !== null || current.text !== source.text)
      throw Object.assign(new Error("Not a pending conversion."), {
        code: "draft-differs",
      });
    await approveOwn(actor, source.holder, current.headRevisionId, null);
  }

  /**
   * Publishes `text` as the new content of the (role, vendor) catalog file,
   * as administrator `actor`. `base` is the text the change was made from
   * (null for a new file): a file whose published text changed since is
   * 409, and so is one with an unpublished draft (`slot`). Returns whether
   * anything was published.
   */
  async function publish({ actor, role, vendor, base, text }) {
    await ensureConverted({ actor });
    const current = await slot(actor, role, vendor);
    if (current.text !== base || current.draft) throw changed();
    if (text === base) return false;
    try {
      if (current.holder === null) {
        await createPublished(actor, role, vendor, text);
        return true;
      }
      // A stranded head with this very text is approved as it is.
      const revisionId =
        current.stranded && current.headText === text
          ? current.headRevisionId
          : (
              await content.save({
                actor,
                documentId: current.holder,
                input: {
                  expectedRevisionId: current.headRevisionId,
                  yaml: text,
                  schemaVersion: current.schemaVersion,
                  summary: PUBLISH_SUMMARY,
                  reviewBasePublicationId: current.publicationId,
                },
                ifMatch: current.etag,
                requestId: requestId(),
              })
            ).value.id;
      await approveOwn(
        actor,
        current.holder,
        revisionId,
        current.publicationId,
      );
      return true;
    } catch (error) {
      throw refusal(error);
    }
  }

  /**
   * Saves `text` as the next revision of the person's own catalog file
   * `documentId`, whose head was `revisionId` with text `base` when the
   * change was planned (a newer head is 409). Returns whether it saved.
   */
  async function saveOwn({ actor, documentId, revisionId, base, text }) {
    if (text === base) return false;
    const current = await c.store.read(async (tx) =>
      head(tx, actor, await c.authenticate(tx, actor), documentId),
    );
    if (current.headRevisionId !== revisionId) throw changed();
    try {
      await content.save({
        actor,
        documentId,
        input: {
          expectedRevisionId: revisionId,
          yaml: text,
          schemaVersion: current.schemaVersion,
          summary: "Catalog change.",
        },
        ifMatch: current.etag,
        requestId: requestId(),
      });
      return true;
    } catch (error) {
      throw refusal(error);
    }
  }

  return Object.freeze({ ensureConverted, publish, saveOwn });
}
