import { hashMetadata } from "../../server/managed/content-compatibility.mjs";
export const NOW = 100000;
export const HASH = `sha256:${"1".repeat(64)}`;
export function fixture() {
  const subject = (id, groupIds = []) => ({
    id,
    objectId: `entra-${id}`,
    tenantId: "T",
    groupIds,
    eligible: true,
    complete: true,
    sessionVersion: "1",
    identityVersion: "1",
    verifiedAt: NOW - 10,
    expiresAt: NOW + 1000,
    writableUntil: NOW + 1000,
  });
  const subjects = Object.fromEntries(
    ["alice", "bob", "carol", "dana", "erin", "restricted-owner"].map((id) => [
      id,
      subject(id),
    ]),
  );
  subjects.erin.deploymentRole = "platform-administrator";
  const grant = (id, role) => ({
    principal: { tenantId: "T", type: "user", objectId: subjects[id].objectId },
    role,
  });
  const folder = (
    id,
    parentId = null,
    accessMode = "inherited",
    ownerIds = ["dana"],
  ) => ({
    id,
    tenantId: "T",
    parentId,
    accessMode,
    ownerIds,
    slot: null,
    version: "1",
  });
  const folders = {
    root: folder("root"),
    team: folder("team", "root"),
    sibling: folder("sibling", "root"),
    restricted: folder("restricted", "team", "restricted", [
      "restricted-owner",
    ]),
    grandchild: folder("grandchild", "restricted", "inherited", [
      "restricted-owner",
    ]),
    broadened: folder("broadened", "team"),
    // Alice's Personal area: a restricted root she alone owns, one subfolder.
    "alice-personal": {
      ...folder("alice-personal", null, "restricted", ["alice"]),
      personalOwnerId: "alice",
    },
    "alice-projects": folder("alice-projects", "alice-personal", "inherited", [
      "alice",
    ]),
    // The Public area (DG-126): a restricted root dana bootstrapped, which
    // everyone signed in reads; a fixed child (DG-298: Assets, kept under the
    // id public-diagrams); a team folder below.
    public: {
      ...folder("public", null, "restricted", ["dana"]),
      slot: "public-root",
    },
    "public-diagrams": {
      ...folder("public-diagrams", "public", "inherited", ["dana"]),
      slot: "public-assets",
    },
    "public-team": folder("public-team", "public-diagrams", "inherited", [
      "dana",
    ]),
  };
  const teamGrants = [
    grant("alice", "reader"),
    grant("bob", "contributor"),
    grant("carol", "reader"),
    grant("dana", "folder-owner"),
  ];
  const grants = {
    root: [grant("dana", "folder-owner")],
    team: teamGrants,
    sibling: teamGrants.map((g) => structuredClone(g)),
    restricted: [grant("restricted-owner", "folder-owner")],
    grandchild: [grant("restricted-owner", "folder-owner")],
    broadened: [grant("dana", "folder-owner"), grant("erin", "reader")],
    "alice-personal": [grant("alice", "folder-owner")],
    "alice-projects": [grant("alice", "folder-owner")],
    public: [
      grant("dana", "folder-owner"),
      {
        principal: { tenantId: "T", type: "everyone-signed-in", objectId: "T" },
        role: "reader",
      },
    ],
    "public-diagrams": [grant("dana", "folder-owner")],
    "public-team": [grant("dana", "folder-owner"), grant("bob", "contributor")],
  };
  const doc = (id, headRevisionId, options = {}) => ({
    id,
    tenantId: "T",
    folderId: "team",
    ownerId: "carol",
    authorId: "carol",
    headRevisionId,
    publicationId: null,
    lineage: null,
    visibility: "shared",
    deletedAt: null,
    kind: "diagram",
    version: "1",
    ...options,
  });
  const rev = (id, documentId, options = {}) => ({
    id,
    tenantId: "T",
    documentId,
    actorId: "carol",
    contentHash: HASH,
    byteLength: 10,
    valid: true,
    closureComplete: true,
    dependencies: [],
    assetIds: [],
    manifestVersion: 2,
    catalogSnapshots: [],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "fixture",
      slots: [],
    },
    lineage: null,
    reviewBasePublicationId: null,
    ...options,
  });
  const pin = (documentId, revisionId, reference = documentId) => ({
    documentId,
    revisionId,
    reference,
    kind: "diagram",
    hashMeaning: "yaml-bytes",
    contentHash: HASH,
  });
  const lineage = {
    sourceDocumentId: "shared",
    sourcePublicationId: "p7",
    sourceRevisionId: "r7",
  };
  const documents = {
    shared: doc("shared", "draft", { publicationId: "p8" }),
    copy: doc("copy", "r4", {
      authorId: "alice",
      ownerId: "dana",
      visibility: "private",
      lineage,
    }),
    component: doc("component", "c1", {
      kind: "component",
      publicationId: "cp",
    }),
    catalog: doc("catalog", "k1", {
      kind: "catalog-entry",
      publicationId: "kp",
      catalogSource: {
        format: "atlas-catalog-v1",
        role: "vendor",
        vendor: "aws",
      },
    }),
  };
  const revisions = {
    r7: rev("r7", "shared", {
      dependencies: [pin("component", "c1")],
      assetIds: ["asset"],
    }),
    r8: rev("r8", "shared", {
      dependencies: [pin("component", "c1")],
      reviewBasePublicationId: "p7",
    }),
    draft: rev("draft", "shared", { reviewBasePublicationId: "p8" }),
    r2: rev("r2", "copy", {
      lineage,
      actorId: "alice",
      reviewBasePublicationId: "p7",
    }),
    r3: rev("r3", "copy", {
      lineage,
      actorId: "alice",
      reviewBasePublicationId: "p8",
      assetIds: ["private-asset"],
    }),
    r4: rev("r4", "copy", {
      lineage,
      actorId: "alice",
      reviewBasePublicationId: "p8",
    }),
    c1: rev("c1", "component", {
      catalogSnapshots: [
        {
          reference: "catalog/aws/example",
          requestedReferences: ["catalog/aws/example"],
          catalogEntry: { name: "aws/example", kind: "service" },
          metadataHash: `sha256:${hashMetadata({ name: "aws/example", kind: "service" })}`,
          adapterVersion: "atlas-catalog-v1",
          iconIndexHash: HASH,
          provenance: "managed-catalog",
          sources: [
            {
              role: "vendor",
              vendor: "aws",
              documentId: "catalog",
              revisionId: "k1",
              contentHash: HASH,
              authority: { type: "direct" },
            },
          ],
        },
      ],
      registrationSnapshot: {
        version: 1,
        complete: true,
        generation: "fixture",
        slots: [
          {
            descriptor: {
              format: "atlas-catalog-v1",
              role: "hierarchy",
              vendor: null,
            },
            documentId: null,
          },
          {
            descriptor: {
              format: "atlas-catalog-v1",
              role: "vendor",
              vendor: "aws",
            },
            documentId: "catalog",
          },
        ],
      },
    }),
    k1: rev("k1", "catalog"),
  };
  const proposal = (
    id,
    targetDocumentId,
    submittedDocumentId,
    submittedRevisionId,
    authorId = "carol",
    status = "approved",
    expectedPublicationId = null,
  ) => ({
    id,
    tenantId: "T",
    targetDocumentId,
    submittedDocumentId,
    submittedRevisionId,
    authorId,
    status,
    expectedPublicationId,
  });
  const proposals = {
    q7: proposal("q7", "shared", "shared", "r7"),
    q8: proposal("q8", "shared", "shared", "r8", "carol", "approved", "p7"),
    cq: proposal("cq", "component", "component", "c1"),
    kq: proposal("kq", "catalog", "catalog", "k1"),
    q: proposal("q", "shared", "copy", "r3", "alice", "submitted", "p8"),
    self: proposal(
      "self",
      "shared",
      "shared",
      "draft",
      "carol",
      "submitted",
      "p8",
    ),
  };
  const pub = (id, documentId, revisionId, proposalId, options = {}) => ({
    id,
    tenantId: "T",
    documentId,
    revisionDocumentId: documentId,
    revisionId,
    proposalId,
    authorId: "carol",
    ...options,
  });
  const publications = {
    p7: pub("p7", "shared", "r7", "q7"),
    p8: pub("p8", "shared", "r8", "q8"),
    cp: pub("cp", "component", "c1", "cq"),
    kp: pub("kp", "catalog", "k1", "kq"),
  };
  const asset = (id, documentId, revisionId) => ({
    id,
    tenantId: "T",
    status: "validated",
    byteLength: 10,
    contentHash: HASH,
    owners: [{ documentId, revisionId }],
  });
  const assets = {
    asset: asset("asset", "shared", "r7"),
    "private-asset": asset("private-asset", "copy", "r3"),
  };
  const exports = {
    download: {
      id: "download",
      tenantId: "T",
      documentId: "shared",
      revisionId: "r7",
      subjectId: "alice",
      status: "ready",
      expiresAt: NOW + 100,
      view: "direct",
    },
  };
  const facts = {
    tenantId: "T",
    policyVersion: "9",
    limits: {
      maxFolderDepth: 20,
      maxClosureDepth: 20,
      maxClosureNodes: 100,
      maxClosureBytes: 10000,
    },
    complete: Object.fromEntries(
      [
        "subjects",
        "folders",
        "grants",
        "documents",
        "revisions",
        "publications",
        "proposals",
        "assets",
        "exports",
        "history",
        "publicationHistory",
        "personalAreas",
        "publicAreas",
        "assetGrants",
      ].map((name) => [name, true]),
    ),
    subjects,
    folders,
    grants,
    documents,
    revisions,
    publications,
    proposals,
    assets,
    exports,
    publicationHistory: { shared: ["p7", "p8"] },
    history: { shared: ["r7", "r8", "draft"] },
    // Personal owner of each folder's tree (service-loaded in production).
    personalAreas: Object.fromEntries(
      Object.keys(folders).map((id) => [
        id,
        id.startsWith("alice-") ? "alice" : null,
      ]),
    ),
    // Whether each restricted non-root boundary lies in the Public area
    // (service-loaded in production; roots answer from their own slot).
    publicAreas: { restricted: false },
    // The grants on each document itself (service-loaded in production, an
    // empty list where there are none).
    assetGrants: Object.fromEntries(
      Object.keys(documents).map((id) => [id, []]),
    ),
  };
  return { facts, actors: subjects, grant, pin };
}
export const documentResource = (id = "shared", revisionId = "r7") => ({
  kind: "document",
  id,
  revisionId,
});
export function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
