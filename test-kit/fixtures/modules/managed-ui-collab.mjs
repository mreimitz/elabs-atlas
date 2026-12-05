/**
 * Response fixtures for the DG-75 / DG-73 / DG-76 managed UI (Personal and Shared areas,
 * folder sharing, moves, proposals, review and publications). Every builder returns a body
 * that `managedValidator(name)` accepts (the contract schema, or the proposed `PersonalArea`
 * from the contract document); the tests assert that before using one. Kit-internal: a check
 * reaches it as `fixtureModule("managed-ui-collab")` (test-kit/fixtures.mjs), the core tests
 * through the re-export left at its former place among the test helpers.
 */
import {
  OTHER,
  SUBJECT,
  TENANT,
  YAML,
  folder,
  uuid,
} from "./managed-ui-base.mjs";

export const HASH = `sha256:${"b".repeat(64)}`;

export function personalArea(
  root = folder({ name: "Personal", ownerIds: [SUBJECT] }),
  children = [],
  nextCursor = null,
) {
  return { root, children: { items: children, nextCursor } };
}

export function grant(overrides = {}, principal = {}) {
  return {
    id: uuid(),
    principal: {
      type: "user",
      tenantId: TENANT,
      objectId: uuid(),
      displayName: "Alice Example",
      subjectId: uuid(),
      ...principal,
    },
    role: "reader",
    ...overrides,
  };
}

export function movePreview(overrides = {}) {
  return {
    id: uuid(),
    sourceId: uuid(),
    destinationFolderId: uuid(),
    sourceEtag: '"src-1"',
    destinationEtag: '"dst-1"',
    expiresAt: "2099-01-01T00:00:00Z",
    broadensAccess: false,
    blockedRestrictedHistory: false,
    locksOutDiagramUsers: false,
    ...overrides,
  };
}

export function reviewProposal(overrides = {}) {
  return {
    id: uuid(),
    targetDocumentId: uuid(),
    targetFolderId: null,
    targetFolderPath: null,
    createdDocumentId: null,
    submittedTitle: "Payments platform",
    kind: "diagram",
    author: { id: SUBJECT, displayName: "Dana Example" },
    submittedRevisionId: uuid(),
    expectedPublicationId: null,
    status: "submitted",
    baseStatus: "current",
    summary: "Added the API gateway",
    createdAt: "2026-10-02T10:00:00Z",
    decisionActor: null,
    decisionAt: null,
    decisionComment: null,
    displayMetadataStatus: "recorded",
    ...overrides,
  };
}

export function proposalBody(overrides = {}) {
  return {
    id: uuid(),
    targetDocumentId: uuid(),
    submittedDocumentId: uuid(),
    authorId: SUBJECT,
    submittedRevisionId: uuid(),
    expectedPublicationId: null,
    status: "submitted",
    createdAt: "2026-10-02T10:00:00Z",
    decisionActorId: null,
    decisionAt: null,
    targetFolderId: null,
    createdDocumentId: null,
    ...overrides,
  };
}

export function publication(overrides = {}) {
  return {
    id: uuid(),
    documentId: uuid(),
    number: 1,
    revisionId: uuid(),
    author: { id: SUBJECT, displayName: "Dana Example" },
    approver: { id: OTHER, displayName: "Olivia Owner" },
    createdAt: "2026-10-02T11:00:00Z",
    rendererVersion: "atlas-1",
    title: "Payments platform",
    kind: "diagram",
    displayMetadataStatus: "recorded",
    ...overrides,
  };
}

export function renderSnapshot(yaml = YAML, overrides = {}) {
  return {
    root: {
      snapshotId: `snapshot:${uuid().replaceAll("-", "")}`,
      revisionId: uuid(),
      yaml,
      schemaVersion: "1",
      contentHash: HASH,
      valid: true,
      diagnostics: [],
    },
    components: [],
    catalog: [],
    assets: [],
    rendererVersion: "atlas-1",
    manifestVersion: 2,
    manifestHash: HASH,
    ...overrides,
  };
}

/** What `GET /documents/{id}/published` answers for Bea's published diagram. */
export function publishedBody({
  id = uuid(),
  kind = "diagram",
  title = "Payments landscape",
  yaml = YAML,
} = {}) {
  const snapshot = renderSnapshot(yaml);
  const bea = { id: uuid(), displayName: "Bea Author" };
  const publicationId = uuid();
  return {
    document: {
      id,
      folderId: uuid(),
      title,
      kind,
      owner: bea,
      publicationId,
      publicationNumber: 3,
      publishedAt: "2026-10-10T10:00:00.000Z",
      displayMetadataStatus: "recorded",
    },
    publication: {
      id: publicationId,
      documentId: id,
      number: 3,
      revisionId: snapshot.root.revisionId,
      author: bea,
      approver: bea,
      createdAt: "2026-10-10T10:00:00.000Z",
      rendererVersion: "atlas-1",
      title,
      kind,
      displayMetadataStatus: "recorded",
    },
    snapshot,
    access: { role: "reader", capabilities: {}, boundaryId: null },
  };
}

export const SUBMITTED_YAML =
  'diagram: "1"\ntitle: "New"\nnodes:\n  - id: api\n    type: service\n';

export function review(overrides = {}) {
  const submitted = renderSnapshot(SUBMITTED_YAML);
  const base = renderSnapshot();
  return {
    proposal: reviewProposal({
      submittedRevisionId: submitted.root.revisionId,
    }),
    submitted,
    base,
    comparison: {
      baseSnapshotId: base.root.snapshotId,
      targetSnapshotId: submitted.root.snapshotId,
      exactYamlDiff:
        '--- base\n+++ target\n@@ -1,2 +1,2 @@\n diagram: "1"\n-title: "Payments"\n+title: "New"\n',
      changes: [{ kind: "metadata", path: "$.title", change: "changed" }],
      semanticStatus: "available",
    },
    access: {
      role: "folder-owner",
      capabilities: {
        "publication.approve": { allowed: true, reason: "allowed" },
        "proposal.decide": { allowed: true, reason: "allowed" },
      },
      boundaryId: null,
    },
    ...overrides,
  };
}
