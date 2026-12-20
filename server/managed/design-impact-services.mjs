import { publicationReader } from "./story-templates.mjs";
import { requireUuid } from "./facts.mjs";
import { StoreError, isRefusal } from "./store-errors.mjs";
import { packageOf, parsePackage } from "./design-packages.mjs";
import { versionStep } from "./design-versions.mjs";
import { defaultThemeArtwork } from "./design-change-services.mjs";
import { designPreview } from "./design-preview.mjs";
import { DESIGN_RECORD_KINDS } from "./repositories/design-records.mjs";
import { MAX_DESIGN_SAMPLES } from "./repositories/design-samples.mjs";
import { designPublication, subjectData } from "./design-resolution.mjs";
import { commandAudit } from "./service-context.mjs";
import {
  maySetSamples,
  sampleAllowed,
  sampleIds,
  sampleOwner,
  sampleSet,
} from "./design-samples.mjs";
import {
  followerCounts,
  followerReader,
  impactReport,
  packageImpactReport,
  requireManifest,
} from "./design-impact.mjs";
import {
  MEMBER_WORDS,
  memberDraftTexts,
  memberVersion,
  packageBump,
  packagePlan,
  proposalSnapshot,
} from "./package-plan.mjs";

/** The most sentences one advice answers, as a package's dry run. */
const MAX_ADVICE = 20;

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
 * folder it goes to. `draftPreview` (`GET /api/v1/design-drafts/{documentId}/preview`) answers the
 * same of a saved draft, for whoever may write it, with the version it needs; a draft in a package
 * draft answers for the whole package. `setDesignSamples`
 * (`PUT /api/v1/design-drafts/{documentId}/samples`) sets the documents both are drawn on first
 * (design-samples.mjs).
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
  /** Whether the actor may read a document as a sample, at its publication or else its head. */
  const sampleReader = (tx, actor, state) =>
    followerReader((action, subject) =>
      authorized(tx, actor, state, action, subject),
    );
  /** The package report of proposal `p`, from its snapshot (a decided one answers too). */
  async function packageReport(tx, p, { text, readable, mayRead, chosen }) {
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
      chosen,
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
  /**
   * The package draft of `draft`, itself or the one it is in: `{ own, sourceId }`, `sourceId` the
   * package it is a draft of, null for one nobody published yet. Null outside a package draft that
   * can still be proposed.
   */
  async function packageDraftOf(tx, actor, state, draft) {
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
    return { own, sourceId };
  }
  /** The plan of package draft `{ own, sourceId }`, with `text` (else the saved one) for `draft`. */
  async function planOf(tx, actor, state, { own, sourceId }, draft, text) {
    const isPackage = draft.id === own.id;
    const saved = await tx.designRecords.revisionTexts([own.headRevisionId]);
    return packagePlan(tx, {
      packageDocumentId: sourceId ?? own.id,
      newPackage: sourceId === null,
      text:
        (isPackage ? text : undefined) ?? saved.get(own.headRevisionId) ?? "",
      drafts: await memberDraftTexts(
        tx,
        own.id,
        isPackage || text === undefined
          ? new Map()
          : new Map([[draft.id, text]]),
      ),
      readable: publicationReader(c, tx, actor, state),
      tenantId: c.settings.tenantId,
    });
  }
  /** What the package draft of `draft` would publish, with `text` (else the saved one) as its text. */
  async function bumpOf(tx, actor, state, draft, text) {
    const found = await packageDraftOf(tx, actor, state, draft);
    if (!found) return null;
    const { own, sourceId } = found;
    const plan = await planOf(tx, actor, state, found, draft, text);
    // What proposing the package names, then what it would publish.
    return {
      packageId: sourceId,
      packageDraftId: own.id,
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
  /**
   * The unpublished design or package draft `documentId` of the actor, the package draft it is in
   * (`packageDraftOf`) and the document that holds its sample set: `{ draft, found, ownerId,
   * published }`, `published` false while that is a draft itself.
   */
  async function openDraft(tx, actor, state, documentId) {
    requireUuid(documentId);
    const draft = await writableDraft(tx, actor, state, documentId);
    const isPackage = draft.kind === "design-package";
    if (
      draft.deletedAt ||
      draft.publicationId ||
      (!isPackage && !DESIGN_RECORD_KINDS.includes(draft.kind))
    )
      throw new StoreError("not-found");
    // An approved first draft stays as the record of what was proposed; its design is elsewhere.
    if ((draft.publishedAs ?? null) !== null) throw new StoreError("conflict");
    const found = await packageDraftOf(tx, actor, state, draft).catch(
      (error) => {
        // The package draft around it is in the Trash: the design's draft stands alone.
        if (!isPackage && isRefusal(error)) return null;
        throw error;
      },
    );
    const sourceId = found
      ? found.sourceId
      : (draft.lineage?.sourceDocumentId ?? null);
    const ownerId = found
      ? (sourceId ?? found.own.id)
      : sourceId === null
        ? draft.id
        : await sampleOwner(tx, { kind: draft.kind, documentId: sourceId });
    return { draft, found, ownerId, published: sourceId !== null };
  }
  /**
   * What the saved `draft` would publish on its own: `{ proposed, advice }`, nothing proposed
   * while its text is no valid design. A design in a package is never published like this; the
   * advice then says what the design itself needs.
   */
  async function loneDraft(tx, actor, state, draft) {
    const texts = await tx.designRecords.revisionTexts([draft.headRevisionId]);
    const manifest = subjectData(
      draft.kind,
      texts.get(draft.headRevisionId) ?? "",
    );
    if (!manifest || typeof manifest.version !== "string")
      return {
        proposed: [],
        advice: {
          ok: false,
          currentVersion: null,
          proposedVersion: null,
          required: null,
          suggestedVersion: null,
          problems: [
            `The draft of the ${MEMBER_WORDS[draft.kind]} is not valid. Fix its diagnostics and save it.`,
          ],
        },
      };
    const source = draft.lineage?.sourceDocumentId ?? null;
    const { pair, check, problems } = await designPublication(tx, {
      kind: draft.kind,
      documentId: source,
      manifest,
      readable: publicationReader(c, tx, actor, state),
      tenantId: c.settings.tenantId,
    });
    return {
      proposed: [
        { kind: draft.kind, documentId: source ?? draft.id, manifest },
      ],
      advice: {
        ok: problems.length === 0,
        currentVersion: pair.previousVersion,
        proposedVersion: manifest.version,
        required: check.required ?? null,
        suggestedVersion: pair.previous
          ? (memberVersion(draft.kind, pair)?.version ?? null)
          : manifest.version,
        problems: problems.slice(0, MAX_ADVICE),
      },
    };
  }
  /** What `plan` of package draft `{ own, sourceId }` proposes, and its dry run's advice. */
  function packageDraftPreview({ own, sourceId }, plan) {
    const { ok, currentVersion, proposedVersion, required, ...bump } =
      packageBump(plan);
    return {
      proposed: plan.members
        .filter((m) => m.manifest)
        .map((m) => ({
          kind: m.kind,
          documentId: m.memberDocumentId,
          manifest: m.manifest,
        })),
      packageVersion: plan.manifest
        ? { documentId: sourceId ?? own.id, manifest: plan.manifest }
        : null,
      advice: {
        ok,
        currentVersion,
        proposedVersion,
        required,
        suggestedVersion: bump.suggestedVersion,
        problems: bump.problems,
      },
    };
  }
  /** The package line of a preview, `previousVersion` null for one nobody published. */
  const packageLine = (manifest, previousVersion) => ({
    name: manifest.package,
    version: manifest.version,
    previousVersion,
    step: previousVersion
      ? versionStep(previousVersion, manifest.version)
      : null,
  });
  /** What `proposed` looks like to the actor, drawn on the set of `ownerId` first. */
  async function previewOf(
    tx,
    actor,
    state,
    { proposed, packageVersion, ownerId },
  ) {
    const tenantId = c.settings.tenantId;
    const mayRead = sampleReader(tx, actor, state);
    const chosenSamples = await sampleSet(tx, { ownerId, mayRead });
    const preview = await designPreview(tx, {
      proposed,
      packageVersion,
      readable: publicationReader(c, tx, actor, state),
      mayRead,
      tenantId,
      contractOf: (value) => compatibility().presentationContract(value),
      defaultArtwork: () => defaultThemeArtwork(tx, tenantId),
      chosen: chosenSamples.filter((s) => s.readable).map((s) => s.documentId),
    });
    return { ...preview, chosenSamples };
  }
  return {
    draftPreview({ actor, documentId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { draft, found, ownerId, published } = await openDraft(
          tx,
          actor,
          state,
          documentId,
        );
        const plan = found
          ? await planOf(tx, actor, state, found, draft)
          : null;
        const { advice, ...draws } = plan
          ? packageDraftPreview(found, plan)
          : {
              ...(await loneDraft(tx, actor, state, draft)),
              packageVersion: null,
            };
        return {
          documentId,
          package: plan?.manifest
            ? packageLine(plan.manifest, plan.current?.version ?? null)
            : null,
          advice,
          ...(await previewOf(tx, actor, state, { ...draws, ownerId })),
          maySetSamples:
            !published ||
            (await maySetSamples(tx, {
              actor,
              state,
              ownerId,
              authorized: (action, resource) =>
                authorized(tx, actor, state, action, resource),
            })),
        };
      });
    },
    setDesignSamples({ actor, documentId, documentIds, requestId }) {
      requireUuid(documentId);
      if (
        !Array.isArray(documentIds) ||
        documentIds.length > MAX_DESIGN_SAMPLES ||
        new Set(documentIds).size !== documentIds.length
      )
        throw new StoreError("invalid-input");
      documentIds.forEach(requireUuid);
      const audit = commandAudit(actor, "design.samples.set", requestId);
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { ownerId, published } = await openDraft(
          tx,
          actor,
          state,
          documentId,
        );
        if (
          published &&
          !(await maySetSamples(tx, {
            actor,
            state,
            ownerId,
            authorized: (action, resource) =>
              authorized(tx, actor, state, action, resource),
          }))
        )
          throw new StoreError("forbidden");
        await tx.designSamples.lock(ownerId);
        const held = await sampleIds(tx, ownerId);
        const mayRead = sampleReader(tx, actor, state);
        // One already in the set may stay although this person cannot read it: they see that it
        // is there, not what it is.
        for (const id of documentIds)
          if (
            !held.includes(id) &&
            !(await sampleAllowed(tx, { documentId: id, mayRead }))
          )
            throw new StoreError("invalid-content");
        if (documentIds.join() !== held.join()) {
          await tx.designSamples.replace(ownerId, documentIds);
          await tx.audit.append({
            ...audit,
            resourceId: ownerId,
            details: { documentIds },
          });
        }
        return {
          documentId,
          chosenSamples: await sampleSet(tx, { ownerId, mayRead }),
        };
      });
    },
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
    /**
     * DG-608 (C7): what publishing the saved draft `documentId` would do to the followers of its
     * design (or of its package, for a draft in a package draft), counted the way the report of
     * proposing it counts them (`designImpact`, `followerCounts`) and over the same documents.
     * Only counts: no sample, title or look. Whoever may not write the draft gets the refusal a
     * save gets (`openDraft`), before anything is counted. A design or package nobody published
     * yet has no followers: `published` false and every count 0. A saved text that is no valid
     * design counts nothing either: `valid` false.
     */
    draftImpact({ actor, documentId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { draft, found, ownerId, published } = await openDraft(
          tx,
          actor,
          state,
          documentId,
        );
        const none = (valid) => ({
          documentId,
          published,
          valid,
          ...followerCounts({}),
        });
        if (!published) return none(true);
        const counting = {
          readable: publicationReader(c, tx, actor, state),
          tenantId: c.settings.tenantId,
          // Counts never depend on who may read a sample, so none is drawn.
          mayRead: async () => false,
          // The proposal's report reaches these first, however many are newer: so does this one.
          chosen: await sampleIds(tx, ownerId),
        };
        let report;
        if (found) {
          const plan = await planOf(tx, actor, state, found, draft);
          const changed = plan.members.filter((m) => m.change === "changed");
          if (!plan.manifest || changed.some((m) => !m.manifest))
            return none(false);
          report = await packageImpactReport(tx, {
            documentId: found.sourceId,
            manifest: plan.manifest,
            current: plan.current?.manifest ?? null,
            proposed: changed.map((m) => ({
              kind: m.kind,
              documentId: m.memberDocumentId,
              manifest: m.manifest,
            })),
            check: plan.check,
            ...counting,
          });
        } else {
          const texts = await tx.designRecords.revisionTexts([
            draft.headRevisionId,
          ]);
          const manifest = subjectData(
            draft.kind,
            texts.get(draft.headRevisionId) ?? "",
          );
          if (!manifest || typeof manifest.version !== "string")
            return none(false);
          report = await impactReport(tx, {
            kind: draft.kind,
            documentId: draft.lineage.sourceDocumentId,
            manifest,
            ...counting,
          });
        }
        return {
          documentId,
          published,
          valid: true,
          ...followerCounts(report.followers),
        };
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
        const mayRead = sampleReader(tx, actor, state);
        const chosen = await sampleIds(
          tx,
          await sampleOwner(tx, {
            kind: target.kind,
            documentId: p.targetDocumentId,
          }),
        );
        const report =
          target.kind === "design-package"
            ? await packageReport(tx, p, {
                text: row.text,
                readable,
                mayRead,
                chosen,
              })
            : await impactReport(tx, {
                kind: target.kind,
                documentId: p.targetDocumentId,
                manifest: requireManifest(subjectData(target.kind, row.text)),
                readable,
                tenantId: c.settings.tenantId,
                mayRead,
                chosen,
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
        return {
          proposalId,
          package: isPackage
            ? packageLine(
                manifest,
                await packageVersionOf(tx, document.publicationId),
              )
            : null,
          ...(await previewOf(tx, actor, state, {
            proposed,
            packageVersion: isPackage ? { documentId, manifest } : null,
            ownerId: await sampleOwner(tx, {
              kind: document.kind,
              documentId,
            }),
          })),
        };
      });
    },
  };
}
