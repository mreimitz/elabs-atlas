import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import YAML from "yaml";
import { backfillDesignPackages } from "../../server/managed/design-package-backfill.mjs";
import {
  clearDesignResolutionCache,
  resolvePublications,
} from "../../server/managed/design-resolution.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { call, NAME, templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-547: the shared PostgreSQL world of the theme package suites (managed-design-packages and
 * managed-design-packages-migration), on `templateWorld`. Not a suite itself.
 */
const text = (file) =>
  readFileSync(
    new URL(`../../tests/fixtures/design/${file}`, import.meta.url),
    "utf8",
  );
export const THEME = YAML.parse(text("corporate.theme.yaml"));
const { "theme-version": _pin, ...PAPER } = YAML.parse(
  text("whitepaper.document-design.yaml"),
);
/** The theme without artwork (the pictures would have to be stored first). */
export const themeText = (version, accent = "#009845") =>
  YAML.stringify({
    ...THEME,
    version,
    artwork: {},
    brand: { ...THEME.brand, accent },
  });
/** A document design that follows its theme. */
export const paperText = (version, extra = {}) =>
  YAML.stringify({ ...PAPER, version, ...extra });

const fixtureAudit = (actor) => ({
  actorId: actor.id,
  action: "design-packages.fixture",
  requestId: randomUUID(),
});

/**
 * A document with one revision, written through the repository; with `origin` a private copy of
 * that publication, as a draft of it is.
 */
export const stored = (
  tx,
  actor,
  folderId,
  kind,
  title,
  source,
  origin = null,
) =>
  tx.documents.createWithRevision({
    folderId,
    ownerId: actor.id,
    title,
    kind,
    visibility: origin ? "private" : "shared",
    origin,
    revision: {
      ...(origin
        ? { reviewBasePublicationId: origin.sourcePublicationId }
        : {}),
      sourceBytes: Buffer.from(source),
      actorId: actor.id,
      valid: true,
      schemaVersion: "1",
      rendererVersion: CONTENT_RENDERER,
    },
    audit: fixtureAudit(actor),
  });

/** `source` appended as the document's next revision, reviewed against its publication. */
export async function appendStored(tx, actor, documentId, source) {
  const doc = await tx.documents.get(documentId);
  await tx.documents.append({
    documentId,
    expectedHeadRevisionId: doc.headRevisionId,
    expectedVersion: doc.version,
    revision: {
      sourceBytes: Buffer.from(source),
      reviewBasePublicationId: doc.publicationId ?? null,
      actorId: actor.id,
      valid: true,
      schemaVersion: "1",
      rendererVersion: CONTENT_RENDERER,
    },
    audit: fixtureAudit(actor),
  });
}

/**
 * A publication of the document's head revision written as an approval leaves it, but without
 * the approval's records and without a package version: what older code (or a repository
 * fixture) leaves. `actor` is the revision's author (check_publication_content). `submittedId` is
 * the private copy whose head is published, the document itself when omitted.
 */
export async function publishStored(
  tx,
  actor,
  documentId,
  submittedId = documentId,
) {
  const doc = await tx.documents.get(documentId);
  const { headRevisionId } = await tx.documents.get(submittedId);
  const number =
    Number(
      (
        await tx.query(
          "SELECT coalesce(max(number),0) AS n FROM publications WHERE document_id=$1",
          [documentId],
        )
      ).rows[0].n,
    ) + 1;
  const proposal = await tx.proposals.insert({
    tenantId,
    targetDocumentId: documentId,
    submittedDocumentId: submittedId,
    submittedRevisionId: headRevisionId,
    expectedPublicationId: doc.publicationId ?? null,
    authorId: actor.id,
    submittedTitle: doc.title,
    submittedKind: doc.kind,
    submissionSummary: "Fixture",
    audit: fixtureAudit(actor),
  });
  await tx.query(
    "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
    [proposal.id, actor.id],
  );
  await tx.audit.append({
    ...fixtureAudit(actor),
    resourceId: proposal.id,
    resourceVersion: "2",
  });
  const publication = await tx.publications.insert({
    tenantId,
    documentId,
    number,
    revisionDocumentId: submittedId,
    revisionId: headRevisionId,
    proposalId: proposal.id,
    authorId: actor.id,
    approverId: actor.id,
    rendererVersion: CONTENT_RENDERER,
    audit: fixtureAudit(actor),
  });
  await tx.query(
    "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
    [documentId, publication.id],
  );
  await tx.audit.append({
    ...fixtureAudit(actor),
    resourceId: documentId,
    resourceVersion: (await tx.documents.get(documentId)).version,
  });
  return publication;
}

/**
 * The design released once more per text, each from a private copy of the release before it, as
 * the Design area releases: written directly, for speed. Not for a design of a package. The copies
 * stand in the design's folder unless `draftFolderId` names another: the editor puts a draft in
 * its author's Personal area, where a test that restores them needs them (DG-572).
 */
export const releaseStored = (
  store,
  actor,
  documentId,
  texts,
  { draftFolderId = null } = {},
) =>
  store.transaction(async (tx) => {
    const design = await tx.documents.get(documentId);
    let publicationId = design.publicationId;
    for (const source of texts) {
      const { rows } = await tx.query(
        "SELECT revision_id FROM publications WHERE id=$1",
        [publicationId],
      );
      const draft = await stored(
        tx,
        actor,
        draftFolderId ?? design.folderId,
        design.kind,
        `${design.title} (draft)`,
        source,
        {
          sourceDocumentId: documentId,
          sourcePublicationId: publicationId,
          sourceRevisionId: rows[0].revision_id,
        },
      );
      publicationId = (await publishStored(tx, actor, documentId, draft.id)).id;
    }
  });

/** The second story design and the second document design of `packageWorld`. */
export const NOTES = "house-notes";
export const BRIEF = "brief";

/**
 * The Design area with its sections' owners, and the corporate theme's designs, each published
 * through its ordinary approval before any package exists: the theme 1.4.0, the story designs
 * `house-brand` 2.1.0 and `house-notes` 1.0.0, and the document designs `whitepaper` 1.2.0 and
 * `brief` 1.0.0.
 *
 * Erin administers. Paula owns Themes, Story designs and Document designs (no administrator);
 * Theo owns Themes alone, Dora Document designs alone; Nick is signed in and owns nothing.
 * `backfill()` makes the corporate package (1.0.0).
 */
export async function packageWorld(t, options = {}) {
  clearDesignResolutionCache();
  // `options` goes to `templateWorld` as is (its `seams`, `services`, `logger`).
  const w = await templateWorld(t, options);
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  };
  const folders = createFolderServices({ ...settings, directory: w.directory });
  const reads = createManagedReadServices(settings);
  const erin = await w.employee("Erin", [w.adminGroup]),
    paula = await w.employee("Paula"),
    theo = await w.employee("Theo"),
    dora = await w.employee("Dora"),
    nick = await w.employee("Nick");
  const { children: sections } = await folders.ensureDesignArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  /** Makes `people` the owners of Design section `slot`, and nobody else. */
  const setOwners = async (slot, people) => {
    const folderId = sections[slot].id;
    await folders.setGrants({
      actor: erin.actor,
      folderId,
      input: {
        accessMode: "inherited",
        owners: people.map(selection),
        grants: people.map((who) => ({
          principal: selection(who),
          role: "folder-owner",
        })),
      },
      ifMatch: (await reads.folder({ actor: erin.actor, folderId })).etag,
      requestId: randomUUID(),
    });
  };
  await setOwners("design-themes", [erin, paula, theo]);
  await setOwners("design-stories", [erin, paula]);
  await setOwners("design-documents", [erin, paula, dora]);

  const published = (response) => {
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  const design = async (slot, kind, title, manifest) => {
    const place = {
      actor: paula.actor,
      folderId: sections[slot].id,
      title,
      manifest,
      requestId: randomUUID(),
    };
    const doc = (
      kind === "story-template"
        ? await w.content.createTemplate(place)
        : await w.content.createDesign({ ...place, kind })
    ).value;
    published(await w.approve(paula, await w.propose(paula, doc.id)));
    return doc.id;
  };
  /** Story design `house-brand` at `version`, following the theme. */
  const houseText = (version, change = () => {}) =>
    w.manifest(version, (m) => {
      m.theme = "corporate";
      change(m);
    });
  const notesText = (version, change = () => {}) =>
    houseText(version, (m) => {
      m.template = NOTES;
      change(m);
    });
  const briefText = (version, extra = {}) =>
    paperText(version, { design: BRIEF, ...extra });
  const ids = {
    theme: await design(
      "design-themes",
      "theme",
      "Corporate",
      themeText("1.4.0"),
    ),
    house: await design(
      "design-stories",
      "story-template",
      "House brand",
      houseText("2.1.0"),
    ),
    notes: await design(
      "design-stories",
      "story-template",
      "House notes",
      notesText("1.0.0"),
    ),
    whitepaper: await design(
      "design-documents",
      "document-design",
      "Whitepaper",
      paperText("1.2.0"),
    ),
    brief: await design(
      "design-documents",
      "document-design",
      "Brief",
      briefText("1.0.0"),
    ),
  };

  const storyText = (title, { template = NAME, pin = "" } = {}) =>
    w
      .deck(title)
      .replace(`template: ${NAME}\n`, `template: ${template}\n${pin}`);
  /** A story in the Brand folder, published through the Owner's approval. */
  const story = async (title, options) => {
    const doc = await w.presentation(
      w.author,
      w.brand.id,
      title,
      storyText(title, options),
    );
    published(await w.approve(w.owner, await w.propose(w.author, doc.id)));
    return doc.id;
  };
  /** A document in the Brand folder on document design `name`, published the same way. */
  const paper = async (title, name = "whitepaper") => {
    const doc = (
      await w.content.create({
        actor: w.author.actor,
        input: {
          folderId: w.brand.id,
          title,
          kind: "doc",
          yaml: `---\ntitle: ${title}\ndesign: ${name}\n---\n\n# ${title}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
    published(await w.approve(w.owner, await w.propose(w.author, doc.id)));
    return doc.id;
  };

  const logged = [];
  const backfill = (options = {}) =>
    backfillDesignPackages({
      store: w.store,
      tenantId,
      directory: w.directory,
      administratorEvidence: w.administratorEvidence,
      actor: erin.actor,
      logger: (entry) => logged.push(entry),
      ...options,
    });
  /** Every package publication's text, oldest first. */
  const packageTexts = async () =>
    (
      await w.db.query(
        "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM publications p JOIN documents d ON d.id=p.document_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='design-package' ORDER BY d.id,p.number",
      )
    ).rows.map((row) => row.text);
  const packageVersions = async () =>
    (await packageTexts()).map((source) => YAML.parse(source).version);
  /**
   * The corporate package document of record: the published package in the Design area's Themes
   * section. DG-611: a design system in a Personal or team folder is published too, where it lies.
   */
  const packageRecord = async () => {
    const { rows } = await w.db.query(
      "SELECT d.id FROM documents d JOIN folders f ON f.id=d.folder_id WHERE d.kind='design-package' AND d.publication_id IS NOT NULL AND f.slot='design-themes'",
    );
    assert.equal(rows.length, 1, "one published package");
    return w.record(rows[0].id);
  };
  /** The text of revision `id`. */
  const revisionText = async (id) =>
    (
      await w.db.query(
        "SELECT convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [id],
      )
    ).rows[0].text;
  /** The declared version of document `id`'s current publication. */
  const currentVersion = async (id) => {
    const { rows } = await w.db.query(
      "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
      [id],
    );
    return YAML.parse(rows[0].text).version;
  };

  const draftOf = async (who, input) => {
    const response = await w.post(who, "/api/v1/design-drafts", input);
    assert.equal(response.status, 201, response.body);
    return validateManagedModel("DesignDraft", response.json);
  };
  /** A save as the editor makes it: a draft keeps the base its creation gave it. */
  const saveDraft = async (who, documentId, yaml) => {
    const d = await w.record(documentId);
    await w.content.save({
      actor: who.actor,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Next version",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: documentId,
        version: d.version,
      }),
      requestId: randomUUID(),
    });
  };
  /** The submit command's input for the draft's head. */
  const proposalInput = async (targetId, documentId) => {
    const [target, draft] = [
      await w.record(targetId),
      await w.record(documentId),
    ];
    return {
      targetDocumentId: targetId,
      submittedDocumentId: documentId,
      submittedRevisionId: draft.headRevisionId,
      expectedPublicationId: target.publicationId,
      summary: "Next version",
    };
  };
  /** Submits the draft's head; `base` the publication it began on (default the current one). */
  const submit = async (who, targetId, documentId, base) => {
    const input = await proposalInput(targetId, documentId);
    return w.post(who, "/api/v1/proposals", {
      ...input,
      expectedPublicationId: base ?? input.expectedPublicationId,
    });
  };
  /**
   * `who`'s draft of the corporate package with `changes` (`{ theme: text, house: text, ... }`)
   * saved into member drafts, and the package at `version` (kept when omitted):
   * `{ packageId, draftId, members }`, `members` the member drafts' ids.
   */
  const packageDraft = async (who, changes, version = null) => {
    const { id: packageId } = await packageRecord();
    const members = {};
    let draftId = null;
    for (const [key, source] of Object.entries(changes)) {
      const opened = await draftOf(who, {
        sourcePublicationId: (await w.record(ids[key])).publicationId,
      });
      assert.ok(opened.packageDraftId, "a packaged design opens its package");
      draftId ??= opened.packageDraftId;
      assert.equal(opened.packageDraftId, draftId, "one package draft");
      members[key] = opened.documentId;
      await saveDraft(who, opened.documentId, source);
    }
    draftId ??= (await draftOf(who, { packageId })).documentId;
    if (version) await setVersion(who, draftId, version);
    return { packageId, draftId, members };
  };
  /** The person's one version number: the package draft's `version` line. */
  const setVersion = async (who, draftId, version) => {
    const source = await revisionText((await w.record(draftId)).headRevisionId);
    assert.match(source, /^version: /m);
    await saveDraft(
      who,
      draftId,
      source.replace(/^version: .*$/m, `version: ${version}`),
    );
  };
  /** `packageDraft` proposed: the `ReviewProposal` the submit answered. */
  const propose = async (who, changes, version) => {
    const draft = await packageDraft(who, changes, version);
    const response = await submit(who, draft.packageId, draft.draftId);
    assert.equal(response.status, 201, response.body);
    return { ...draft, p: response.json };
  };
  const proposalAs = async (who, p) => {
    const response = await w.get(who, `/api/v1/proposals/${p.id}`);
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  /** The approve command, for someone who cannot read the proposal: `reader` reads its etag. */
  const approveAs = async (who, p, reader) => {
    const current = await w.get(reader, `/api/v1/proposals/${p.id}`);
    assert.equal(current.status, 200, current.body);
    return call(w.port, `/api/v1/proposals/${p.id}/approve`, {
      method: "POST",
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "If-Match": current.headers.etag,
        "Idempotency-Key": randomUUID(),
      }),
      body: JSON.stringify({
        expectedPublicationId: p.expectedPublicationId,
        submittedRevisionId: p.submittedRevisionId,
        comment: "Approved.",
      }),
    });
  };
  const impact = async (who, p) => {
    const response = await w.get(
      who,
      `/api/v1/proposals/${p.id}/design-impact`,
    );
    assert.equal(response.status, 200, response.body);
    return validateManagedModel("DesignImpact", response.json);
  };
  /** DG-552: what the designs of proposal `p` look like, as `who` reads it. */
  const preview = async (who, p) => {
    const response = await w.get(
      who,
      `/api/v1/proposals/${p.id}/design-preview`,
    );
    assert.equal(response.status, 200, response.body);
    return validateManagedModel("DesignPreview", response.json);
  };
  /** DG-552: what the saved draft `documentId` looks like, as `who` reads it. */
  const draftPreview = async (who, documentId) => {
    const response = await w.get(
      who,
      `/api/v1/design-drafts/${documentId}/preview`,
    );
    assert.equal(response.status, 200, response.body);
    return validateManagedModel("DesignDraftPreview", response.json);
  };
  /** The command that chooses the documents the design of draft `documentId` is tried out on. */
  const putSamples = (who, documentId, documentIds) =>
    call(w.port, `/api/v1/design-drafts/${documentId}/samples`, {
      method: "PUT",
      headers: w.headers(who, { "Content-Type": "application/json" }),
      body: JSON.stringify({ documentIds }),
    });
  /** The documents of every sample set, in order: `{ [design document id]: [id] }`. */
  const sampleSets = async () =>
    Object.fromEntries(
      (
        await w.db.query(
          "SELECT design_document_id AS id,array_agg(document_id ORDER BY position) AS ids FROM design_samples GROUP BY 1",
        )
      ).rows.map((row) => [row.id, row.ids]),
    );
  /** What content document `id`'s current publication draws in `view`. */
  const view = async (id, name = "live") => {
    const { publicationId } = await w.record(id);
    const resolution = (
      await w.store.read((tx) =>
        resolvePublications(tx, {
          publicationIds: [publicationId],
          view: name,
          readable: async () => true,
          tenantId,
        }),
      )
    ).get(publicationId);
    assert.deepEqual(resolution.problems, []);
    return resolution;
  };
  /** `[package, design, theme]` versions of `view`. */
  const versions = async (id, name) => {
    const r = await view(id, name);
    return [
      r.package?.version ?? null,
      r.design?.version ?? null,
      r.theme?.version ?? null,
    ];
  };
  /** What a refused command must leave as it was. */
  const written = async () =>
    (
      await w.db.query(
        "SELECT (SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM proposals) AS proposals,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM design_package_members) AS members,(SELECT array_agg(id::text||':'||coalesce(publication_id::text,'') ORDER BY id) FROM documents) AS current",
      )
    ).rows[0];
  return {
    w,
    erin,
    paula,
    theo,
    dora,
    nick,
    sections,
    ids,
    folders,
    reads,
    logged,
    published,
    houseText,
    notesText,
    briefText,
    storyText,
    story,
    paper,
    backfill,
    packageTexts,
    packageVersions,
    packageRecord,
    revisionText,
    currentVersion,
    draftOf,
    saveDraft,
    proposalInput,
    submit,
    packageDraft,
    setVersion,
    propose,
    proposalAs,
    approveAs,
    impact,
    preview,
    setOwners,
    draftPreview,
    putSamples,
    sampleSets,
    view,
    versions,
    written,
  };
}
