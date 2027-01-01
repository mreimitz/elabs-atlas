import { DESIGN_NAME, FOLLOW_KEYWORD } from "./design-names.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-572 part C3: what was published, proposed and approved. `restore-services.mjs` decides
 * which documents come back and where they go; this module reads the backup's record of their
 * reviews, works out which of it can stand on this server, and gives the order in which to
 * write it.
 *
 * - History belongs to a document the restore creates under its own id. A live document's
 *   record is never touched, and one that comes back under a new id starts without one.
 * - A publication keeps its number, date, author and approver, and the exact versions of the
 *   template, designs and package it was approved against. Nothing is approved anew.
 * - Nobody is named in another person's place, and nothing is made up: a record that needs a
 *   person, text or publication this server does not have is left out and counted. One version
 *   left out leaves out every version of that document, so a document never shows an older
 *   version as its current one.
 * - What was never approved (open, rejected, withdrawn) is shown to those who review for the
 *   document's folder. It comes back only with that folder, never to the reviewers of another.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
/** The manifest's statement that versions carry all a restore needs (a later backup's). */
const COMPLETE = "published-proposed-or-pinned-by-one-of-them";
const STATES = new Set([
  "submitted",
  "changes-requested",
  "rejected",
  "withdrawn",
  "approved",
]);

const invalid = () => {
  throw new StoreError("backup-manifest-invalid");
};
const is = (test) => (value) => (test(value) ? value : invalid());
const object = is((v) => v && typeof v === "object" && !Array.isArray(v));
const uuid = is((v) => typeof v === "string" && UUID.test(v));
const text = is((v) => typeof v === "string");
const flag = is((v) => typeof v === "boolean");
const count = is((v) => Number.isSafeInteger(v) && v >= 0);
const hash = is((v) => typeof v === "string" && SHA256.test(v));
const designName = is(
  (v) => typeof v === "string" && DESIGN_NAME.test(v) && v !== FOLLOW_KEYWORD,
);
const time = is((v) => typeof v === "string" && Number.isFinite(Date.parse(v)));
const any = (v) => v;
const maybe = (check) => (value) => (value === null ? null : check(value));
const each = (check) => (value) =>
  (Array.isArray(value) ? value : invalid()).map(check);
/** A record with exactly the named fields; a field the backup adds later is ignored. */
const shape = (fields) => {
  const entries = Object.entries(fields);
  return (value) => {
    object(value);
    const out = {};
    for (const [name, check] of entries) out[name] = check(value[name]);
    return out;
  };
};

const shownVersion = maybe(
  shape({
    documentId: uuid,
    publicationId: uuid,
    name: text,
    version: any,
    pinned: flag,
    createdAt: time,
  }),
);
const publicationRecord = shape({
  publicationId: uuid,
  number: count,
  proposalId: uuid,
  revisionDocumentId: uuid,
  revisionId: uuid,
  authorId: uuid,
  approverId: uuid,
  rendererVersion: text,
  createdAt: time,
  displayStatus: any,
  sourceReviewedProposalId: maybe(uuid),
  storyTemplate: shownVersion,
  theme: shownVersion,
  documentDesign: shownVersion,
  designPackage: shownVersion,
  packageMembers: each(
    shape({
      documentId: uuid,
      publicationId: uuid,
      kind: text,
      name: text,
      version: any,
      changed: any,
      createdAt: time,
    }),
  ),
});
const proposalRecord = shape({
  proposalId: uuid,
  status: is((v) => STATES.has(v)),
  targetDocumentId: maybe(uuid),
  targetFolderId: maybe(uuid),
  submittedDocumentId: uuid,
  submittedRevisionId: uuid,
  submittedCopyOf: maybe(
    shape({ documentId: uuid, publicationId: uuid, revisionId: uuid }),
  ),
  expectedPublicationId: maybe(uuid),
  resealedRevisionId: maybe(uuid),
  // DG-610 (schema 178): a backup made before it has no such field, so no redraw.
  redrawDesign: (value) => maybe(designName)(value ?? null),
  approvedRevisionId: maybe(uuid),
  createdDocumentId: maybe(uuid),
  createdRevisionId: maybe(uuid),
  authorId: uuid,
  createdAt: time,
  displayStatus: any,
  title: maybe(text),
  kind: maybe(text),
  summary: maybe(text),
  comment: text,
  decision: maybe(shape({ actorId: uuid, decidedAt: time, comment: text })),
  reviewedStories: each(
    shape({ position: count, documentId: uuid, createdAt: time }),
  ),
  packageMembers: each(
    shape({
      documentId: uuid,
      submittedDocumentId: uuid,
      submittedRevisionId: uuid,
      expectedPublicationId: maybe(uuid),
      createdAt: time,
    }),
  ),
});
const revisionRecord = shape({
  revisionId: uuid,
  documentId: uuid,
  kind: text,
  actorId: uuid,
  contentHash: hash,
  byteLength: count,
  createdAt: time,
  summary: text,
  savedAs: text,
  schemaVersion: text,
  rendererVersion: text,
  valid: flag,
  diagnostics: any,
  reviewTargetId: uuid,
  reviewBasePublicationId: maybe(uuid),
  dependencies: each(
    shape({
      reference: text,
      kind: text,
      documentId: uuid,
      revisionId: uuid,
      contentHash: hash,
      sourcePublicationId: maybe(uuid),
      sourceTargetDocumentId: maybe(uuid),
    }),
  ),
  overrideBases: each(
    shape({
      directive: text,
      reference: text,
      fragment: any,
      occurrence: count,
      bodyHash: text,
      sourceHash: maybe(text),
      basisRevisionId: maybe(uuid),
    }),
  ),
  catalog: maybe(
    shape({
      registration: text,
      parts: each(
        shape({
          reference: text,
          requestedReferences: any,
          metadataHash: hash,
          byteLength: count,
          adapterVersion: text,
          iconIndexHash: any,
          provenance: text,
          sources: each(
            shape({
              role: any,
              vendor: any,
              documentId: uuid,
              revisionId: uuid,
              contentHash: hash,
              sourcePublicationId: maybe(uuid),
              sourceTargetDocumentId: maybe(uuid),
            }),
          ),
        }),
      ),
    }),
  ),
  images: each(
    shape({
      assetId: uuid,
      contentType: text,
      contentHash: hash,
      byteLength: count,
    }),
  ),
  blocks: each(
    shape({
      blockId: uuid,
      blockRevisionId: uuid,
      kind: text,
      title: text,
      number: count,
      contentHash: hash,
      byteLength: count,
    }),
  ),
  // DG-557: the version a person saved that the conversion of older charts made this one
  // from (null for a chart's first), or null when a person saved it. An older backup does
  // not say.
  converted: (v) =>
    v === undefined
      ? null
      : maybe(shape({ authoredRevisionId: maybe(uuid) }))(v),
});
const oneOf = (...values) => is((v) => values.includes(v));
/**
 * One folder request (DG-572 C3c). `namedAudience` is null in a backup of the time when it did
 * not yet say whether the request was for named people only.
 */
const folderRequestRecord = shape({
  folderPublicationId: uuid,
  mode: oneOf("request", "direct"),
  status: oneOf(
    "submitted",
    "publishing",
    "approved",
    "rejected",
    "withdrawn",
    "stopped",
  ),
  requesterId: uuid,
  sourceFolderId: uuid,
  destinationFolderId: uuid,
  publicFolderId: uuid,
  summary: text,
  createdAt: time,
  namedAudience: (v) => (v === undefined ? null : maybe(flag)(v)),
  decision: maybe(shape({ actorId: uuid, decidedAt: time, comment: text })),
  publishedCount: count,
  foldersDone: count,
  batchCount: count,
  failure: maybe(shape({ code: text, position: maybe(count), failedAt: time })),
  stopped: maybe(shape({ actorId: uuid, stoppedAt: time })),
  folders: each(
    shape({
      sourceFolderId: uuid,
      publicFolderId: uuid,
      publicParentId: uuid,
      action: oneOf("create", "existing"),
      name: text,
      depth: count,
    }),
  ),
  items: each(
    shape({
      position: count,
      sourceDocumentId: uuid,
      sourceRevisionId: uuid,
      sourceFolderId: uuid,
      publicDocumentId: uuid,
      action: oneOf("create", "update", "unchanged"),
      kind: text,
      title: text,
      contentHash: hash,
    }),
  ),
});

/**
 * Reads the backup's record of reviews. `section` is the manifest's `reviewHistory`,
 * `readRecord(file, format)` reads one listed record file and `read(file)` the bytes of one
 * listed file; both check length and hash. Null when the backup has none, or is of the time
 * when it did not yet record all that a restore needs.
 */
export async function readRestoreHistory({ section, readRecord, read }) {
  if (section === null || object(section).scope?.revisions !== COMPLETE)
    return null;
  const proposals = new Map(),
    publications = new Map(),
    revisions = new Map(),
    requests = new Map();
  let registrations = {};
  const take = (map, key, value) => {
    if (map.has(key)) invalid();
    map.set(key, value);
  };
  for (const f of each(object)(section.files)) {
    if (f.kind === "folder-request") {
      const value = await readRecord(f, "atlas-backup-folder-request");
      const request = folderRequestRecord(value);
      take(requests, request.folderPublicationId, request);
      for (const r of each(revisionRecord)(value.revisions))
        revisions.set(r.revisionId, r);
      continue;
    }
    if (f.kind === "catalog-registrations") {
      registrations = object(
        (await readRecord(f, "atlas-backup-catalog-registrations"))
          .registrations,
      );
      continue;
    }
    const value =
      f.kind === "pinned"
        ? await readRecord(f, "atlas-backup-pinned-versions")
        : f.kind === "document" || f.kind === "folder"
          ? await readRecord(f, "atlas-backup-review-history")
          : invalid();
    const documentId = f.kind === "document" ? uuid(value.documentId) : null;
    if (f.kind !== "pinned")
      for (const p of each(proposalRecord)(value.proposals))
        take(proposals, p.proposalId, { ...p, documentId });
    if (documentId !== null)
      for (const p of each(publicationRecord)(value.publications))
        take(publications, p.publicationId, { ...p, documentId });
    // The same version may be named by more than one record.
    for (const r of each(revisionRecord)(value.revisions))
      revisions.set(r.revisionId, r);
  }
  const stored = new Map();
  for (const f of each(object)(section.storedFiles)) {
    const directory = text(f.path).split("/")[1];
    stored.set(`${directory}/${hash(f.contentHash)}`, f);
  }
  const file = (directory, contentHash) =>
    stored.get(`${directory}/${contentHash}`) ?? invalid();
  const bytes = (directory, contentHash) => read(file(directory, contentHash));
  return {
    proposals,
    publications,
    revisions,
    requests,
    ofDocument: {
      publications: groupBy(publications.values(), (p) => p.documentId),
      proposals: groupBy(
        proposals.values(),
        (p) => p.documentId ?? p.submittedDocumentId,
      ),
      revisions: groupBy(revisions.values(), (r) => r.documentId),
    },
    sourceText: (r) => bytes("revisions", r.contentHash),
    blockText: async (b) =>
      (await bytes("blocks", b.contentHash)).toString("utf8"),
    image: (i) => ({
      ...file("images", i.contentHash),
      contentType: i.contentType,
    }),
    /** The catalog parts of a version as the store takes them, or null for none. */
    async manifest(r) {
      if (r.catalog === null) return null;
      const catalogSnapshots = [];
      for (const p of r.catalog.parts)
        catalogSnapshots.push({
          reference: p.reference,
          requestedReferences: p.requestedReferences,
          catalogEntry: JSON.parse(
            (await bytes("catalog-parts", p.metadataHash)).toString("utf8"),
          ),
          metadataHash: p.metadataHash,
          adapterVersion: p.adapterVersion,
          iconIndexHash: p.iconIndexHash,
          provenance: p.provenance,
          sources: p.sources.map((s) => ({
            role: s.role,
            vendor: s.vendor,
            documentId: s.documentId,
            revisionId: s.revisionId,
            contentHash: s.contentHash,
            authority:
              s.sourcePublicationId === null
                ? { type: "direct" }
                : {
                    type: "publication",
                    publicationId: s.sourcePublicationId,
                    targetDocumentId: s.sourceTargetDocumentId,
                  },
          })),
        });
      return {
        version: 2,
        registrationSnapshot: object(registrations[r.catalog.registration]),
        catalogSnapshots,
      };
    },
    hasRegistration: (r) =>
      r.catalog === null ||
      Object.hasOwn(registrations, r.catalog.registration),
  };
}

function groupBy(values, keyOf) {
  const out = new Map();
  for (const value of values) {
    const key = keyOf(value);
    if (out.has(key)) out.get(key).push(value);
    else out.set(key, [value]);
  }
  return out;
}

/** The publication with the highest number, or null. */
const newest = (publications) =>
  publications.reduce(
    (a, b) => (a === null || b.number > a.number ? b : a),
    null,
  );

/** The people, documents, publications, versions, proposals and folders one version names. */
const namedByRevision = (r) => ({
  people: [r.actorId],
  documents: [
    r.reviewTargetId,
    ...r.dependencies.map((d) => d.documentId),
    ...(r.catalog?.parts ?? []).flatMap((p) =>
      p.sources.map((s) => s.documentId),
    ),
  ],
  publications: [
    r.reviewBasePublicationId,
    ...r.dependencies.map((d) => d.sourcePublicationId),
    ...(r.catalog?.parts ?? []).flatMap((p) =>
      p.sources.map((s) => s.sourcePublicationId),
    ),
  ],
  revisions: [
    ...r.dependencies.map((d) => d.revisionId),
    ...r.overrideBases.map((b) => b.basisRevisionId),
    ...(r.catalog?.parts ?? []).flatMap((p) =>
      p.sources.map((s) => s.revisionId),
    ),
  ],
});

/**
 * Everything the history of the `fresh` documents names, for one read of what this server has:
 * `{people, documents, publications, revisions, proposals, folders, images}`, each distinct.
 */
export function namedByHistory(history, fresh) {
  const out = {
    people: new Set(),
    documents: new Set(),
    publications: new Set(),
    revisions: new Set(),
    proposals: new Set(),
    folders: new Set(),
    images: new Map(),
  };
  const add = (kind, ...values) => {
    for (const v of values) if (v !== null && v !== undefined) out[kind].add(v);
  };
  const version = (id) => {
    if (id === null || out.revisions.has(id)) return;
    out.revisions.add(id);
    const r = history.revisions.get(id);
    if (!r) return;
    const named = namedByRevision(r);
    add("people", ...named.people);
    add("documents", r.documentId, ...named.documents);
    add("publications", ...named.publications);
    add("revisions", ...named.revisions);
    for (const i of r.images) out.images.set(i.assetId, i);
  };
  for (const [id, d] of fresh) {
    add("documents", d.publishedAs, d.memberOfPackage?.packageDocumentId);
    add("publications", d.copiedFrom?.publicationId, d.basePublicationId);
    for (const m of d.packageDraftMembers)
      add("documents", m.documentId, m.draftDocumentId);
    for (const p of history.ofDocument.publications.get(id) ?? []) {
      add("people", p.authorId, p.approverId);
      add("publications", p.publicationId);
      version(p.revisionId);
      for (const v of [
        p.storyTemplate,
        p.theme,
        p.documentDesign,
        p.designPackage,
        ...p.packageMembers,
      ])
        if (v) {
          add("documents", v.documentId);
          add("publications", v.publicationId);
        }
    }
    for (const p of history.ofDocument.proposals.get(id) ?? []) {
      add("proposals", p.proposalId);
      add("people", p.authorId, p.decision?.actorId);
      add(
        "documents",
        p.targetDocumentId,
        p.submittedDocumentId,
        p.createdDocumentId,
      );
      add(
        "publications",
        p.expectedPublicationId,
        p.submittedCopyOf?.publicationId,
      );
      add("folders", p.targetFolderId);
      // The draft may have to come back with it, with all its versions.
      if (!fresh.has(p.submittedDocumentId))
        for (const r of history.ofDocument.revisions.get(
          p.submittedDocumentId,
        ) ?? [])
          version(r.revisionId);
      for (const r of [
        p.submittedRevisionId,
        p.resealedRevisionId,
        p.approvedRevisionId,
        p.createdRevisionId,
      ])
        version(r);
      for (const m of p.packageMembers) {
        add("documents", m.documentId, m.submittedDocumentId);
        add("publications", m.expectedPublicationId);
        version(m.submittedRevisionId);
      }
    }
    for (const r of history.ofDocument.revisions.get(id) ?? [])
      version(r.revisionId);
  }
  return out;
}

/** Why a record is left out, as the report says it. */
export const HISTORY_REASONS = Object.freeze({
  person: "names-a-person-this-server-does-not-know",
  missing: "needs-content-that-is-not-here",
  picture: "needs-a-picture-that-cannot-be-stored",
  incomplete: "record-is-incomplete",
  folder: "its-folder-is-not-here",
  author: "its-first-version-is-not-the-authors",
  order: "its-record-contradicts-itself",
  trash: "needs-content-that-is-in-the-trash",
});
/** The same for a document that does not come back as the one its history is about. */
export const HISTORY_OF_ANOTHER = "the-document-does-not-come-back-as-it-was";

/**
 * Which of the backup's history can stand on this server, and in which order it is written.
 * Pure. `fresh` is every document the restore creates under its own id, by id:
 * `{visibility, authorId, atOriginalFolder, headRevisionId, contentHash, copiedFrom, publishedAs,
 * basePublicationId, memberOfPackage, packageDraftMembers}`. `here` is what the server holds: `{people, documents,
 * trashed, folders}` sets (a document in the Trash is in both), `publications`, `revisions` and `proposals` maps, and `pictures(assetId)`,
 * whether a picture can be linked or stored.
 *
 * Returns `{steps, standIns, edges, documents, wanted}`: the writes in order; the drafts an
 * approval needs and the backup has only as a text (they come back live, private, beside the
 * document their release is of); for each fresh document the fresh documents
 * that must be there with or before it; and what each document gets:
 * `{revisionIds, origin, head, publishedAs, publicationId, publications, proposals,
 * openProposals, threadProposals, leftOut}`, where `threadProposals` are the ids of its
 * proposals that are there afterwards, written now or here for it already (C3c: the comment
 * threads made while reviewing them come back), `head` is what its newest version is reviewed
 * against, and `head.kept` says that the version it showed is itself in this history: it stays the newest,
 * with its author and date, and no version is added for the restore. `wanted` is the documents
 * whose own history something left out needs: with them in the same restore it may come back.
 */
export function planRestoreHistory({ history, fresh, here }) {
  const nodes = new Map(),
    blocked = new Map(),
    standIns = new Map(),
    wanted = new Set();
  const node = (key, at, needs, after = []) =>
    nodes.set(key, { at: Date.parse(at), needs, after });
  const block = (key, reason) => {
    if (!blocked.has(key)) blocked.set(key, reason);
  };
  const historyOf = (kind, id) => history.ofDocument[kind].get(id) ?? [];
  const when = (...conditions) => conditions.filter(Boolean);

  // An approved copy that does not come back by itself (left out of this restore, or refused, as
  // when its author has no Personal area here) is still named by its approval. The backup has the
  // text that was approved, so the copy comes back live and private to its author, beside the
  // document its release is of. Never in the Trash: migration 005 refuses to trash a copy whose
  // text a release holds, so it was not in the Trash where the backup was made either (DG-572).
  for (const id of fresh.keys())
    for (const p of historyOf("proposals", id)) {
      const draft = p.submittedDocumentId;
      if (
        p.status !== "approved" ||
        fresh.has(draft) ||
        here.documents.has(draft) ||
        standIns.has(draft) ||
        !history.revisions.has(p.submittedRevisionId)
      )
        continue;
      standIns.set(draft, {
        documentId: draft,
        ofDocumentId: id,
        authorId: p.authorId,
        title: p.title,
        kind: p.kind,
        visibility: "private",
        copiedFrom: p.submittedCopyOf,
        publishedAs: null,
        basePublicationId: null,
        memberOfPackage: null,
        packageDraftMembers: [],
        atOriginalFolder: true,
      });
    }
  const made = (id) => fresh.get(id) ?? standIns.get(id) ?? null;
  const ids = [...fresh.keys(), ...standIns.keys()];

  // What a key that is no write of this restore stands for: here already, or why it is not.
  const given = (key) => {
    const [kind, id] = key.split(" ");
    if (kind === "person") return here.people.has(id) ? null : "person";
    if (kind === "document")
      return made(id) || here.documents.has(id) ? null : "missing";
    // Nothing is published from a document in the Trash; the restore takes none out of it.
    if (kind === "live-document")
      return !made(id) && here.trashed.has(id) ? "trash" : null;
    if (kind === "publication")
      return here.publications.has(id) ? null : "missing";
    if (kind === "version" || kind === "text")
      return here.revisions.has(id) ? null : "missing";
    if (kind === "picture") return here.pictures(id) ? null : "picture";
    return "missing";
  };

  /** The document whose own record would have brought what `key` stands for. */
  const holderOf = (key) => {
    const [kind, id] = key.split(" ");
    return kind === "document"
      ? id
      : kind === "publication"
        ? (history.publications.get(id)?.documentId ?? null)
        : (history.revisions.get(id)?.documentId ?? null);
  };

  for (const id of ids) {
    const d = made(id);
    if (d.copiedFrom)
      node(`origin ${id}`, 0, [`publication ${d.copiedFrom.publicationId}`]);
    for (const r of historyOf("revisions", id)) {
      if (here.revisions.has(r.revisionId)) continue;
      const named = namedByRevision(r),
        is = (kind, values) =>
          values.filter((v) => v !== null).map((v) => `${kind} ${v}`);
      node(
        `version ${r.revisionId}`,
        r.createdAt,
        [
          `person ${r.actorId}`,
          `document ${r.reviewTargetId}`,
          ...is("publication", [r.reviewBasePublicationId]),
          // Read only for what must be there, not for the order.
          { key: `text ${r.revisionId}` },
        ],
        d.copiedFrom ? [`origin ${id}`] : [],
      );
      node(`text ${r.revisionId}`, r.createdAt, [
        `version ${r.revisionId}`,
        ...is("document", named.documents),
        ...is("version", named.revisions),
        ...is(
          "publication",
          named.publications.filter((v) => v !== r.reviewBasePublicationId),
        ),
        ...r.images.map((i) => `picture ${i.assetId}`),
      ]);
      if (!history.hasRegistration(r))
        block(`text ${r.revisionId}`, "incomplete");
    }
  }
  for (const id of fresh.keys()) {
    const d = fresh.get(id);
    for (const p of historyOf("proposals", id)) {
      // A live document's record stays as it is; a proposal here already stays too.
      if (here.proposals.has(p.proposalId)) continue;
      const key = `proposal ${p.proposalId}`,
        decided = `decision ${p.proposalId}`,
        text = (v) => (v === null ? null : `text ${v}`);
      node(key, p.createdAt, [
        `person ${p.authorId}`,
        `document ${p.submittedDocumentId}`,
        text(p.submittedRevisionId),
        ...when(
          p.targetDocumentId && `document ${p.targetDocumentId}`,
          text(p.resealedRevisionId),
          p.expectedPublicationId && `publication ${p.expectedPublicationId}`,
          // A copy is proposed against its source; a draft for a folder against nothing.
          p.submittedCopyOf &&
            p.targetDocumentId &&
            made(p.submittedDocumentId) &&
            `origin ${p.submittedDocumentId}`,
        ),
        ...p.packageMembers.flatMap((m) =>
          when(
            `document ${m.documentId}`,
            text(m.submittedRevisionId),
            m.expectedPublicationId && `publication ${m.expectedPublicationId}`,
          ),
        ),
      ]);
      if (p.displayStatus !== "recorded" || p.title === null || p.kind === null)
        block(key, "incomplete");
      if (p.status !== "approved") {
        if (p.targetDocumentId !== null && !d.atOriginalFolder)
          block(key, "folder");
        if (
          p.status === "submitted" &&
          p.targetFolderId !== null &&
          !here.folders.has(p.targetFolderId)
        )
          block(key, "folder");
      }
      if (p.status === "submitted") continue;
      node(decided, p.decision?.decidedAt ?? p.createdAt, [
        key,
        ...when(
          p.decision && `person ${p.decision.actorId}`,
          text(p.approvedRevisionId),
          p.createdDocumentId && `document ${p.createdDocumentId}`,
          text(p.createdRevisionId),
        ),
      ]);
      if (!p.decision) block(decided, "incomplete");
    }
    const releases = [...historyOf("publications", id)].sort(
      (a, b) => a.number - b.number,
    );
    releases.forEach((p, position) => {
      if (here.publications.has(p.publicationId)) return;
      const key = `publication ${p.publicationId}`,
        next = releases[position + 1];
      node(key, p.createdAt, [
        `decision ${p.proposalId}`,
        `person ${p.authorId}`,
        `person ${p.approverId}`,
        `document ${p.revisionDocumentId}`,
        `live-document ${p.revisionDocumentId}`,
        `text ${p.revisionId}`,
        ...when(
          position > 0 && `publication ${releases[position - 1].publicationId}`,
        ),
        // Every version of a document, or none.
        ...when(next && { key: `publication ${next.publicationId}` }),
        ...[
          p.storyTemplate,
          p.theme,
          p.documentDesign,
          p.designPackage,
          ...p.packageMembers,
        ]
          .filter(Boolean)
          .map((v) => `publication ${v.publicationId}`),
      ]);
      // An approval and the version it made stand or fall together.
      nodes
        .get(`decision ${p.proposalId}`)
        ?.needs.push({ key: `publication ${p.publicationId}` });
      if (
        p.displayStatus !== "recorded" ||
        p.sourceReviewedProposalId !== p.proposalId ||
        p.number !== position + 1
      )
        block(key, "incomplete");
    });
  }
  for (const [id, d] of fresh) {
    const latest = newest(historyOf("publications", id));
    if (d.publishedAs) {
      const released = newest(historyOf("publications", d.publishedAs));
      node(`published-as ${id}`, 0, [
        `document ${d.publishedAs}`,
        ...when(
          d.basePublicationId && `publication ${d.basePublicationId}`,
          fresh.has(d.publishedAs) &&
            released &&
            `publication ${released.publicationId}`,
        ),
      ]);
    }
    if (d.memberOfPackage)
      node(`membership ${id}`, 0, [
        `document ${d.memberOfPackage.packageDocumentId}`,
        ...when(latest && `publication ${latest.publicationId}`),
      ]);
    for (const m of d.packageDraftMembers)
      node(`draft-member ${id} ${m.documentId}`, 0, [
        `document ${m.documentId}`,
        `document ${m.draftDocumentId}`,
      ]);
  }
  // A decision that cannot stand leaves its proposal out: it is not open again.
  for (const key of nodes.keys())
    if (key.startsWith("decision "))
      nodes.get(key.replace("decision", "proposal")).needs.push({ key });

  const keyOf = (need) => (typeof need === "string" ? need : need.key);
  /** Leaves out whatever needs something left out or absent, until nothing changes. */
  const settle = () => {
    const dependents = new Map();
    for (const [key, n] of nodes)
      for (const need of n.needs) {
        const needed = keyOf(need);
        if (nodes.has(needed)) {
          if (dependents.has(needed)) dependents.get(needed).push(key);
          else dependents.set(needed, [key]);
        } else {
          const reason = given(needed);
          if (reason) block(key, reason);
          if (reason === "missing") {
            const holder = holderOf(needed);
            if (holder && !made(holder) && !here.documents.has(holder))
              wanted.add(holder);
          }
        }
      }
    const queue = [...blocked.keys()];
    while (queue.length) {
      const key = queue.pop();
      for (const dependent of dependents.get(key) ?? [])
        if (!blocked.has(dependent)) {
          blocked.set(dependent, blocked.get(key));
          queue.push(dependent);
        }
    }
  };
  const versionsOf = (id) =>
    historyOf("revisions", id)
      .filter((r) => {
        const key = `version ${r.revisionId}`;
        return nodes.has(key) && !blocked.has(key);
      })
      .sort(
        (a, b) =>
          Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
          (a.reviewBasePublicationId === null ? 0 : 1) -
            (b.reviewBasePublicationId === null ? 0 : 1) ||
          (a.revisionId < b.revisionId ? -1 : 1),
      );
  /** The writes in order, or null when some had to be left out to find one. */
  const ordered = () => {
    const before = new Map();
    for (const id of ids) {
      const versions = versionsOf(id);
      versions.forEach((r, i) => {
        if (i)
          before.set(`version ${r.revisionId}`, [
            `version ${versions[i - 1].revisionId}`,
          ]);
      });
    }
    const done = new Set(),
      steps = [];
    let left = [...nodes]
      .filter(([key]) => !blocked.has(key))
      .sort(([a, x], [b, y]) => x.at - y.at || (a < b ? -1 : 1));
    const ready = ([key, n]) =>
      [
        ...n.needs.filter((need) => typeof need === "string"),
        ...n.after,
        ...(before.get(key) ?? []),
      ].every(
        (need) => !nodes.has(need) || blocked.has(need) || done.has(need),
      );
    while (left.length) {
      const waiting = [];
      for (const entry of left)
        if (ready(entry)) {
          done.add(entry[0]);
          steps.push(entry[0]);
        } else waiting.push(entry);
      if (waiting.length === left.length) {
        for (const [key] of waiting) block(key, "order");
        return null;
      }
      left = waiting;
    }
    return steps;
  };

  let steps = null;
  while (steps === null) {
    settle();
    // The first version says whose private draft this is, so it decides who reads it.
    const foreign = ids.filter((id) => {
      const d = made(id);
      const first = versionsOf(id)[0];
      return (
        d.visibility === "private" && first && first.actorId !== d.authorId
      );
    });
    for (const id of foreign)
      for (const r of historyOf("revisions", id))
        if (nodes.has(`version ${r.revisionId}`))
          block(`version ${r.revisionId}`, "author");
    if (foreign.length) continue;
    steps = ordered();
  }

  // A draft that only its approval would bring back, and that nobody needs any more, stays out.
  const needed = new Set(
    steps
      .filter((s) => s.startsWith("proposal "))
      .map((s) => history.proposals.get(s.split(" ")[1]).submittedDocumentId),
  );
  for (const id of [...standIns.keys()])
    if (!needed.has(id)) standIns.delete(id);
  const written = new Set(steps);
  // Which document a write belongs to; a draft its approval brings back goes with the one it became.
  const ownerOf = (key) => {
    const [kind, id] = key.split(" ");
    const documentId =
      kind === "version" || kind === "text"
        ? history.revisions.get(id)?.documentId
        : kind === "publication"
          ? history.publications.get(id)?.documentId
          : kind === "proposal" || kind === "decision"
            ? (history.proposals.get(id).documentId ??
              history.proposals.get(id).submittedDocumentId)
            : kind === "person" || kind === "picture"
              ? null
              : id;
    return standIns.get(documentId)?.ofDocumentId ?? documentId;
  };
  const edges = new Map([...fresh.keys()].map((id) => [id, new Set()]));
  for (const key of written) {
    const owner = ownerOf(key);
    for (const need of nodes.get(key).needs) {
      const needed = keyOf(need);
      if (!written.has(needed) && !needed.startsWith("document ")) continue;
      const other = ownerOf(needed);
      if (other !== owner && edges.has(other)) edges.get(owner)?.add(other);
    }
  }
  steps = steps
    .map((key) => {
      const [kind, id, memberId] = key.split(" ");
      return memberId ? { kind, id, memberId } : { kind, id };
    })
    .filter(({ kind, id }) => {
      // What a document's newest version needs is written after it, with the pointers.
      if (kind === "published-as") return false;
      const documentId =
        kind === "version" || kind === "text"
          ? history.revisions.get(id).documentId
          : kind === "origin"
            ? id
            : null;
      return documentId === null || made(documentId) !== null;
    });
  /** The document a publication that is here or comes back belongs to, or null. */
  const publishedOf = (id) =>
    here.publications.get(id)?.documentId ??
    (written.has(`publication ${id}`)
      ? history.publications.get(id).documentId
      : null);
  // A package's designs join it once they and it are there.
  const joins = (s) => s.kind === "membership" || s.kind === "draft-member";
  steps = [...steps.filter((s) => !joins(s)), ...steps.filter(joins)];
  const tally = (records, keyFor) => {
    const out = { written: 0, leftOut: new Map() };
    for (const r of records) {
      const key = keyFor(r);
      if (!nodes.has(key)) continue;
      if (written.has(key)) out.written++;
      else {
        const reason = HISTORY_REASONS[blocked.get(key)];
        out.leftOut.set(reason, (out.leftOut.get(reason) ?? 0) + 1);
      }
    }
    return out;
  };
  const documents = new Map();
  for (const id of [...fresh.keys(), ...standIns.keys()]) {
    const publications = historyOf("publications", id),
      proposals = historyOf("proposals", id),
      published = tally(publications, (p) => `publication ${p.publicationId}`),
      proposed = tally(proposals, (p) => `proposal ${p.proposalId}`),
      open = tally(
        proposals.filter((p) => p.status === "submitted"),
        (p) => `proposal ${p.proposalId}`,
      );
    const latest = newest(publications),
      d = made(id),
      origin = written.has(`origin ${id}`),
      publishedAs = written.has(`published-as ${id}`) ? d.publishedAs : null,
      targetId = origin ? d.copiedFrom.documentId : (publishedAs ?? id),
      base = d.basePublicationId,
      basePublicationId =
        base !== null && publishedOf(base) === targetId ? base : null,
      versions = versionsOf(id),
      last = versions.at(-1) ?? null;
    const reasons = (map) =>
      Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
    documents.set(id, {
      revisionIds: versions.map((r) => r.revisionId),
      origin,
      head: {
        targetId,
        basePublicationId,
        // A draft its approval brings back has no text but that of its record.
        kept:
          last !== null &&
          (standIns.has(id) ||
            (last.revisionId === d.headRevisionId &&
              last.contentHash === d.contentHash &&
              last.valid &&
              last.reviewTargetId === targetId &&
              last.reviewBasePublicationId === basePublicationId)),
      },
      publishedAs,
      inPackage: written.has(`membership ${id}`),
      draftMembers: d.packageDraftMembers.filter((m) =>
        written.has(`draft-member ${id} ${m.documentId}`),
      ).length,
      publicationId:
        latest !== null && written.has(`publication ${latest.publicationId}`)
          ? latest.publicationId
          : null,
      publications: published.written,
      proposals: proposed.written,
      openProposals: open.written,
      threadProposals: proposals
        .filter(
          (p) =>
            p.targetDocumentId === id &&
            (written.has(`proposal ${p.proposalId}`) ||
              here.proposals.get(p.proposalId)?.targetDocumentId === id),
        )
        .map((p) => p.proposalId),
      leftOut: {
        publications: reasons(published.leftOut),
        proposals: reasons(proposed.leftOut),
      },
    });
  }
  return {
    steps,
    standIns: [...standIns.values()],
    edges,
    documents,
    wanted: [...wanted].sort(),
  };
}

/** What `planRestoreHistory` takes as one fresh document: a backup item with its parts. */
/**
 * DG-572: marks the runs whose report takes back something their history was planned with, and
 * says whether it marked any. A run whose document does not come back as the one its history is
 * about (not created, or with another audience) is `another` and gets no history of its own; one
 * that leaves its original folder loses what belongs to that folder (`atOriginalFolder`). Each
 * mark only ever changes once, so a run already marked is no change: a document left out of the
 * restore can still return, by its history, as a draft beside the document its release is of.
 */
export function correctHistory(runs) {
  let changed = false;
  for (const run of runs) {
    if (!run.history) continue;
    const { local: l, report } = run;
    if (
      report.action !== "create" ||
      report.visibility !== l.originalVisibility ||
      (report.visibility === "private" && report.authorId !== l.authorId)
    ) {
      if (!run.another) run.another = changed = true;
    } else if (run.atOriginalFolder && report.folderId !== l.originalFolderId)
      changed = !(run.atOriginalFolder = false);
  }
  return changed;
}

/**
 * How many rounds of deciding a restore of `runs` may take: each round that does not settle
 * changes one of each run's two marks for good (`correctHistory`), and the last one settles.
 */
export const historyRounds = (runs) => runs.length * 2 + 2;

/**
 * Runs `round` until it returns a result. More than `limit` rounds is a fault of this server,
 * never of the backup: the restore fails with `restore-history-unsettled`, a code and no data,
 * instead of deciding for ever.
 */
export async function untilHistorySettles(round, limit) {
  for (let i = 0; i < limit; i++) {
    const result = await round();
    if (result !== undefined) return result;
  }
  throw new StoreError("restore-history-unsettled");
}

export const freshDocument = (local, details, atOriginalFolder) => ({
  visibility: local.originalVisibility,
  authorId: local.authorId,
  atOriginalFolder,
  headRevisionId: local.sourceRevisionId,
  contentHash: local.contentHash,
  copiedFrom: details.copiedFrom,
  publishedAs: details.publishedAs,
  basePublicationId: local.basePublicationId,
  memberOfPackage: details.memberOfPackage,
  packageDraftMembers: details.packageDraftMembers,
});

/** An object of the entries that say something, or undefined when none does. */
const filled = (entries) => {
  const out = Object.entries(entries).filter(
    ([, v]) => v !== undefined && v !== false && v !== 0,
  );
  return out.length ? Object.fromEntries(out) : undefined;
};

/**
 * What the report says of one document's history: what comes back, and what does not and why.
 * Undefined when there is none. `history` is the planner's entry of document `id`, `details` the
 * parts it came from; `standIns` the drafts its approvals bring back beside it.
 */
export function reportHistory({ id, history, details, standIns }) {
  const nonEmpty = (o) => (Object.keys(o).length ? o : undefined);
  const missed = [
    details.copiedFrom && !history.origin && "copied-from",
    details.publishedAs && !history.publishedAs && "published-as",
    details.memberOfPackage && !history.inPackage && "theme-package",
    details.packageDraftMembers.length > history.draftMembers &&
      "theme-package-members",
  ].filter(Boolean);
  return filled({
    versions: history.revisionIds.length,
    keepsNewestVersion: history.head.kept,
    publications: history.publications,
    proposals: history.proposals,
    openProposals: history.openProposals,
    draftsBeside: standIns.filter((d) => d.ofDocumentId === id).length,
    publicationsLeftOut: nonEmpty(history.leftOut.publications),
    proposalsLeftOut: nonEmpty(history.leftOut.proposals),
    linksLeftOut: missed.length ? missed : undefined,
  });
}

/** The same for a document that comes back as another one than its history is about. */
export function reportHistoryOfAnother(history, id) {
  const count = (kind) => {
    const n = (history.ofDocument[kind].get(id) ?? []).length;
    return n ? { [HISTORY_OF_ANOTHER]: n } : undefined;
  };
  return filled({
    publicationsLeftOut: count("publications"),
    proposalsLeftOut: count("proposals"),
  });
}

/** Whether two reports bring the same history back; why the rest does not may differ. */
export const sameHistory = (a, b) => {
  const written = (h) =>
    JSON.stringify(
      [
        "versions",
        "keepsNewestVersion",
        "publications",
        "proposals",
        "openProposals",
        "draftsBeside",
        "linksLeftOut",
      ].map((k) => h?.[k] ?? null),
    );
  return written(a) === written(b);
};

/**
 * DG-572 part C6b: which records of the conversion of older charts (DG-557) come back with the
 * versions a restore unit wrote, and how many are left out. Without them the converted versions
 * would read as a person's edits, and a chart would no longer find the place it was written.
 *
 * A record comes back only on a document the restore creates under its own id: a live
 * document keeps its own records, and one that comes back under a new id starts without any.
 * A version counts as written by the conversion only when the version a person saved it was
 * made from came back with it (or it is a chart's first version, made from none). The current
 * version a restore adds on top stands for the backed one: it carries the same text. A chart
 * keeps its record only when its first version is that record's own conversion and the version
 * it was written in is on this server.
 *
 * `documents` lists, for each document the unit wrote, `{documentId, kind, create, keepsId,
 * backedHeadRevisionId, writtenHeadRevisionId, keptHead, versions, headConversion,
 * convertedFrom}`: `versions` the earlier versions written, `[{revisionId, converted}]`, in
 * order (with the current one last when `keptHead`), and the last two as the backup's details
 * hold them. `sourceHere(documentId, revisionId)` says whether that version is on this server
 * once the unit is written. Returns `{revisions, charts, leftOut}`, `leftOut` a Map from a
 * document's id to the number of its records left out.
 */
export function planConversions({ documents, sourceHere }) {
  const revisions = [],
    charts = [],
    leftOut = new Map();
  const leave = (id, n = 1) => leftOut.set(id, (leftOut.get(id) ?? 0) + n);
  for (const d of documents) {
    const backed = new Map();
    for (const v of d.versions)
      if (v.converted) backed.set(v.revisionId, v.converted.authoredRevisionId);
    const headId = d.keptHead
      ? d.backedHeadRevisionId
      : d.writtenHeadRevisionId;
    if (d.headConversion && !backed.has(headId))
      backed.set(headId, d.headConversion.authoredRevisionId);
    const records = backed.size + (d.convertedFrom ? 1 : 0);
    // A live document keeps its own records.
    if (!records || !d.create) continue;
    if (!d.keepsId) {
      leave(d.documentId, records);
      continue;
    }
    const written = new Set(d.versions.map((v) => v.revisionId));
    written.add(d.writtenHeadRevisionId);
    const accepted = new Set();
    for (const [revisionId, authored] of backed) {
      if (
        written.has(revisionId) &&
        (authored === null || (written.has(authored) && !backed.has(authored)))
      ) {
        revisions.push({
          revisionId,
          documentId: d.documentId,
          authoredRevisionId: authored,
        });
        accepted.add(revisionId);
      } else leave(d.documentId);
    }
    const c = d.convertedFrom;
    if (!c) continue;
    const chartRevisionId = d.versions.some(
      (v) => v.revisionId === c.chartRevisionId,
    )
      ? c.chartRevisionId
      : c.chartRevisionId === d.backedHeadRevisionId
        ? d.writtenHeadRevisionId
        : null;
    if (
      d.kind === "chart" &&
      c.documentId !== d.documentId &&
      accepted.has(chartRevisionId) &&
      sourceHere(c.documentId, c.sourceRevisionId)
    )
      charts.push({ ...c, chartId: d.documentId, chartRevisionId });
    else leave(d.documentId);
  }
  return { revisions, charts, leftOut };
}

/** Why a folder request is left out, as the report says it (DG-572 C3c). */
export const FOLDER_REQUEST_REASONS = Object.freeze([
  "readers-not-in-backup",
  "publishing-in-progress",
  "folders-missing",
  "person-missing",
  "item-source-missing",
  "open-request-exists",
]);

/**
 * DG-572 C3c: which of a backup's folder requests come back, oldest first. `here` is what the
 * server holds: `requests` (ids), `folders` (live folder ids), `open` (source folders with a
 * submitted or publishing request), `revisions` (id to `{documentId}`) and `people` (ids or a
 * map keyed by id). `written` maps each version this restore writes to its document.
 *
 * A request already on the server is left alone. One comes back only when it was open to
 * everyone (a backup never holds a reader list, so it never widens who reads), was not half
 * published, still has a folder to belong to (its source or its Public copy; an open request
 * its source and destination, to be approved into), names only people of this server, and every
 * version it snapshot is here or comes back under its own id. An open request comes back open,
 * unless its source folder already has one.
 */
export function planFolderRequests({ requests, here, written = new Map() }) {
  const restore = [],
    leftOut = new Map();
  let alreadyHere = 0;
  const claimed = new Set(here.open);
  const ordered = [...requests.values()].sort((a, b) =>
    a.createdAt === b.createdAt
      ? a.folderPublicationId < b.folderPublicationId
        ? -1
        : 1
      : Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  const reasonOf = (r) => {
    if (r.namedAudience !== false) return "readers-not-in-backup";
    if (r.status === "publishing") return "publishing-in-progress";
    const live = (id) => here.folders.has(id);
    if (
      r.status === "submitted"
        ? !live(r.sourceFolderId) || !live(r.destinationFolderId)
        : !live(r.sourceFolderId) && !live(r.publicFolderId)
    )
      return "folders-missing";
    const people = [r.requesterId, r.decision?.actorId, r.stopped?.actorId];
    if (people.some((id) => id && !here.people.has(id)))
      return "person-missing";
    for (const i of r.items) {
      const documentId =
        here.revisions.get(i.sourceRevisionId)?.documentId ??
        written.get(i.sourceRevisionId);
      if (documentId !== i.sourceDocumentId) return "item-source-missing";
    }
    if (r.status === "submitted" && claimed.has(r.sourceFolderId))
      return "open-request-exists";
    return null;
  };
  for (const r of ordered) {
    if (here.requests.has(r.folderPublicationId)) {
      alreadyHere++;
      continue;
    }
    const reason = reasonOf(r);
    if (reason !== null) {
      leftOut.set(reason, (leftOut.get(reason) ?? 0) + 1);
      continue;
    }
    if (r.status === "submitted") claimed.add(r.sourceFolderId);
    restore.push(r);
  }
  return {
    restore,
    alreadyHere,
    leftOut: Object.fromEntries(
      FOLDER_REQUEST_REASONS.filter((k) => leftOut.has(k)).map((k) => [
        k,
        leftOut.get(k),
      ]),
    ),
  };
}
