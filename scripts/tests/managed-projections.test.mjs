import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parse } from "yaml";
import * as p from "../../server/managed/projections.mjs";
import { validCatalogSnapshotEntry } from "../../server/managed/catalog-snapshot.mjs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  styleProfiles,
  themeSchemes,
} from "../../server/managed/organization.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

// The active pack's stored scheme names (light, dark) and its spelling of the visual profile, with
// that profile's file: the pack's own (`dialect.profiles.marketecture`) or the base one.
const [LIGHT_THEME, DARK_THEME] = themeSchemes;
const VISUAL_PROFILE = styleProfiles[1];
const activePack = loadOrganizationPack({ log: null });
const packVisualFile = activePack.manifest.dialect?.profiles?.marketecture;
const VISUAL_PROFILE_URL = packVisualFile
  ? pathToFileURL(join(activePack.directory, packVisualFile))
  : new URL("../../src/style/profiles/marketecture.yaml", import.meta.url);
const contract = JSON.parse(
  await readFile(
    new URL("../../schema/managed-api.v1.json", import.meta.url),
    "utf8",
  ),
);
const schemas = contract.components.schemas;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const date = "2026-10-03T10:00:00Z";
const hash = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
const digest = hash("manifest");
const subject = { id: id(1), displayName: "Author" };
const frozen = {
  status: "recorded",
  title: "Reviewed private title",
  kind: "diagram",
  summary: "Submitted summary",
};
const unavailable = {
  status: "unavailable",
  title: null,
  kind: "diagram",
  summary: null,
};
const access = {
  role: "reader",
  capabilities: { "publication.read": { allowed: true, reason: "allowed" } },
  boundaryId: id(3),
};
const catalogEntry = {
  name: "quark/parts/gateway",
  legacyName: "quark/gateway",
  folder: "quark/parts",
  vendor: "quark",
  slug: "gateway",
  label: "Gateway",
  tags: ["data"],
  aliases: ["search term"],
  icon: "quark/gateway",
  curated: true,
  usableIn: ["architecture", "sequence"],
};

test("catalog kind compatibility survives safe projection and rejects invalid snapshot metadata", () => {
  assert.equal(validCatalogSnapshotEntry(catalogEntry), true);
  const snapshot = render();
  assert.deepEqual(
    p.projectRenderSnapshot(snapshot).catalog[0].catalogEntry.usableIn,
    ["architecture", "sequence"],
  );
  for (const usableIn of [
    [],
    ["wrong-kind"],
    ["sequence", "sequence"],
    "sequence",
  ]) {
    assert.equal(
      validCatalogSnapshotEntry({ ...catalogEntry, usableIn }),
      false,
    );
    assert.throws(() =>
      p.validateManagedModel("SafeCatalogEntry", { ...catalogEntry, usableIn }),
    );
  }
});
test("a catalog snapshot keeps a marketecture tile's copy and rejects any other tile shape", () => {
  // The connectivity and capabilities parts carry `tile`; without it in the snapshot
  // vocabulary, a diagram that referenced one of their entries could not be saved.
  for (const tile of [{ short: "RDBMS" }, { short: "RDBMS", caption: "Rows" }])
    assert.equal(validCatalogSnapshotEntry({ ...catalogEntry, tile }), true);
  for (const tile of [
    {},
    { caption: "Rows" },
    { short: 1 },
    { short: "RDBMS", caption: 2 },
    { short: "RDBMS", extra: "x" },
    "RDBMS",
    ["RDBMS"],
    null,
  ])
    assert.equal(
      validCatalogSnapshotEntry({ ...catalogEntry, tile }),
      false,
      JSON.stringify(tile),
    );
});
const catalog = {
  reference: "catalog/quark/parts/gateway",
  requestedReferences: ["catalog/quark/parts/gateway", "catalog/quark/gateway"],
  catalogEntry,
  metadataHash: hash("metadata"),
  adapterVersion: "atlas-catalog-v1",
  iconIndexHash: hash("index"),
};
const yaml = "\uFEFFdiagram: 1\r\ntitle: reviewed  \r\n# exact bytes\r\n";
const root = {
  snapshotId: "snapshot:submitted",
  revisionId: id(4),
  yaml,
  schemaVersion: "1",
  contentHash: hash(yaml),
  valid: true,
  diagnostics: [],
};
function render(scope = { type: "publication", publicationId: id(5) }) {
  return structuredClone({
    root,
    scope,
    components: [
      {
        reference: "ws/components/Component-one",
        snapshotId: "snapshot:component-one",
        yaml: "diagram: 1\n",
        schemaVersion: "1",
        contentHash: hash("diagram: 1\n"),
      },
    ],
    catalog: [catalog],
    assets: [],
    rendererVersion: "release-1",
    manifestVersion: 2,
    manifestHash: digest,
    closure: {
      complete: true,
      snapshotIds: [root.snapshotId, "snapshot:component-one"],
      componentReferences: ["ws/components/Component-one"],
      catalogReferences: [catalog.reference],
      assetIds: [],
    },
  });
}
function item(metadata = frozen) {
  return structuredClone({
    target: { id: id(2), folderId: id(3), kind: "diagram" },
    owner: subject,
    publication: { id: id(5), number: 1, createdAt: date },
    displayMetadata: metadata,
  });
}
function publication(metadata = frozen) {
  return structuredClone({
    id: id(5),
    documentId: id(2),
    number: 1,
    revisionId: id(4),
    author: subject,
    approver: { id: id(8), displayName: "Approver" },
    createdAt: date,
    rendererVersion: "release-1",
    displayMetadata: metadata,
  });
}
function proposal(metadata = frozen) {
  return structuredClone({
    id: id(6),
    targetDocumentId: id(2),
    targetFolderId: null,
    targetFolderPath: null,
    createdDocumentId: null,
    author: subject,
    submittedRevisionId: id(4),
    expectedPublicationId: null,
    status: "submitted",
    baseStatus: "current",
    createdAt: date,
    decisionActor: null,
    decisionAt: null,
    decisionComment: null,
    displayMetadata: metadata,
  });
}
function review(metadata = frozen) {
  return {
    proposal: proposal(metadata),
    submitted: render({ type: "proposal", proposalId: id(6) }),
    base: null,
    basePublicationId: null,
    comparison: {
      baseSnapshotId: null,
      targetSnapshotId: root.snapshotId,
      exactYamlDiff: "+reviewed",
      semanticStatus: "available",
      changes: [{ kind: "metadata", path: "$.title", change: "added" }],
    },
    access: structuredClone(access),
  };
}
const technical = parse(
  await readFile(
    new URL("../../src/style/profiles/atlas-clean.yaml", import.meta.url),
    "utf8",
  ),
);
const visual = parse(await readFile(VISUAL_PROFILE_URL, "utf8"));
const provenance = (profile) => ({
  level: "theme",
  profile,
  theme: LIGHT_THEME,
  inherited: [],
});
const viewer = {
  version: 1,
  root: "published.yaml",
  theme: LIGHT_THEME,
  style: {
    workspace: {},
    resolved: {
      technical,
      visual,
      hero: "quark",
      provenance: {
        technical: provenance("atlas-clean"),
        visual: provenance(VISUAL_PROFILE),
      },
      issues: [],
    },
  },
  documents: { "published.yaml": "diagram: 1\ntitle: Reviewed\n" },
  catalog: [catalogEntry],
  icons: {
    "quark/gateway": {
      label: "Gateway",
      src: "data:image/png;base64,YQ==",
      dark: "keep",
    },
  },
};
const options = {
  yaml: {},
  svg: { lens: "technical", theme: LIGHT_THEME, transparent: false },
  png: { lens: "visual", theme: LIGHT_THEME, transparent: true, scale: 3 },
  html: { theme: LIGHT_THEME },
};
function job(format) {
  return structuredClone({
    id: id(9),
    scope: { type: "publication", publicationId: id(5) },
    documentId: id(2),
    revisionId: id(4),
    format,
    options: options[format],
    optionsHash: p.exportOptionsHash(options[format]),
    delivery: "browser",
    status: "prepared",
    governance: "ungoverned-after-download",
    manifestVersion: 2,
    manifestHash: digest,
    rendererVersion: "release-1",
    createdAt: date,
    expiresAt: "2026-10-03T10:05:00Z",
    acknowledgedAt: date,
    fileName: `published.${format}`,
  });
}
function materialization(format) {
  const exportJob = job(format);
  return {
    version: 1,
    export: exportJob,
    provenance: {
      exportId: exportJob.id,
      createdAt: date,
      scope: structuredClone(exportJob.scope),
      documentId: id(2),
      revisionId: id(4),
      rendererVersion: "release-1",
      manifestVersion: 2,
      manifestHash: digest,
      contentHash: hash(yaml),
    },
    templateVersion: "release-1",
    limits: {
      documentCount: 100,
      packageBytes: 12000000,
      pixelArea: 16777216,
      encodedOutputBytes: 16777216,
      settleDeadlineMs: 10000,
      preparationDeadlineMs: 30000,
    },
    ...(format === "yaml"
      ? { sourceBytesBase64: Buffer.from(yaml).toString("base64") }
      : { snapshot: structuredClone(viewer) }),
  };
}
const noLeak = (value) => {
  assert.doesNotMatch(
    JSON.stringify(value),
    /mutable-draft|private-secret|objectKey|submittedDocumentId|revisionDocumentId|headRevisionId|sourcePublicationId|sessionId|identityVersion/,
  );
};
const throws = (callback) =>
  assert.throws(callback, p.ProjectionValidationError);
function poison(model, path, value = "private-secret") {
  const out = structuredClone(model);
  const parent = path.slice(0, -1).reduce((v, k) => v[k], out);
  parent[path.at(-1)] = value;
  return out;
}

test("strict Ajv compiles every normative DTO, request, page and model without coercion", () => {
  for (const name of Object.keys(schemas))
    throws(() => p.validateManagedModel(name, undefined));
  assert.equal(contract.openapi, "3.1.0");
});
test("frozen public metadata uses selected reviewed title and never mutable draft joins", () => {
  const raw = {
    ...item(),
    currentTitle: "mutable-draft",
    privateOrigin: "private-secret",
    headRevisionId: id(100),
  };
  const adapted = {
    target: {
      id: raw.target.id,
      folderId: raw.target.folderId,
      kind: raw.target.kind,
    },
    owner: raw.owner,
    publication: raw.publication,
    displayMetadata: raw.displayMetadata,
  };
  const card = p.projectPublishedDocumentItem(adapted),
    pub = p.projectPublicPublication(publication());
  assert.deepEqual(
    Object.keys(card).sort(),
    [
      "id",
      "folderId",
      "title",
      "kind",
      "owner",
      "publicationId",
      "publicationNumber",
      "publishedAt",
      "displayMetadataStatus",
    ].sort(),
  );
  assert.equal(card.title, "Reviewed private title");
  assert.equal(pub.title, card.title);
  noLeak(card);
  noLeak(pub);
  throws(() => p.projectPublishedDocumentItem(raw));
  raw.currentTitle = "another mutable-draft";
  assert.deepEqual(p.projectPublishedDocumentItem(adapted), card);
  throws(() =>
    p.projectPublishedDocumentItem(poison(item(), ["target", "currentTitle"])),
  );
  throws(() =>
    p.projectPublicPublication(poison(publication(), ["revisionDocumentId"])),
  );
  const legacy = p.projectPublishedDocumentItem(item(unavailable));
  assert.equal(legacy.title, "Published document");
  assert.equal(legacy.displayMetadataStatus, "unavailable");
  assert.equal(
    p.projectPublicPublication(publication(unavailable)).title,
    "Published document",
  );
});
test("review summary, decision comment and immutable author have independent semantics", () => {
  const input = proposal();
  input.status = "changes-requested";
  input.decisionActor = { id: id(8), displayName: "Reviewer" };
  input.decisionAt = date;
  input.decisionComment = "Decision comment";
  const out = p.projectReviewProposal(input);
  assert.equal(out.summary, "Submitted summary");
  assert.equal(out.decisionComment, "Decision comment");
  assert.equal(out.submittedTitle, "Reviewed private title");
  assert.equal(
    p.projectReviewProposal(proposal(unavailable)).submittedTitle,
    "Review submission",
  );
  const aggregate = review(unavailable);
  aggregate.access.capabilities["publication.approve"] = {
    allowed: true,
    reason: "allowed",
  };
  assert.deepEqual(
    p.projectReview(aggregate).access.capabilities["publication.approve"],
    { allowed: false, reason: "review-metadata-unavailable" },
  );
  // N8: a story's unfinished stops pass through; none, and the field is absent.
  assert.equal("unfinished" in p.projectReview(review()), false);
  assert.equal(
    "unfinished" in p.projectReview({ ...review(), unfinished: [] }),
    false,
  );
  assert.deepEqual(
    p.projectReview({
      ...review(),
      unfinished: ["Stop 2, “New”: the content area is empty."],
    }).unfinished,
    ["Stop 2, “New”: the content area is empty."],
  );
  const transferred = item();
  transferred.owner = { id: id(11), displayName: "New owner" };
  assert.notEqual(
    p.projectPublishedDocumentItem(transferred).owner.id,
    p.projectPublicPublication(publication()).author.id,
  );
  throws(() =>
    p.projectReviewProposal(poison(proposal(), ["submittedDocumentId"])),
  );
});
test("DG-145: a review proposal names the submitted kind from its frozen metadata, also with no target document", () => {
  assert.equal(p.projectReviewProposal(proposal()).kind, "diagram");
  // DG-610: the design an approval redraws the Public copy with, only when one is stored.
  for (const row of [proposal(), proposal(unavailable)]) {
    const model = (redrawDesign) =>
      p.reviewProposalModel(
        { ...row, redrawDesign },
        {
          documents: {
            [row.targetDocumentId]: {
              publicationId: row.expectedPublicationId,
            },
          },
        },
        true,
      );
    assert.equal(
      p.projectReviewProposal(model("corporate")).redrawDesign,
      "corporate",
    );
    assert.ok(
      !Object.hasOwn(p.projectReviewProposal(model(null)), "redrawDesign"),
    );
  }
  // A proposal into a Public folder has no target document to ask; its kind is the frozen one.
  const folderProposal = proposal({ ...frozen, kind: "image" });
  folderProposal.targetDocumentId = null;
  folderProposal.targetFolderId = id(3);
  const out = p.projectReviewProposal(folderProposal);
  assert.equal(out.targetDocumentId, null);
  assert.equal(out.kind, "image");
  // Unavailable (legacy) metadata still names its provable kind.
  assert.equal(
    p.projectReviewProposal(proposal({ ...unavailable, kind: "doc" })).kind,
    "doc",
  );
  throws(() =>
    p.projectReviewProposal(proposal({ ...frozen, kind: "picture" })),
  );
  throws(() =>
    p.projectReviewProposal(poison(proposal(), ["displayMetadata", "unknown"])),
  );
});
test("exact scoped closure preserves raw bytes, canonical/legacy identity and fresh nested output", () => {
  const model = render(),
    out = p.projectRenderSnapshot(model);
  assert.equal(out.root.yaml, yaml);
  assert.equal(out.root.contentHash, hash(Buffer.from(yaml)));
  assert.deepEqual(
    out.catalog[0].requestedReferences,
    catalog.requestedReferences,
  );
  assert.equal(out.catalog[0].catalogEntry.legacyName, "quark/gateway");
  assert.equal(Object.hasOwn(out, "scope"), false);
  assert.equal(Object.hasOwn(out, "closure"), false);
  out.catalog[0].catalogEntry.tags.push("mutation");
  assert.deepEqual(model.catalog[0].catalogEntry.tags, ["data"]);
  for (const [path, value] of [
    [["closure", "complete"], false],
    [["root", "revisionId"], "not-a-uuid"],
    [["root", "contentHash"], hash("wrong")],
    [["root", "contentHash"], "sha256:sha256:" + "a".repeat(64)],
    [["components", 0, "documentId"], id(100)],
    [["catalog", 0, "sources"], []],
    [["catalog", 0, "catalogEntry", "iconPath"], "/private/path"],
    [["catalog", 0, "requestedReferences"], ["catalog/search term"]],
  ])
    throws(() => p.projectRenderSnapshot(poison(model, path, value)));
  const missing = render();
  missing.components = [];
  throws(() => p.projectRenderSnapshot(missing));
  for (const name of [
    "root",
    "components",
    "catalog",
    "assets",
    "rendererVersion",
    "manifestHash",
    "closure",
  ]) {
    const partial = render();
    delete partial[name];
    throws(() => p.projectRenderSnapshot(partial));
  }
  noLeak(p.projectRenderSnapshot(render()));
});

test("DG-110 optional component source is exact, copied and internally bound", () => {
  const withSource = (source) => {
    const model = render();
    model.components[0].source = source;
    return model;
  };
  const source = {
    documentId: id(60),
    revisionId: id(61),
    publicationId: null,
  };
  assert.equal(
    Object.hasOwn(p.projectRenderSnapshot(render()).components[0], "source"),
    false,
  );
  const model = withSource(source),
    out = p.projectRenderSnapshot(model);
  assert.deepEqual(out.components[0].source, source);
  out.components[0].source.documentId = id(99);
  assert.equal(model.components[0].source.documentId, id(60));
  assert.deepEqual(
    p.projectRenderSnapshot(withSource({ ...source, publicationId: id(62) }))
      .components[0].source.publicationId,
    id(62),
  );
  for (const bad of [
    { ...source, extra: "private-secret" },
    { documentId: id(60), revisionId: id(61) },
    { ...source, documentId: "not-a-uuid" },
    { ...source, publicationId: "" },
    // The selected root is never its own component.
    { ...source, revisionId: root.revisionId },
    null,
  ])
    throws(() => p.projectRenderSnapshot(withSource(bad)));
  // One revision cannot be bound to two documents or two texts.
  const twice = withSource(source);
  twice.components.push({
    ...twice.components[0],
    reference: "ws/components/Component-two",
    snapshotId: "snapshot:component-two",
    source: { ...source, documentId: id(63) },
  });
  twice.closure.snapshotIds.push("snapshot:component-two");
  twice.closure.componentReferences.push("ws/components/Component-two");
  throws(() => p.projectRenderSnapshot(twice));
  twice.components[1].source.documentId = id(60);
  assert.doesNotThrow(() => p.projectRenderSnapshot(twice));
});
test("snapshot closure accepts catalog path aliases and rejects unrelated references", () => {
  const model = render();
  model.catalog[0].catalogEntry.aliases.push("quark/old-gateway");
  model.catalog[0].requestedReferences.push("catalog/quark/old-gateway");
  assert.doesNotThrow(() => p.projectRenderSnapshot(model));

  model.catalog[0].requestedReferences.push("catalog/quark/not-this-entry");
  throws(() => p.projectRenderSnapshot(model));
});
test("review binds only exact submitted and pinned base snapshots", () => {
  const model = review();
  assert.equal(p.projectReview(model).submitted.root.revisionId, id(4));
  throws(() =>
    p.projectReview(
      poison(model, ["comparison", "targetSnapshotId"], "snapshot:other"),
    ),
  );
  throws(() =>
    p.projectReview(
      poison(model, ["proposal", "submittedRevisionId"], id(100)),
    ),
  );
  const based = review();
  based.proposal.expectedPublicationId = id(12);
  based.basePublicationId = id(12);
  based.base = render({ type: "publication", publicationId: id(12) });
  based.base.root.snapshotId = "snapshot:base";
  based.base.root.revisionId = id(13);
  based.base.closure.snapshotIds[0] = "snapshot:base";
  based.comparison.baseSnapshotId = "snapshot:base";
  assert.equal(p.projectReview(based).base.root.revisionId, id(13));
  throws(() => p.projectReview(poison(based, ["basePublicationId"], id(100))));
  const aggregate = {
    document: item(),
    publication: publication(),
    snapshot: render(),
    access,
  };
  assert.equal(
    p.projectPublishedDocument(aggregate).document.publicationId,
    id(5),
  );
  throws(() =>
    p.projectPublishedDocument(
      poison(aggregate, ["publication", "id"], id(100)),
    ),
  );
  throws(() =>
    p.projectPublicationSnapshot({
      publication: publication(),
      snapshot: poison(render(), ["root", "revisionId"], id(100)),
      access,
    }),
  );
});
test("session projection is a safe v2 envelope without actor or session evidence", () => {
  const model = {
    subject: { ...subject, tenantId: id(20) },
    deploymentRole: "platform-administrator",
    capabilities: access.capabilities,
  };
  const out = p.projectManagedSession(model);
  assert.equal(out.version, 2);
  assert.equal(out.userAuthorizationEnforced, true);
  assert.deepEqual(out.subject, model.subject);
  noLeak(out);
  for (const field of [
    "objectId",
    "groups",
    "sessionId",
    "identityVersion",
    "sessionVersion",
    "csrfToken",
  ])
    throws(() => p.projectManagedSession(poison(model, ["subject", field])));
  throws(() =>
    p.projectManagedSession(
      poison(model, ["capabilities", "invented.action"], {
        allowed: true,
        reason: "allowed",
      }),
    ),
  );
  throws(() =>
    p.projectResourceAccess(
      poison(access, ["capabilities", "publication.read", "evidence"], {}),
    ),
  );
});
test("never-signed-in named owners use a single tenant/object selection", () => {
  const principal = {
    type: "user",
    tenantId: id(20),
    objectId: id(21),
    displayName: "Never signed in",
    subjectId: null,
  };
  assert.deepEqual(p.projectPrincipalDisplay(principal), principal);
  const selected = {
    type: principal.type,
    tenantId: principal.tenantId,
    objectId: principal.objectId,
  };
  assert.deepEqual(p.projectOwnerSelection(selected), selected);
  for (const value of [
    { ...selected, type: "group" },
    { ...selected, subjectId: id(1) },
    { ownerId: id(1) },
    { ...selected, directoryEvidence: { complete: true } },
  ])
    throws(() => p.projectOwnerSelection(value));
  throws(() =>
    p.projectPrincipalDisplay({
      ...principal,
      type: "group",
      subjectId: id(1),
    }),
  );
  // Fixed tenant/eligibility/upsert are B2 service prerequisites, not pure grants.
});
test("tombstones require current-restorer-approved inputs and never expose content", () => {
  const tomb = {
    id: id(2),
    folderId: id(3),
    title: "Deleted",
    kind: "diagram",
    visibility: "private",
    owner: subject,
    deletedAt: date,
    restore: { allowed: true, reason: "allowed" },
  };
  assert.deepEqual(p.projectDeletedDocumentItem(tomb), tomb);
  for (const field of [
    "yaml",
    "headRevisionId",
    "publicationId",
    "lineage",
    "blockers",
    "deletedBy",
    "revisionCount",
  ])
    throws(() =>
      p.projectDeletedDocumentItem({ ...tomb, [field]: "private-secret" }),
    );
  throws(() => p.projectDeletedDocumentItem({ ...tomb, deletedAt: null }));
  throws(() =>
    p.projectDeletedDocumentItem({
      ...tomb,
      restore: { allowed: false, reason: "forbidden" },
    }),
  );
  assert.deepEqual(p.validateManagedModel("RestoreDeletedRequest", {}), {});
  throws(() =>
    p.validateManagedModel("RestoreDeletedRequest", { folderId: id(3) }),
  );
});
test("diagnostic mapping omits private paths, snippets and unsafe messages", () => {
  const raw = {
    severity: "error",
    message: "/private-secret.yaml source " + id(100),
    path: "/private-secret",
    snippet: "secret",
    stage: "dialect",
    code: "ref-invalid",
    range: [1, 10],
  };
  const mapped = p.mapScopedDiagnostic(raw);
  assert.deepEqual(mapped, {
    severity: "error",
    message: "The selected content failed validation.",
    stage: "dialect",
    code: "ref-invalid",
    range: [1, 10],
  });
  noLeak(mapped);
  throws(() => p.projectDiagnostic(raw));
  throws(() =>
    p.projectDiagnostic({
      severity: "error",
      message: "Failed",
      range: [10, 1],
    }),
  );
});
for (const format of Object.keys(options))
  test(`browser export ${format} is closed and bound to exact job/options/provenance`, () => {
    const model = materialization(format),
      out = p.projectExportMaterialization(model);
    assert.equal(out.export.format, format);
    assert.equal(out.export.delivery, "browser");
    noLeak(out);
    assert.equal(Object.hasOwn(out, "snapshot"), format !== "yaml");
    assert.equal(Object.hasOwn(out, "sourceBytesBase64"), format === "yaml");
    const request = {
      scope: job(format).scope,
      format,
      options: options[format],
      acknowledgeUngoverned: true,
    };
    p.validateManagedModel("ExportRequest", request);
    for (const value of [
      { ...request, format: "pdf" },
      { ...request, options: { ...request.options, unsupported: true } },
      { ...request, closureComplete: true },
    ])
      throws(() => p.validateManagedModel("ExportRequest", value));
    for (const [path, value] of [
      [["export", "optionsHash"], hash("bad")],
      [["provenance", "manifestHash"], hash("bad")],
      [["provenance", "revisionId"], id(100)],
      [["provenance", "manifestVersion"], 1],
      [
        ["provenance", "scope"],
        { type: "publication", publicationId: id(100) },
      ],
      [["export", "subjectId"], id(100)],
      [["limits", "pixelArea"], 0],
    ])
      throws(() => p.projectExportMaterialization(poison(model, path, value)));
    if (format === "yaml") {
      assert.deepEqual(
        Buffer.from(out.sourceBytesBase64, "base64"),
        Buffer.from(yaml),
      );
      throws(() =>
        p.projectExportMaterialization({
          ...model,
          sourceBytesBase64: Buffer.from(
            yaml.replaceAll("\r\n", "\n"),
          ).toString("base64"),
        }),
      );
      throws(() =>
        p.projectExportMaterialization({ ...model, snapshot: viewer }),
      );
    } else {
      throws(() =>
        p.projectExportMaterialization(
          poison(model, ["snapshot", "theme"], DARK_THEME),
        ),
      );
      throws(() =>
        p.projectExportMaterialization({ ...model, sourceBytesBase64: "" }),
      );
      throws(() =>
        p.projectExportMaterialization(
          poison(model, ["snapshot", "documents", "../private.yaml"], "secret"),
        ),
      );
      throws(() =>
        p.projectExportMaterialization(
          poison(
            model,
            ["snapshot", "icons", "quark/gateway", "src"],
            "https://private/blob",
          ),
        ),
      );
      throws(() =>
        p.projectExportMaterialization(
          poison(
            model,
            ["snapshot", "style", "resolved", "visual", "ground", "fill"],
            "url(https://private)",
          ),
        ),
      );
    }
  });
test("strict selections, request-only trusted fields and incompatible format options reject", () => {
  p.validateManagedModel("ContentScope", {
    type: "revision",
    documentId: id(2),
    revisionId: id(4),
  });
  for (const value of [
    { type: "publication", publicationId: id(5), revisionId: id(4) },
    { type: "proposal", proposalId: id(6), documentId: id(2) },
  ])
    throws(() => p.validateManagedModel("ContentScope", value));
  const create = {
    folderId: id(3),
    title: "Catalog",
    kind: "catalog-entry",
    yaml: "catalog: []\n",
    schemaVersion: "1",
    dependencySelections: [],
    catalogSource: {
      format: "atlas-catalog-v1",
      role: "vendor",
      vendor: "quark",
    },
  };
  p.validateManagedModel("CreateDocument", create);
  throws(() =>
    p.validateManagedModel("CreateDocument", { ...create, kind: "diagram" }),
  );
  const missing = { ...create };
  delete missing.catalogSource;
  throws(() => p.validateManagedModel("CreateDocument", missing));
  const save = {
    expectedRevisionId: id(4),
    yaml,
    schemaVersion: "1",
    summary: "Save",
  };
  p.validateManagedModel("SaveRevision", save);
  for (const name of [
    "valid",
    "manifestHash",
    "catalogEntry",
    "closureComplete",
    "provenance",
  ])
    throws(() =>
      p.validateManagedModel("SaveRevision", { ...save, [name]: true }),
    );
  // DG-110: added pins are diagram selections only and exclude the full replacement.
  const added = {
    kind: "diagram",
    reference: "ws/components/new",
    source: { type: "publication", publicationId: id(70) },
  };
  p.validateManagedModel("SaveRevision", {
    ...save,
    addedDependencySelections: [added],
  });
  p.validateManagedModel("SaveRevision", {
    ...save,
    addedDependencySelections: [],
  });
  for (const bad of [
    {
      ...save,
      addedDependencySelections: [added],
      dependencySelections: [],
    },
    {
      ...save,
      addedDependencySelections: [
        { kind: "catalog", reference: "catalog/aws/lambda", sources: [] },
      ],
    },
    { ...save, addedDependencySelections: [{ ...added, extra: true }] },
    {
      ...save,
      addedDependencySelections: Array.from({ length: 100 }, (_, i) => ({
        ...added,
        reference: `ws/components/n${i}`,
      })),
    },
  ])
    throws(() => p.validateManagedModel("SaveRevision", bad));
  for (const [format, badOptions] of [
    ["yaml", { scale: 1 }],
    ["svg", { ...options.svg, scale: 1 }],
    ["png", { ...options.png, scale: 4 }],
    ["html", { ...options.html, transparent: false }],
    ["svg", { ...options.svg, theme: "System" }],
  ])
    throws(() =>
      p.validateManagedModel("ExportRequest", {
        scope: job(format).scope,
        format,
        options: badOptions,
        acknowledgeUngoverned: true,
      }),
    );
});
test("hashes, decimals, safe arithmetic, plain objects and bounded pages fail closed", () => {
  assert.equal(p.canonicalSha256("a".repeat(64)), "sha256:" + "a".repeat(64));
  for (const value of [
    "A".repeat(64),
    "sha256:sha256:" + "a".repeat(64),
    "a".repeat(63),
  ])
    throws(() => p.canonicalSha256(value));
  assert.equal(
    p.publicationNumber("9007199254740991"),
    Number.MAX_SAFE_INTEGER,
  );
  for (const value of ["9007199254740992", 0, 1.5, "01", "1e3"])
    throws(() => p.publicationNumber(value));
  const document = {
    id: id(2),
    folderId: id(3),
    title: "Editable",
    kind: "diagram",
    visibility: "shared",
    ownerId: id(1),
    headRevisionId: id(4),
    publicationId: id(5),
    lineage: null,
    deletedAt: null,
    version: "12",
  };
  p.projectAuthoringDocument(document);
  for (const version of ["01", "-1", 1])
    throws(() => p.projectAuthoringDocument({ ...document, version }));
  throws(() => p.projectAuthoringDocument({ ...document, deletedAt: date }));
  assert.deepEqual(
    p.projectPublishedDocumentPage({ items: [item()], nextCursor: null }).items,
    [p.projectPublishedDocumentItem(item())],
  );
  throws(() =>
    p.projectPublishedDocumentPage({
      items: Array.from({ length: 101 }, () => item()),
      nextCursor: null,
    }),
  );
  throws(() =>
    p.projectPublishedDocumentPage({ items: [], nextCursor: null, total: 99 }),
  );
  const bad = Object.create({});
  Object.assign(bad, subject);
  throws(() => p.projectSubjectDisplay(bad));
  const accessor = { ...subject };
  Object.defineProperty(accessor, "displayName", {
    get() {
      throw new Error("must not run");
    },
    enumerable: true,
  });
  throws(() => p.projectSubjectDisplay(accessor));
  const extra = structuredClone(subject);
  extra[Symbol("private")] = true;
  throws(() => p.projectSubjectDisplay(extra));
});

test("text metadata rejects NUL and malformed Unicode without normalizing raw YAML", () => {
  for (const title of ["bad\0title", "bad\ud800title"]) {
    const model = item();
    model.displayMetadata.title = title;
    throws(() => p.projectPublishedDocumentItem(model));
  }
  const emoji = item();
  emoji.displayMetadata.title = "😀".repeat(512);
  assert.equal(
    p.projectPublishedDocumentItem(emoji).title,
    emoji.displayMetadata.title,
  );
  const model = render();
  model.root.yaml += "\0";
  model.root.valid = false;
  model.root.contentHash = hash(model.root.yaml);
  assert.equal(p.projectRenderSnapshot(model).root.yaml, model.root.yaml);
  const array = render();
  array.components.private = "private-secret";
  throws(() => p.projectRenderSnapshot(array));
  const sparse = render();
  sparse.components.length = 3;
  throws(() => p.projectRenderSnapshot(sparse));
});

test("every added DTO, union and page has a positive closed normative fixture", () => {
  const principal = {
    type: "user",
    tenantId: id(20),
    objectId: id(21),
    displayName: "Eligible",
    subjectId: null,
  };
  const owner = { type: "user", tenantId: id(20), objectId: id(21) };
  const selection = {
    kind: "catalog",
    reference: catalog.reference,
    sources: [
      {
        descriptor: {
          format: "atlas-catalog-v1",
          role: "vendor",
          vendor: "quark",
        },
        source: { type: "publication", publicationId: id(30) },
      },
    ],
  };
  const grant = { id: id(31), principal, role: "folder-owner" };
  const folderAccess = {
    ...access,
    role: "folder-owner",
    owners: [subject],
    effectiveGrants: [grant],
    inheritedFrom: null,
  };
  const deleted = {
    id: id(2),
    folderId: id(3),
    title: "Deleted",
    kind: "diagram",
    visibility: "shared",
    owner: subject,
    deletedAt: date,
    restore: { allowed: true, reason: "allowed" },
  };
  const component = p.projectRenderSnapshot(render()).components[0];
  const tagged = { kind: "catalog", snapshot: catalog };
  const fixtures = {
    SubjectDisplay: subject,
    PrincipalDisplay: principal,
    OwnerSelection: owner,
    Capabilities: access.capabilities,
    PublishedDocumentItem: p.projectPublishedDocumentItem(item()),
    PublicPublication: p.projectPublicPublication(publication()),
    ReviewProposal: p.projectReviewProposal(proposal()),
    SnapshotText: root,
    ScopedComponentSnapshot: component,
    SafeCatalogEntry: catalogEntry,
    ScopedCatalogSnapshot: catalog,
    ScopedAsset: {
      id: id(40),
      contentType: "image/png",
      byteLength: 1,
      contentHash: hash("a"),
      contentUrl: `/api/v1/publications/${id(5)}/assets/${id(40)}/content`,
    },
    RenderSnapshot: p.projectRenderSnapshot(render()),
    SnapshotCompare: review().comparison,
    ResourceAccess: access,
    FolderAccess: folderAccess,
    Review: p.projectReview(review()),
    PublishedDocument: p.projectPublishedDocument({
      document: item(),
      publication: publication(),
      snapshot: render(),
      access,
    }),
    PublicationSnapshot: p.projectPublicationSnapshot({
      publication: publication(),
      snapshot: render(),
      access,
    }),
    ContentScope: job("yaml").scope,
    SourceSelection: selection.sources[0].source,
    CatalogSourceDescriptor: selection.sources[0].descriptor,
    DependencySelection: selection,
    ScopedReference: tagged,
    DependencyManifest: {
      version: 2,
      manifestHash: digest,
      resolved: [tagged],
    },
    CatalogEntryItem: { ...catalog, selectableSources: selection.sources },
    CatalogResolveRequest: {
      scope: job("yaml").scope,
      references: [catalog.reference],
      selections: [selection],
    },
    CatalogResolution: {
      resolved: [tagged],
      diagnostics: [],
      manifestHash: digest,
    },
    DeletedDocumentItem: deleted,
    RestoreDeletedRequest: {},
    CsrfToken: { token: "a".repeat(32) },
    MutationETag: '"aggregate_12"',
    StagedAsset: {
      id: id(40),
      documentId: id(2),
      expectedRevisionId: id(4),
      contentType: "image/png",
      byteLength: 1,
      contentHash: hash("a"),
      createdAt: date,
      expiresAt: "2026-10-03T10:05:00Z",
      status: "validated",
    },
    DownloadAuthorizationRequest: {
      manifestHash: digest,
      format: "yaml",
      optionsHash: job("yaml").optionsHash,
    },
    StyleProfile: technical,
    PublishedStyle: viewer.style,
    ViewerSnapshot: viewer,
    ExportLimits: materialization("yaml").limits,
    ExportProvenance: materialization("yaml").provenance,
    FrozenDisplayMetadata: frozen,
    PublishedItemModel: item(),
    PublicPublicationModel: publication(),
    ReviewProposalModel: proposal(),
    RenderSnapshotModel: render(),
    ReviewModel: review(),
    PublishedDocumentModel: {
      document: item(),
      publication: publication(),
      snapshot: render(),
      access,
    },
    PublicationSnapshotModel: {
      publication: publication(),
      snapshot: render(),
      access,
    },
    ManagedSessionModel: {
      subject: { ...subject, tenantId: id(20) },
      deploymentRole: "employee",
      capabilities: {},
    },
    CatalogReference: catalog.reference,
    DiagramReference: component.reference,
  };
  for (const [page, name] of Object.entries({
    PrincipalPage: "PrincipalDisplay",
    PublishedDocumentPage: "PublishedDocumentItem",
    PublicPublicationPage: "PublicPublication",
    ReviewProposalPage: "ReviewProposal",
    DeletedDocumentPage: "DeletedDocumentItem",
    CatalogEntryPage: "CatalogEntryItem",
  }))
    fixtures[page] = { items: [fixtures[name]], nextCursor: null };
  for (const [name, value] of Object.entries(fixtures)) {
    assert.doesNotThrow(() => p.validateManagedModel(name, value), name);
    if (value && typeof value === "object" && !Array.isArray(value))
      throws(() =>
        p.validateManagedModel(name, {
          ...value,
          privateField: "private-secret",
        }),
      );
  }
  assert.deepEqual(p.projectFolderAccess(folderAccess), folderAccess);
  assert.deepEqual(
    p.projectPrincipalPage({ items: [principal], nextCursor: null }),
    { items: [principal], nextCursor: null },
  );
  assert.equal(
    p.projectPublicPublicationPage({ items: [publication()], nextCursor: null })
      .items.length,
    1,
  );
  assert.equal(
    p.projectReviewProposalPage({ items: [proposal()], nextCursor: null }).items
      .length,
    1,
  );
  assert.equal(
    p.projectDeletedDocumentPage({ items: [deleted], nextCursor: null }).items
      .length,
    1,
  );
  const implicit = render();
  implicit.catalog[0].requestedReferences = [];
  assert.equal(
    p.projectRenderSnapshot(implicit).catalog[0].requestedReferences.length,
    0,
  );
  const asset = render();
  asset.assets = [fixtures.ScopedAsset];
  asset.closure.assetIds = [id(40)];
  assert.equal(p.projectRenderSnapshot(asset).assets.length, 1);
  throws(() =>
    p.projectRenderSnapshot(
      poison(
        asset,
        ["assets", 0, "contentUrl"],
        `/api/v1/publications/${id(100)}/assets/${id(40)}/content`,
      ),
    ),
  );
  throws(() =>
    p.projectExportMaterialization(
      poison(materialization("svg"), ["templateVersion"], "release-2"),
    ),
  );
});

test("nonordinary arrays and custom iterators reject before caller code can run", () => {
  let calls = 0;
  class NonPlainArray extends Array {
    map() {
      calls++;
      return [{ id: "private-secret", objectKey: "private/object" }];
    }
  }
  const folder = (owners) => ({
    ...access,
    role: "folder-owner",
    owners,
    effectiveGrants: [],
    inheritedFrom: null,
  });
  throws(() => p.projectFolderAccess(folder(new NonPlainArray(subject))));
  const customPrototype = [subject];
  Object.setPrototypeOf(customPrototype, {
    *[Symbol.iterator]() {
      calls++;
      yield { id: "private-secret" };
    },
    map() {
      calls++;
      return [{ objectKey: "private/object" }];
    },
  });
  throws(() => p.projectFolderAccess(folder(customPrototype)));
  const customIterator = [subject];
  customIterator[Symbol.iterator] = function* () {
    calls++;
    yield { id: "private-secret" };
  };
  throws(() => p.projectFolderAccess(folder(customIterator)));
  const nullPrototype = [subject];
  Object.setPrototypeOf(nullPrototype, null);
  throws(() => p.projectFolderAccess(folder(nullPrototype)));
  assert.equal(calls, 0);
  const input = folder([subject]);
  const out = p.projectFolderAccess(input);
  assert.deepEqual(out.owners, [subject]);
  assert.notEqual(out.owners, input.owners);
  assert.notEqual(out.owners[0], input.owners[0]);
});

test("explicit source-free builtin catalog selections work through create/save/validation", () => {
  const selection = {
    kind: "catalog",
    reference: "catalog/aws/lambda",
    sources: [],
  };
  p.validateManagedModel("DependencySelection", selection);
  const requests = {
    CreateDocument: {
      folderId: id(3),
      title: "Builtin reference",
      kind: "diagram",
      yaml: "diagram: 1\n",
      schemaVersion: "1",
      dependencySelections: [selection],
    },
    SaveRevision: {
      expectedRevisionId: id(4),
      yaml: "diagram: 1\n",
      schemaVersion: "1",
      summary: "Pinned builtin",
      dependencySelections: [selection],
    },
    ValidationRequest: {
      yaml: "diagram: 1\n",
      schemaVersion: "1",
      dependencySelections: [selection],
    },
  };
  for (const [name, request] of Object.entries(requests)) {
    p.validateManagedModel(name, request);
    for (const field of [
      "provenance",
      "registrationSnapshot",
      "registrationComplete",
      "closureComplete",
      "canPublish",
      "builtin",
      "iconIndexHash",
    ]) {
      throws(() => p.validateManagedModel(name, { ...request, [field]: true }));
      throws(() =>
        p.validateManagedModel(name, {
          ...request,
          dependencySelections: [{ ...selection, [field]: true }],
        }),
      );
    }
  }
  // [] is an explicit selector. Task10b/A2 must still establish trusted current
  // registration absence, builtin artifact identity and policy before resolving.
  assert.equal(
    schemas.DependencySelection.oneOf[1].properties.sources.minItems,
    0,
  );
});

test("actual compiler SourceRange offsets survive while malformed pairs and context stay private", () => {
  const raw = {
    severity: "error",
    stage: "dialect",
    code: "bad-ref",
    message: "private-secret",
    path: "/private-secret.yaml",
    snippet: "private-secret",
    range: {
      start: { line: 1, col: 2 },
      end: { line: 1, col: 4 },
      offset: [1, 3],
    },
  };
  const out = p.mapScopedDiagnostic(raw);
  assert.deepEqual(out.range, [1, 3]);
  assert.notEqual(out.range, raw.range.offset);
  assert.equal(Object.hasOwn(out, "start"), false);
  assert.equal(Object.hasOwn(out, "end"), false);
  noLeak(out);
  for (const offset of [
    null,
    {},
    [],
    [1],
    [1, 2, 3],
    [-1, 2],
    [3, 1],
    [0, 2000001],
    [1.5, 2],
    ["1", 2],
    [0, Infinity],
    [NaN, 2],
  ]) {
    const mapped = p.mapScopedDiagnostic({
      ...raw,
      range: { ...raw.range, offset },
    });
    assert.equal(Object.hasOwn(mapped, "range"), false);
    noLeak(mapped);
  }
  let calls = 0;
  const custom = [1, 3];
  custom[Symbol.iterator] = function* () {
    calls++;
    yield 99;
  };
  const inherited = [1, 3];
  Object.setPrototypeOf(inherited, {
    every() {
      calls++;
      return true;
    },
  });
  const accessor = [1, 3];
  Object.defineProperty(accessor, "0", {
    get() {
      calls++;
      return 99;
    },
    enumerable: true,
  });
  for (const offset of [custom, inherited, accessor])
    assert.equal(
      Object.hasOwn(
        p.mapScopedDiagnostic({ ...raw, range: { offset } }),
        "range",
      ),
      false,
    );
  const range = {};
  Object.defineProperty(range, "offset", {
    get() {
      calls++;
      return [1, 3];
    },
  });
  assert.equal(
    Object.hasOwn(p.mapScopedDiagnostic({ ...raw, range }), "range"),
    false,
  );
  assert.equal(calls, 0);
  assert.deepEqual(
    p.mapScopedDiagnostic({ ...raw, range: { offset: [0, 2000000] } }).range,
    [0, 2000000],
  );
  assert.deepEqual(
    p.mapScopedDiagnostic({ ...raw, range: [1, 3] }).range,
    [1, 3],
  );
});

test("B3 copy title omission and long exact authoring diff remain strict public DTOs", () => {
  p.validateManagedModel("CreateCopy", {
    sourcePublicationId: "10000000-0000-0000-0000-000000000001",
  });
  p.validateManagedModel("Compare", {
    baseRevisionId: "10000000-0000-0000-0000-000000000001",
    targetRevisionId: "10000000-0000-0000-0000-000000000002",
    exactYamlDiff: "x".repeat(5000),
    changes: [],
    semanticStatus: "available",
  });
});

test("DG-301 a partial snapshot marks unreadable parts by reference only, after the readable ones", () => {
  const model = render();
  model.unavailable = [
    { kind: "component", reference: "ws/components/Hidden" },
    { kind: "catalog", reference: "catalog/aws/hidden" },
  ];
  const out = p.projectRenderSnapshot(model);
  // A mark carries its reference and kind, nothing of the part itself.
  const leaky = structuredClone(model);
  Object.assign(leaky.unavailable[0], {
    documentId: id(70),
    revisionId: id(71),
    title: "Secret title",
  });
  throws(() => p.projectRenderSnapshot(leaky));
  assert.equal(out.components.length, 2);
  assert.equal(out.components[0].reference, "ws/components/Component-one");
  assert.deepEqual(out.components[1], {
    reference: "ws/components/Hidden",
    unavailable: true,
  });
  assert.equal(out.catalog.length, 2);
  assert.equal(out.catalog[0].reference, catalog.reference);
  assert.deepEqual(out.catalog[1], {
    reference: "catalog/aws/hidden",
    unavailable: true,
  });
  const text = JSON.stringify(out);
  for (const secret of [id(70), id(71), "Secret title"])
    assert.ok(!text.includes(secret), secret);
  // A reference both readable and marked unreadable is a defect.
  for (const mark of [
    { kind: "component", reference: "ws/components/Component-one" },
    { kind: "catalog", reference: catalog.reference },
  ]) {
    const both = render();
    both.unavailable = [mark];
    throws(() => p.projectRenderSnapshot(both));
  }
  // No marks: the lists are exactly the readable members.
  const whole = p.projectRenderSnapshot(render());
  assert.equal(whole.components.length, 1);
  assert.equal(whole.catalog.length, 1);
});
