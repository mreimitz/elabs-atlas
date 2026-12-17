import { StoreError } from "./store-errors.mjs";
import { commandAudit } from "./service-context.mjs";
import { requireUuid } from "./facts.mjs";
import { parseTemplate, compareVersions } from "./story-template.mjs";
import {
  presentationFront,
  publicationReader,
  approvedTemplateVersion,
  publishedTemplates,
  regroup,
  resolveTemplate,
  templateOf,
  versionCheck,
  versionStep,
} from "./story-templates.mjs";

/**
 * DG-228 D3: the template version reads and the one write of the template proposal review
 * (RS-18 P26, P38, D24; schema 79), spread onto `createPresentationContractServices`.
 *
 * - `publicationContract({ actor, publicationId })` StoryContract of exactly one brand template
 *   publication (publication.read): the as-approved view's template.
 * - `proposalContract({ actor, proposalId })` ProposalStoryContract of the template revision a
 *   proposal submits (proposal.read); a manifest that does not compile is `invalid-content`
 *   (422 validation-failed).
 * - `proposalReview({ actor, proposalId })` TemplateProposalReview: currentVersion is the
 *   version of the proposal's expected publication (the one it was submitted against, null for
 *   a first publication or one the caller may not read); the chosen stories, else the 5 newest
 *   following stories the caller may read, each compiled at its head under both versions.
 * - `setReviewStories({ actor, proposalId, documentIds, requestId })` TemplateReviewStories.
 *   Order: proposal.read (404), a template proposal still open (409 conflict), the author
 *   (403 forbidden), no earlier choice (409), every story live, naming this template and
 *   readable by the author (else `invalid-content`, 422 validation-failed, naming no story).
 *   Audited `proposal.template-review-stories`.
 * - `storyPanel({ actor, documentId })` StoryTemplatePanel (document.read on the story).
 * - `migrationDetail({ actor, documentId, publicationId })` TemplateMigrationDetail.
 *
 * Unknown, unreadable and wrong-kind resources are the same `not-found`. Readability is checked
 * at every read; nothing here is cached across requests.
 */
const OPEN = Object.freeze(["submitted", "changes-requested"]);
const REVIEW_STORIES = 5;
const NEWEST_SCAN = 500;
const MAX_CHANGES = 20;

export function createTemplateReviewServices({ c, compatibility }) {
  const notFound = () => new StoreError("not-found");
  const refused = (e) =>
    e instanceof StoreError &&
    ["not-found", "forbidden", "invalid-input"].includes(e.code);

  async function authorized(tx, actor, state, action, resource) {
    const facts = await c.load(tx, actor, state, action, resource);
    c.decide(facts, actor, state.now, action, resource);
    return facts;
  }
  /** The story `documentId` the caller may read at its head, with its text; null otherwise. */
  async function readableStory(tx, actor, state, documentId) {
    const row = await tx.presentationTemplates.document(documentId);
    if (!row || row.deleted || row.kind !== "story") return null;
    try {
      await authorized(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
        revisionId: row.headRevisionId,
      });
    } catch (e) {
      if (refused(e)) return null;
      throw e;
    }
    const text = await tx.presentationTemplates.revisionText(
      row.headRevisionId,
    );
    return text ? { ...row, text: text.text } : null;
  }
  /**
   * Whether `actor` may read revision `revisionId` of story `documentId` (document.read of
   * that revision): a migration row belongs to the revision it was recorded for, which can be
   * an older draft than the head a publication-only reader may read.
   */
  async function revisionReadable(tx, actor, state, documentId, revisionId) {
    try {
      await authorized(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
        revisionId,
      });
      return true;
    } catch (e) {
      if (refused(e)) return false;
      throw e;
    }
  }
  /** The proposal (proposal.read) of a `story-template` document, with its submitted text. */
  async function templateProposal(tx, actor, state, proposalId) {
    requireUuid(proposalId);
    const facts = await authorized(tx, actor, state, "proposal.read", {
      kind: "proposal",
      id: proposalId,
    });
    const p = facts.proposals[proposalId];
    const submitted = await tx.presentationTemplates.document(
      p.submittedDocumentId,
    );
    if (submitted?.kind !== "story-template") throw notFound();
    const row = await tx.presentationTemplates.revisionText(
      p.submittedRevisionId,
    );
    if (!row) throw notFound();
    return { p, text: row.text };
  }
  /** One publication's panel form (`resolved`, `latest`). */
  const point = (pub) => ({
    version: pub.version,
    publicationId: pub.publicationId,
    publicationNumber: pub.number,
    publishedAt: pub.createdAt,
  });
  // A story compiled under one version of its template. A story that pins a version is
  // compiled as if it pinned this one: the review asks how its slides fare under each version,
  // not whether its pin names it (under any other version the pin alone would be an error).
  // The text stays as saved, so the diagnostics' ranges point into the story's head.
  const inspect = async (text, manifest) => {
    const front = presentationFront(text);
    const asPinned =
      front.name === manifest.template && front.version !== null
        ? { ...manifest, version: front.version }
        : manifest;
    const inspection = await compatibility().inspectContent({
      kind: "story",
      yamlText: text,
      presentationTemplate: { manifest: asPinned },
    });
    return versionCheck(text, {
      valid: inspection.canPublish === true,
      issues: inspection.issues ?? [],
    });
  };
  const read = (fn) =>
    c.store.read(fn).catch((e) => {
      if (e?.code === "read-budget-exceeded")
        throw new StoreError("capacity-exceeded");
      throw e;
    });

  return {
    /** GET /api/v1/template-publications/{publicationId}/contract. */
    publicationContract({ actor, publicationId }) {
      requireUuid(publicationId);
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const pub =
          await tx.presentationTemplates.templatePublication(publicationId);
        if (!pub) throw notFound();
        if (!(await publicationReader(c, tx, actor, state)(pub)))
          throw notFound();
        const template = await templateOf(tx, pub.revisionId);
        if (!template) throw notFound();
        const contract = await compatibility().presentationContract(
          template.manifest,
        );
        if (!contract) throw new StoreError("unavailable");
        return {
          template: template.name,
          version: template.version,
          publicationId: pub.publicationId,
          documentId: pub.documentId,
          contract,
        };
      });
    },

    /** GET /api/v1/proposals/{proposalId}/story-contract. */
    proposalContract({ actor, proposalId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { p, text } = await templateProposal(
          tx,
          actor,
          state,
          proposalId,
        );
        const { manifest } = parseTemplate(text);
        if (!manifest) throw new StoreError("invalid-content");
        const contract = await compatibility().presentationContract(manifest);
        if (!contract) throw new StoreError("invalid-content");
        return {
          template: manifest.template,
          version: manifest.version,
          proposalId,
          documentId: p.submittedDocumentId,
          revisionId: p.submittedRevisionId,
          contract,
        };
      });
    },

    /** GET /api/v1/proposals/{proposalId}/template-review. */
    proposalReview({ actor, proposalId }) {
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { p, text } = await templateProposal(
          tx,
          actor,
          state,
          proposalId,
        );
        const { manifest: proposed } = parseTemplate(text);
        if (!proposed) throw new StoreError("invalid-content");
        const readable = publicationReader(c, tx, actor, state);
        let current = null;
        if (p.expectedPublicationId) {
          const pub = await tx.presentationTemplates.templatePublication(
            p.expectedPublicationId,
          );
          const found =
            pub && (await readable(pub))
              ? await templateOf(tx, pub.revisionId)
              : null;
          if (found && found.name === proposed.template) current = found;
        }
        const chosenIds =
          await tx.presentationTemplates.reviewStories(proposalId);
        const stories = [];
        if (chosenIds.length) {
          for (const id of chosenIds) {
            const story = await readableStory(tx, actor, state, id);
            if (story) stories.push(story);
          }
        } else {
          const newest = await tx.presentationTemplates.newestStories({
            limit: NEWEST_SCAN,
          });
          for (const candidate of newest.slice(0, NEWEST_SCAN)) {
            if (stories.length >= REVIEW_STORIES) break;
            const head = await tx.presentationTemplates.revisionText(
              candidate.headRevisionId,
            );
            if (!head) continue;
            const front = presentationFront(head.text);
            if (front.name !== proposed.template || front.pinned) continue;
            const story = await readableStory(
              tx,
              actor,
              state,
              candidate.documentId,
            );
            if (story) stories.push(story);
          }
        }
        const out = [];
        for (const story of stories) {
          const front = presentationFront(story.text);
          out.push({
            documentId: story.documentId,
            revisionId: story.headRevisionId,
            title: story.title,
            pinned: front.name === proposed.template && front.pinned,
            current: current
              ? await inspect(story.text, current.manifest)
              : null,
            proposed: await inspect(story.text, proposed),
          });
        }
        return {
          proposalId,
          template: proposed.template,
          currentVersion: current?.version ?? null,
          proposedVersion: proposed.version,
          step: current ? versionStep(current.version, proposed.version) : null,
          chosen: chosenIds.length > 0,
          stories: out,
        };
      });
    },

    /** POST /api/v1/proposals/{proposalId}/template-review-stories. */
    setReviewStories({ actor, proposalId, documentIds, requestId }) {
      requireUuid(proposalId);
      if (
        !Array.isArray(documentIds) ||
        documentIds.length < 1 ||
        documentIds.length > REVIEW_STORIES ||
        new Set(documentIds).size !== documentIds.length
      )
        throw new StoreError("invalid-input");
      documentIds.forEach(requireUuid);
      const audit = commandAudit(
        actor,
        "proposal.template-review-stories",
        requestId,
      );
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { p, text } = await templateProposal(
          tx,
          actor,
          state,
          proposalId,
        );
        if (!OPEN.includes(p.status)) throw new StoreError("conflict");
        if (p.authorId !== actor.id) throw new StoreError("forbidden");
        if ((await tx.presentationTemplates.reviewStories(proposalId)).length)
          throw new StoreError("conflict");
        const { manifest } = parseTemplate(text);
        if (!manifest) throw new StoreError("invalid-content");
        for (const id of documentIds) {
          const story = await readableStory(tx, actor, state, id);
          if (
            !story ||
            presentationFront(story.text).name !== manifest.template
          )
            throw new StoreError("invalid-content");
        }
        await tx.presentationTemplates.setReviewStories(
          proposalId,
          documentIds,
        );
        await tx.audit.append({
          ...audit,
          resourceId: proposalId,
          details: { documentIds },
        });
        return { proposalId, documentIds: [...documentIds] };
      });
    },

    /** GET /api/v1/stories/{documentId}/template. */
    storyPanel({ actor, documentId }) {
      requireUuid(documentId);
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const story = await readableStory(tx, actor, state, documentId);
        if (!story) throw notFound();
        const front = presentationFront(story.text);
        if (!front.name) throw notFound();
        const readable = publicationReader(c, tx, actor, state);
        const all = (await publishedTemplates(tx, front.name)).filter(
          (pub) => pub.documentId !== documentId,
        );
        all.sort(
          (a, b) =>
            compareVersions(b.version, a.version) ||
            a.createdAt.localeCompare(b.createdAt),
        );
        // DG-573: the reader's permission is asked only for the versions the
        // panel shows, best candidate first, not for every release.
        let latest = null;
        for (const pub of all)
          if (await readable(pub)) {
            latest = pub;
            break;
          }
        // DG-321 D2: the story resolves as its views do (story-templates `resolveTemplate`):
        // its pin, else the highest of the major its current publication recorded for this
        // template, else the highest; a newer major stays `latest` until the story accepts it.
        // DG-547: a design in a theme package resolves through the package (its pin included).
        const resolved = await resolveTemplate(tx, {
          ...front,
          approved: await approvedTemplateVersion(tx, documentId),
          readable,
        });
        if (!latest || !resolved) throw notFound();
        const document = await tx.presentationTemplates.document(
          latest.documentId,
        );
        const facts = await c.load(tx, actor, state, "publication.read", {
          kind: "publication",
          id: latest.publicationId,
        });
        const meta =
          facts.publications?.[latest.publicationId]?.displayMetadata;
        const title =
          meta?.status === "recorded" && typeof meta.title === "string"
            ? meta.title
            : (document?.title ?? latest.name);
        // What changed: the template document's own publications after
        // `resolved` up to `latest`, each with its step and approval summary.
        const history = await tx.presentationTemplates.documentPublications(
          latest.documentId,
        );
        const known = new Map(all.map((pub) => [pub.publicationId, pub]));
        const steps = [];
        let previous = null;
        for (const entry of history) {
          const template = await templateOf(tx, entry.revisionId);
          if (!template || template.name !== front.name) continue;
          const step = previous
            ? versionStep(previous, template.version)
            : null;
          previous = template.version;
          if (
            !step ||
            !known.has(entry.publicationId) ||
            compareVersions(template.version, resolved.version) !== 1 ||
            compareVersions(template.version, latest.version) === 1
          )
            continue;
          steps.push({
            version: template.version,
            publicationId: entry.publicationId,
            publishedAt: entry.createdAt,
            step,
            summary: entry.summary.slice(0, 2000),
          });
        }
        // The newest the reader may read, newest first.
        const changes = [];
        for (const change of steps.reverse()) {
          if (changes.length === MAX_CHANGES) break;
          if (await readable(known.get(change.publicationId)))
            changes.push(change);
        }
        const [migration] = await tx.presentationTemplates.migrations({
          documentId,
        });
        const migrationReadable =
          migration &&
          (await readable({ publicationId: migration.publicationId })) &&
          (await revisionReadable(
            tx,
            actor,
            state,
            documentId,
            migration.revisionId,
          ));
        return {
          documentId,
          template: front.name,
          templateDocument: { documentId: latest.documentId, title },
          mode: front.pinned ? "pinned" : "latest",
          resolved: point(resolved),
          latest: point(latest),
          step: versionStep(resolved.version, latest.version),
          changes,
          migration: migrationReadable
            ? {
                publicationId: migration.publicationId,
                valid: migration.valid,
                diagnosticTotal: migration.diagnosticTotal,
              }
            : null,
        };
      });
    },

    /** GET /api/v1/stories/{documentId}/template-migrations/{publicationId}. */
    migrationDetail({ actor, documentId, publicationId }) {
      requireUuid(documentId);
      requireUuid(publicationId);
      return read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const story = await readableStory(tx, actor, state, documentId);
        if (!story) throw notFound();
        const [row] = await tx.presentationTemplates.migrations({
          documentId,
          publicationId,
        });
        if (
          !row ||
          !(await revisionReadable(
            tx,
            actor,
            state,
            documentId,
            row.revisionId,
          ))
        )
          throw notFound();
        const pub =
          await tx.presentationTemplates.templatePublication(publicationId);
        if (!pub || !(await publicationReader(c, tx, actor, state)(pub)))
          throw notFound();
        const previous = await tx.presentationTemplates.previousPublication(
          pub.documentId,
          pub.number,
        );
        const [next, before] = await Promise.all([
          templateOf(tx, pub.revisionId),
          previous ? templateOf(tx, previous.revisionId) : null,
        ]);
        if (!next || !before) throw notFound();
        return {
          documentId,
          revisionId: row.revisionId,
          publicationId,
          template: next.name,
          version: next.version,
          previousVersion: before.version,
          createdAt: row.createdAt,
          valid: row.valid,
          diagnosticTotal: row.diagnosticTotal,
          slides: regroup(row.diagnostics),
        };
      });
    },
  };
}
