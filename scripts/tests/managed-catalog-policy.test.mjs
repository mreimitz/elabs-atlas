import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePolicy,
  provePublicationAudience,
} from "../../server/managed/policy.mjs";
import {
  fixture,
  NOW,
  HASH,
  documentResource as d,
} from "./managed-policy-fixtures.mjs";
import { hashMetadata } from "../../server/managed/content-compatibility.mjs";
import { manifestFromCatalogInspection } from "../../server/managed/repositories/catalog.mjs";
function privatePublished(f, targetId, baseId, prefix) {
  const target = f.facts.documents[targetId],
    base = f.facts.publications[baseId];
  const id = `${prefix}-private`,
    revisionId = `${prefix}-submitted`,
    publicationId = `${prefix}-publication`,
    proposalId = `${prefix}-proposal`;
  const lineage = {
    sourceDocumentId: targetId,
    sourcePublicationId: baseId,
    sourceRevisionId: base.revisionId,
  };
  f.facts.documents[id] = {
    ...structuredClone(target),
    id,
    visibility: "private",
    authorId: "alice",
    ownerId: "alice",
    headRevisionId: revisionId,
    publicationId: null,
    lineage,
  };
  f.facts.revisions[revisionId] = {
    ...structuredClone(f.facts.revisions[base.revisionId]),
    id: revisionId,
    documentId: id,
    actorId: "alice",
    lineage,
    reviewBasePublicationId: baseId,
  };
  f.facts.proposals[proposalId] = {
    id: proposalId,
    tenantId: "T",
    targetDocumentId: targetId,
    submittedDocumentId: id,
    submittedRevisionId: revisionId,
    authorId: "alice",
    status: "approved",
    expectedPublicationId: baseId,
  };
  f.facts.publications[publicationId] = {
    id: publicationId,
    tenantId: "T",
    documentId: targetId,
    revisionDocumentId: id,
    revisionId,
    proposalId,
    authorId: "alice",
  };
  return {
    documentId: id,
    revisionId,
    contentHash: HASH,
    authority: {
      type: "publication",
      publicationId,
      targetDocumentId: targetId,
    },
  };
}
const run = (f, resource, operation = {}, actor = "bob") =>
  evaluatePolicy({
    actor: f.actors[actor],
    action: "reference.read",
    resource,
    operation,
    facts: f.facts,
    now: NOW,
  });
test("exact private catalog publication scope permits distinct reader; direct and adjacent history stay denied", () => {
  const f = fixture(),
    pin = privatePublished(f, "catalog", "kp", "catalog");
  f.facts.revisions.c1.catalogSnapshots[0].sources[0] = {
    role: "vendor",
    vendor: "aws",
    ...pin,
  };
  assert.equal(run(f, d()).allowed, true);
  assert.equal(run(f, d(pin.documentId, pin.revisionId)).allowed, false);
  assert.equal(
    run(f, d(pin.documentId, pin.revisionId), {
      view: "publication",
      publicationId: "p7",
    }).allowed,
    true,
  );
  const adjacent = {
    ...structuredClone(f.facts.revisions[pin.revisionId]),
    id: "adjacent",
  };
  f.facts.revisions.adjacent = adjacent;
  assert.equal(
    run(f, d(pin.documentId, "adjacent"), {
      view: "publication",
      publicationId: "p7",
    }).allowed,
    false,
  );
  assert.equal(
    provePublicationAudience({
      targetDocumentId: "shared",
      revisionId: "r3",
      facts: f.facts,
    }).allowed,
    true,
  );
  for (const mutate of [
    (p) => (p.authority.publicationId = "kp"),
    (p) => (p.authority.targetDocumentId = "component"),
    (p) => (p.revisionId = "k1"),
    (p) =>
      (p.authority = {
        type: "direct",
        publicationId: pin.authority.publicationId,
      }),
    (p) => delete p.authority.targetDocumentId,
  ]) {
    const bad = { ...f, facts: structuredClone(f.facts) };
    mutate(bad.facts.revisions.c1.catalogSnapshots[0].sources[0]);
    assert.equal(run(bad, d()).allowed, false);
  }
  const direct = { ...f, facts: structuredClone(f.facts) };
  direct.facts.revisions.c1.catalogSnapshots[0].sources[0].authority = {
    type: "direct",
  };
  assert.equal(
    provePublicationAudience({
      targetDocumentId: "shared",
      revisionId: "r3",
      facts: direct.facts,
    }).allowed,
    false,
  );
});
test("ordinary diagram/component pins use their explicit owning tuple and never substitute another publication", () => {
  const f = fixture(),
    pin = privatePublished(f, "component", "cp", "component");
  f.facts.revisions.r7.dependencies[0] = {
    ...f.pin(pin.documentId, pin.revisionId),
    ...pin,
  };
  assert.equal(run(f, d()).allowed, true);
  assert.equal(
    run(f, d(pin.documentId, pin.revisionId), {
      view: "publication",
      publicationId: "p7",
    }).allowed,
    true,
  );
  assert.equal(run(f, d(pin.documentId, pin.revisionId)).allowed, false);
  for (const mutate of [
    (p) => (p.authority.publicationId = "cp"),
    (p) => (p.authority.targetDocumentId = "catalog"),
    (p) => (p.authority.type = "proposal"),
    (p) => (p.contentHash = `sha256:${"2".repeat(64)}`),
  ]) {
    const bad = { ...f, facts: structuredClone(f.facts) };
    mutate(bad.facts.revisions.r7.dependencies[0]);
    assert.equal(run(bad, d()).allowed, false);
  }
});
test("all governed vendor/parts/hierarchy sources traverse current authority, audience and bounded closure", () => {
  const f = fixture();
  for (const [id, role, vendor] of [
    ["parts", "parts", "aws"],
    ["hierarchy", "hierarchy", null],
  ]) {
    f.facts.documents[id] = {
      ...structuredClone(f.facts.documents.catalog),
      id,
      headRevisionId: `${id}-revision`,
      publicationId: `${id}-publication`,
      catalogSource: { format: "atlas-catalog-v1", role, vendor },
    };
    f.facts.revisions[`${id}-revision`] = {
      ...structuredClone(f.facts.revisions.k1),
      id: `${id}-revision`,
      documentId: id,
    };
    f.facts.proposals[`${id}-proposal`] = {
      ...structuredClone(f.facts.proposals.kq),
      id: `${id}-proposal`,
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: `${id}-revision`,
    };
    f.facts.publications[`${id}-publication`] = {
      ...structuredClone(f.facts.publications.kp),
      id: `${id}-publication`,
      documentId: id,
      revisionDocumentId: id,
      revisionId: `${id}-revision`,
      proposalId: `${id}-proposal`,
    };
    f.facts.revisions.c1.registrationSnapshot.slots =
      f.facts.revisions.c1.registrationSnapshot.slots.filter(
        (slot) =>
          slot.descriptor.role !== role || slot.descriptor.vendor !== vendor,
      );
    f.facts.revisions.c1.registrationSnapshot.slots.push({
      descriptor: { format: "atlas-catalog-v1", role, vendor },
      documentId: id,
    });
    f.facts.revisions.c1.catalogSnapshots[0].sources.push({
      role,
      vendor,
      documentId: id,
      revisionId: `${id}-revision`,
      contentHash: HASH,
      authority: { type: "direct" },
    });
  }
  assert.equal(run(f, d()).allowed, true);
  for (const id of ["catalog", "parts", "hierarchy"]) {
    const bad = { ...f, facts: structuredClone(f.facts) };
    bad.facts.documents[id].folderId = "restricted";
    assert.equal(run(bad, d()).allowed, false);
    assert.equal(
      provePublicationAudience({
        targetDocumentId: "shared",
        revisionId: "r3",
        facts: bad.facts,
      }).allowed,
      false,
    );
  }
  const cycle = { ...f, facts: structuredClone(f.facts) };
  cycle.facts.revisions["hierarchy-revision"].dependencies.push(
    f.pin("component", "c1"),
  );
  assert.equal(run(cycle, d()).allowed, false);
  const bounded = { ...f, facts: structuredClone(f.facts) };
  bounded.facts.limits.maxClosureNodes = 2;
  assert.equal(run(bounded, d()).allowed, false);
});
test("DG-280: entries of one revision keep their own catalog source revision; each is still proved and real disagreement denies", () => {
  const f = fixture();
  // An older revision of the same registered catalog file, kept by an entry saved before an edit.
  f.facts.revisions.k0 = { ...structuredClone(f.facts.revisions.k1), id: "k0" };
  const [first] = f.facts.revisions.c1.catalogSnapshots;
  const entry = (name, icon, revisionId) => {
    const catalogEntry = { name, kind: "service", icon };
    return {
      ...structuredClone(first),
      reference: `catalog/${name}`,
      requestedReferences: [`catalog/${name}`],
      catalogEntry,
      metadataHash: `sha256:${hashMetadata(catalogEntry)}`,
      sources: [{ ...structuredClone(first.sources[0]), revisionId }],
    };
  };
  const withEntries = (...snapshots) => {
    const g = { ...f, facts: structuredClone(f.facts) };
    g.facts.revisions.c1.catalogSnapshots.push(...snapshots);
    return g;
  };
  assert.equal(
    run(withEntries(entry("aws/older", "aws/older", "k0")), d()).allowed,
    true,
  );
  // Every pin is still proved on its own: an unknown older revision denies.
  const unknown = withEntries(entry("aws/older", "aws/older", "k0"));
  delete unknown.facts.revisions.k0;
  assert.equal(run(unknown, d()).allowed, false);
  // A part and the entry that supplies its icon must pin the same revision.
  assert.equal(
    run(withEntries(entry("aws/older", "aws/example", "k0")), d()).allowed,
    false,
  );
  // One revision is pinned one way: the same revision with another hash denies.
  const rehashed = entry("aws/older", "aws/older", "k1");
  rehashed.sources[0].contentHash = `sha256:${"2".repeat(64)}`;
  assert.equal(run(withEntries(rehashed), d()).allowed, false);
});
test("builtin snapshots require explicit absent registrations and actual artifact without fabricated policy resources", () => {
  const f = fixture(),
    entry = { name: "aws/lambda", kind: "service" };
  f.facts.revisions.c1.catalogSnapshots = [
    {
      reference: "catalog/aws/lambda",
      requestedReferences: ["catalog/aws/lambda"],
      catalogEntry: entry,
      metadataHash: `sha256:${hashMetadata(entry)}`,
      adapterVersion: "atlas-catalog-v1",
      iconIndexHash: HASH,
      provenance: "builtin",
      sources: [],
    },
  ];
  f.facts.revisions.c1.registrationSnapshot.slots = [
    {
      descriptor: { format: "atlas-catalog-v1", role: "vendor", vendor: "aws" },
      documentId: null,
    },
    {
      descriptor: { format: "atlas-catalog-v1", role: "parts", vendor: "aws" },
      documentId: null,
    },
    {
      descriptor: {
        format: "atlas-catalog-v1",
        role: "hierarchy",
        vendor: null,
      },
      documentId: null,
    },
  ];
  delete f.facts.documents.catalog;
  delete f.facts.revisions.k1;
  delete f.facts.publications.kp;
  delete f.facts.proposals.kq;
  assert.equal(run(f, d()).allowed, true);
  const added = { name: "aws/added", kind: "service" };
  f.facts.revisions.c1.catalogSnapshots.push({
    ...f.facts.revisions.c1.catalogSnapshots[0],
    reference: "catalog/aws/added",
    requestedReferences: ["catalog/aws/added"],
    catalogEntry: added,
    metadataHash: `sha256:${hashMetadata(added)}`,
    iconIndexHash: `sha256:${"b".repeat(64)}`,
  });
  assert.equal(
    run(f, d()).allowed,
    true,
    "distinct immutable entry registries do not change authorization",
  );
  for (const mutate of [
    (r) => r.registrationSnapshot.slots.pop(),
    (r) => (r.registrationSnapshot.slots[0].documentId = "hidden"),
    (r) => (r.catalogSnapshots[0].iconIndexHash = null),
    (r) => (r.catalogSnapshots[0].metadataHash = HASH),
    (r) => r.catalogSnapshots[0].sources.push({}),
  ]) {
    const bad = { ...f, facts: structuredClone(f.facts) };
    mutate(bad.facts.revisions.c1);
    assert.equal(run(bad, d()).allowed, false);
  }
});
test("legacy catalog metadata pin fails closed while untouched legacy diagram manifests remain supported", () => {
  const f = fixture();
  f.facts.revisions.c1.manifestVersion = 1;
  f.facts.revisions.c1.catalogSnapshots = [];
  f.facts.revisions.c1.dependencies = [
    {
      ...f.pin("catalog", "k1"),
      kind: "catalog",
      hashMeaning: "catalog-metadata",
    },
  ];
  f.facts.revisions.k1.catalogContentHash = HASH;
  assert.equal(run(f, d()).allowed, false);
  f.facts.revisions.c1.dependencies = [];
  assert.equal(run(f, d()).allowed, true);
});
test("adapter normalization retains raw owner and exact publication tuple and refuses candidate validity-only output", () => {
  const entry = { name: "aws/example" };
  const inspection = {
    version: 1,
    adapterVersion: "atlas-catalog-v1",
    valid: true,
    resolved: [
      {
        canonicalReference: "catalog/aws/example",
        requestedReference: "catalog/aws/legacy",
      },
    ],
    sourceManifest: {
      registration: { version: 1, complete: true, generation: "g", slots: [] },
    },
    dependencyEntries: [
      {
        reference: "catalog/aws/example",
        catalogEntry: entry,
        metadataHash: hashMetadata(entry),
        iconIndexHash: HASH,
        provenance: "managed-catalog",
        sourcePins: [
          {
            role: "vendor",
            vendor: "aws",
            documentId: "actual-private",
            revisionId: "exact",
            contentHash: HASH,
            authority: {
              type: "publication",
              publicationId: "explicit",
              targetDocumentId: "registered-target",
            },
          },
        ],
      },
    ],
  };
  const m = manifestFromCatalogInspection(inspection);
  assert.equal(m.catalogSnapshots[0].sources[0].documentId, "actual-private");
  assert.deepEqual(m.catalogSnapshots[0].requestedReferences, [
    "catalog/aws/legacy",
  ]);
  assert.equal(
    m.catalogSnapshots[0].metadataHash,
    `sha256:${hashMetadata(entry)}`,
  );
  assert.throws(() =>
    manifestFromCatalogInspection({ ...inspection, validationOnly: true }),
  );
});

test("every retained derived metadata copy consumes the cumulative UTF-8 closure budget while shared raw sources remain deduplicated", () => {
  const f = fixture(),
    entry = {
      name: "aws/example",
      kind: "service",
      documentation: "x".repeat(6000),
    };
  f.facts.revisions.k1.byteLength = 7000;
  const base = structuredClone(f.facts.revisions.c1);
  f.facts.revisions.r7.dependencies = [];
  for (let index = 0; index < 8; index++) {
    const id = `metadata-${index}`,
      rid = `metadata-revision-${index}`;
    f.facts.documents[id] = {
      ...structuredClone(f.facts.documents.component),
      id,
      headRevisionId: rid,
      publicationId: `metadata-publication-${index}`,
    };
    const rev = { ...structuredClone(base), id: rid, documentId: id };
    rev.catalogSnapshots[0].catalogEntry = structuredClone(entry);
    rev.catalogSnapshots[0].metadataHash = `sha256:${hashMetadata(entry)}`;
    f.facts.revisions[rid] = rev;
    f.facts.proposals[`metadata-proposal-${index}`] = {
      ...structuredClone(f.facts.proposals.cq),
      id: `metadata-proposal-${index}`,
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: rid,
    };
    f.facts.publications[`metadata-publication-${index}`] = {
      ...structuredClone(f.facts.publications.cp),
      id: `metadata-publication-${index}`,
      documentId: id,
      revisionDocumentId: id,
      revisionId: rid,
      proposalId: `metadata-proposal-${index}`,
    };
    f.facts.revisions.r7.dependencies.push(f.pin(id, rid));
  }
  f.facts.limits.maxClosureBytes = 10000;
  assert.equal(run(f, d()).allowed, false);
  f.facts.limits.maxClosureBytes = 100000;
  assert.equal(run(f, d()).allowed, true);
});

test("metadata budget uses exact UTF-8 escaped JSON bytes including requested aliases, with an inclusive boundary", async () => {
  const { boundedCatalogMetadataBytes } =
    await import("../../server/managed/catalog-snapshot.mjs");
  const { canonicalMetadata } =
    await import("../../server/managed/content-compatibility.mjs");
  const f = fixture(),
    s = f.facts.revisions.c1.catalogSnapshots[0];
  s.catalogEntry.documentation = '東京 😀 Zürich\n\t"\\';
  s.requestedReferences = ["catalog/aws/東京", "catalog/aws/😀"];
  s.metadataHash = `sha256:${hashMetadata(s.catalogEntry)}`;
  const metadataBytes =
    Buffer.byteLength(canonicalMetadata(s.catalogEntry), "utf8") +
    Buffer.byteLength(canonicalMetadata(s.requestedReferences), "utf8");
  assert.equal(boundedCatalogMetadataBytes(s, metadataBytes), metadataBytes);
  assert.equal(boundedCatalogMetadataBytes(s, metadataBytes - 1), null);
  assert.ok(
    metadataBytes >
      canonicalMetadata(s.catalogEntry).length +
        canonicalMetadata(s.requestedReferences).length,
  );
  // Shared->component->catalog: exactly three distinct raw revisions, plus one
  // retained derived entry and its requested aliases, plus the existing 10-byte asset. Metadata is charged once.
  f.facts.limits.maxClosureBytes = 40 + metadataBytes;
  assert.equal(run(f, d()).allowed, true);
  f.facts.limits.maxClosureBytes--;
  assert.equal(run(f, d()).allowed, false);
  let hashReads = 0;
  Object.defineProperty(s, "metadataHash", {
    get() {
      hashReads++;
      return HASH;
    },
  });
  f.facts.limits.maxClosureBytes = 100;
  assert.equal(run(f, d()).allowed, false);
  assert.equal(
    hashReads,
    0,
    "oversized metadata denies before hash/canonical validation",
  );
  const malformed = {
    catalogEntry: { name: "aws/a", documentation: "x".repeat(10000) },
    requestedReferences: [],
  };
  assert.equal(boundedCatalogMetadataBytes(malformed, 100), null);
  for (const oversized of ["aliases", "requestedReferences"]) {
    const limited = fixture(),
      candidate = limited.facts.revisions.c1.catalogSnapshots[0];
    let reads = 0;
    if (oversized === "aliases")
      candidate.catalogEntry.aliases = Array.from(
        { length: 1000 },
        () => "search alias",
      );
    else
      candidate.requestedReferences = Array.from(
        { length: 1000 },
        () => "catalog/aws/example",
      );
    Object.defineProperty(candidate, "metadataHash", {
      get() {
        reads++;
        return HASH;
      },
    });
    limited.facts.limits.maxClosureBytes = 200;
    assert.equal(run(limited, d()).allowed, false);
    assert.equal(reads, 0, `${oversized} over budget denies before hash work`);
  }
  const cycle = { name: "aws/a" };
  cycle.part = cycle;
  assert.equal(
    boundedCatalogMetadataBytes(
      { catalogEntry: cycle, requestedReferences: [] },
      1000,
    ),
    null,
  );
});
