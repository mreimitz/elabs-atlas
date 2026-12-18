import { publicationReader } from "./story-templates.mjs";
import { requireUuid } from "./facts.mjs";
import { StoreError, isRefusal } from "./store-errors.mjs";
import { packageOf, parsePackage } from "./design-packages.mjs";
import { versionStep } from "./design-versions.mjs";
import { defaultThemeArtwork } from "./design-change-services.mjs";
import { designPreview } from "./design-preview.mjs";
import { DESIGN_RECORD_KINDS } from "./repositories/design-records.mjs";
import { subjectData } from "./design-resolution.mjs";
import {
  followerReader,
  impactReport,
  packageImpactReport,
  requireManifest,
} from "./design-impact.mjs";
import {
  memberDraftTexts,
  packageBump,
  packagePlan,
  proposalSnapshot,
} from "./package-plan.mjs";

/**
 * DG-326 (RS-27 concept §4.2): the impact report of a proposal to a design,
 * `GET /api/v1/proposals/{proposalId}/design-impact`, spread onto
 * `createPresentationContractServices`. Whoever may read the proposal may read its report (its
 * author and reviewers; anyone else is the same 404 as any refused read); `viewer` tells the
 * client what this person may do with it, a display hint, every decision is evaluated again.
 *
 * DG-547: a theme package's proposal answers one report over its changed members. `packageBump`
 * is the same plan for a draft that is not proposed yet: what a text would publish, and the
 * version the package needs. It saves nothing. `draftPackage`
 * (`GET /api/v1/design-drafts/{documentId}/package`) answers it for the saved draft, under the
 * same checks, with the package a draft's design belongs to even when the draft is in no package
 * draft. DG-548: a package that is not published yet answers no `packageId` and no expected
 * publication.
 *
 * DG-552: `designPreview` (`GET /api/v1/proposals/{proposalId}/design-preview`) answers what the
 * proposed designs look like, so an approver sees them before the decision (design-preview.mjs).
 * A design or package nobody published yet has one too: it names no target document, only the
 * folder it goes to.
 */
export function createDesignImpactServices({ c, compatibility }) {
  async function authorized(tx, actor, state, action, resource, operation) {
    const facts = await c.load(tx, actor, state, action, resource, operation);
    c.decide(facts, actor, state.now, action, resource, operation);
    return facts;
  }
  const allowed = (tx, actor, state, action, resource, operation) =>
    authorized(tx, actor, state, action, resource, operation).then(
      () => true,
      (e) => {
        if (isRefusal(e)) return false;
        throw e;
      },
    );
  const read = (fn) =>
    c.store.read(fn).catch((e) => {
      if (e?.code === "read-budget-exceeded")
        throw new StoreError("capacity-exceeded");
      throw e;
    });
  /** The package report of proposal `p`, from its snapshot (a decided one answers too). */
  async function packageReport(tx, p, { text, readable, mayRead }) {
    const { drafts } = await proposalSnapshot(tx, p.id);
    const tenantId = c.settings.tenantId;
    const plan = await packagePlan(tx, {
      packageDocumentId: p.targetDocumentId,
      text,
      drafts,
      readable,
      tenantId,
    });
    return packageImpactReport(tx, {
      documentId: p.targetDocumentId,
      manifest: requireManifest(plan.manifest),
      current: plan.current.manifest,
      proposed: plan.members
        .filter((m) => m.change === "changed")
        .map((m) => ({
          kind: m.kind,
          documentId: m.memberDocumentId,
          manifest: m.manifest,
        })),
      check: plan.check,
      readable,
      tenantId,
      mayRead,
    });
  }
  /** The draft `documentId` for its own writer: anyone else gets the refusal a save gets. */
  const writableDraft = async (tx, actor, state, documentId) =>
    (
      await authorized(tx, actor, state, "document.write", {
        kind: "document",
        id: documentId,
      })
    ).documents[documentId];
  /** What the package draft of `draft` would publish, with `text` (else the saved one) as its text. */
  async function bumpOf(tx, actor, state, draft, text) {
    const isPackage = draft.kind === "design-package";
    const packageDraftId = isPackage
      ? draft.id
      : await tx.designRecords.packageDraftOf(draft.id);
    if (packageDraftId === null) return null;
    const own = isPackage
      ? draft
      : await writableDraft(tx, actor, state, packageDraftId);
    if (own.deletedAt) return null;
    // DG-548: a draft without a source is a new package, until its first version is published.
    const sourceId = own.lineage?.sourceDocumentId ?? null;
    if (sourceId === null && (own.publishedAs ?? null) !== null) return null;
    const saved = await tx.designRecords.revisionTexts([own.headRevisionId]);
    const plan = await packagePlan(tx, {
      packageDocumentId: sourceId ?? own.id,
      newPackage: sourceId === null,
      text:
        (isPackage ? text : undefined) ?? saved.get(own.headRevisionId) ?? "",
      drafts: await memberDraftTexts(
        tx,
        packageDraftId,
        isPackage || text === undefined
          ? new Map()
          : new Map([[draft.id, text]]),
      ),
      readable: publicationReader(c, tx, actor, state),
      tenantId: c.settings.tenantId,
    });
    // What proposing the package names, then what it would publish.
    return {
      packageId: sourceId,
      packageDraftId,
      packageDraftRevisionId: own.headRevisionId,
      expectedPublicationId: plan.current?.publicationId ?? null,
      ...packageBump(plan),
    };
  }
  /** The version of package publication `publicationId`, or null for none. */
  async function packageVersionOf(tx, publicationId) {
    if (publicationId === null) return null;
    const [row] = await tx.designRecords.publications([publicationId]);
    const texts = row
      ? await tx.designRecords.revisionTexts([row.revisionId])
      : new Map();
    return (
      parsePackage(texts.get(row?.revisionId) ?? "").manifest?.version ?? null
    );
  }
  return {
    packageBump({ actor, documentId, text }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        requireUuid(documentId);
        const draft = await writableDraft(tx, actor, state, documentId);
        return bumpOf(tx, actor, state, draft, text);
      });
    },
    draftPackage({ actor, documentId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        requireUuid(documentId);
        const draft = await writableDraft(tx, actor, state, documentId);
        const source = draft.lineage?.sourceDocumentId ?? null;
        const bump = await bumpOf(tx, actor, state, draft).catch((error) => {
          // The package draft around a design's draft is in the Trash: the design draft stays.
          if (draft.kind !== "design-package" && isRefusal(error)) return null;
          throw error;
        });
        // Without a package draft (that one, or a draft begun before its design joined a package)
        // the design still cannot be proposed alone.
        const packageId =
          bump?.packageId ??
          (source !== null && DESIGN_RECORD_KINDS.includes(draft.kind)
            ? ((await packageOf(tx, source))?.packageDocumentId ?? null)
            : null);
        return { documentId, packageId, bump };
      });
    },
    designImpact({ actor, proposalId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        requireUuid(proposalId);
        const resource = { kind: "proposal", id: proposalId };
        const facts = await authorized(
          tx,
          actor,
          state,
          "proposal.read",
          resource,
        );
        const p = facts.proposals[proposalId];
        if (p.targetDocumentId === null) throw new StoreError("not-found");
        const target = await tx.presentationTemplates.document(
          p.targetDocumentId,
        );
        if (
          target?.kind !== "design-package" &&
          !DESIGN_RECORD_KINDS.includes(target?.kind)
        )
          throw new StoreError("not-found");
        const row = await tx.presentationTemplates.revisionText(
          p.submittedRevisionId,
        );
        if (!row) throw new StoreError("not-found");
        const readable = publicationReader(c, tx, actor, state);
        const mayRead = followerReader((action, subject) =>
          authorized(tx, actor, state, action, subject),
        );
        const report =
          target.kind === "design-package"
            ? await packageReport(tx, p, { text: row.text, readable, mayRead })
            : await impactReport(tx, {
                kind: target.kind,
                documentId: p.targetDocumentId,
                manifest: requireManifest(subjectData(target.kind, row.text)),
                readable,
                tenantId: c.settings.tenantId,
                mayRead,
              });
        return {
          proposalId,
          ...report,
          viewer: {
            author: p.authorId === actor.id,
            reviewer: await allowed(
              tx,
              actor,
              state,
              "proposal.read",
              resource,
              {
                reviewer: true,
              },
            ),
            mayApprove: await allowed(
              tx,
              actor,
              state,
              "publication.approve",
              resource,
            ),
          },
        };
      });
    },
    designPreview({ actor, proposalId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        requireUuid(proposalId);
        const facts = await authorized(tx, actor, state, "proposal.read", {
          kind: "proposal",
          id: proposalId,
        });
        const p = facts.proposals[proposalId];
        // A decided proposal has nothing left to preview: what it published is in the Design area.
        // Whoever may read it is told so; everyone else got `not-found` above.
        if (p.status !== "submitted") throw new StoreError("conflict");
        const documentId = p.targetDocumentId ?? p.submittedDocumentId;
        const document = await tx.presentationTemplates.document(documentId);
        const isPackage = document?.kind === "design-package";
        if (!isPackage && !DESIGN_RECORD_KINDS.includes(document?.kind))
          throw new StoreError("not-found");
        const row = await tx.presentationTemplates.revisionText(
          p.submittedRevisionId,
        );
        if (!row) throw new StoreError("not-found");
        const manifest = requireManifest(
          isPackage
            ? parsePackage(row.text).manifest
            : subjectData(document.kind, row.text),
        );
        const proposed = isPackage
          ? (await proposalSnapshot(tx, proposalId)).drafts.map((draft) => ({
              kind: draft.kind,
              documentId: draft.memberDocumentId,
              manifest: requireManifest(subjectData(draft.kind, draft.text)),
            }))
          : [{ kind: document.kind, documentId, manifest }];
        const tenantId = c.settings.tenantId;
        const preview = await designPreview(tx, {
          proposed,
          packageVersion: isPackage ? { documentId, manifest } : null,
          readable: publicationReader(c, tx, actor, state),
          mayRead: followerReader((action, subject) =>
            authorized(tx, actor, state, action, subject),
          ),
          tenantId,
          contractOf: (value) => compatibility().presentationContract(value),
          defaultArtwork: () => defaultThemeArtwork(tx, tenantId),
        });
        const before = isPackage
          ? await packageVersionOf(tx, document.publicationId)
          : null;
        return {
          proposalId,
          package: isPackage
            ? {
                name: manifest.package,
                version: manifest.version,
                previousVersion: before,
                step: before ? versionStep(before, manifest.version) : null,
              }
            : null,
          ...preview,
        };
      });
    },
  };
}
