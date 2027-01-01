import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createReviewPreparation,
  approvalFingerprint,
  validateSuccessBinding,
} from "../../server/managed/review-preparation.mjs";
import {
  createContentCompatibility,
  hashMetadata,
} from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
const engine = {
  READ_VERSIONS: ["0", "1"],
  ICON_NAMES: ["test"],
  ICON_INDEX: { test: { path: "test.svg", label: "Test", pack: "test" } },
};
const config = {
  contentCompatibility: createContentCompatibility({
    loadEngine: () => engine,
  }),
  catalogCompatibility: createCatalogCompatibility({
    loadEngine: () => engine,
  }),
};
test("trusted input-free profiles use actual supported versions/full sorted artifact", async () => {
  const p = await createReviewPreparation(config).prepareCompatibility();
  assert.deepEqual(p.content, { version: 1, readVersions: ["0", "1"] });
  assert.equal(
    p.catalog.iconIndexHash,
    `sha256:${hashMetadata({ index: engine.ICON_INDEX, names: ["test"] })}`,
  );
  assert.deepEqual([...p.catalog.iconNames], ["test"]);
  assert(Object.isFrozen(p));
  assert(Object.isFrozen(p.content.readVersions));
});
test("missing or malformed engine profiles fail unavailable", async () => {
  for (const loadEngine of [
    () => {
      throw Error("private engine error");
    },
    () => ({ ...engine, READ_VERSIONS: ["unknown"] }),
    () => ({ ...engine, ICON_INDEX: { bad: { path: "x" } } }),
  ])
    await assert.rejects(
      createReviewPreparation({
        contentCompatibility: createContentCompatibility({ loadEngine }),
        catalogCompatibility: createCatalogCompatibility({ loadEngine }),
      }).prepareCompatibility(),
      (e) => e.code === "unavailable",
    );
});
test("immutable supported validity checks retained artifacts without authoring/compiler calls", async () => {
  const p = randomUUID(),
    d = randomUUID(),
    r = randomUUID(),
    prep = createReviewPreparation(config),
    profile = await prep.prepareCompatibility(),
    facts = {
      proposals: {
        [p]: {
          submittedRevisionId: r,
          submittedDocumentId: d,
          targetDocumentId: d,
          displayMetadata: { status: "recorded" },
        },
      },
      documents: { [d]: { id: d, kind: "diagram" } },
      revisions: {
        [r]: {
          id: r,
          documentId: d,
          reviewTargetId: d,
          valid: true,
          closureComplete: true,
          schemaVersion: "0",
          rendererVersion: "atlas-managed-v1",
          dependencies: [],
          catalogSnapshots: [],
        },
      },
    };
  prep.assertRetainedCompatible(facts, p, profile);
  for (const change of [
    { valid: false },
    { closureComplete: false },
    { schemaVersion: "2" },
    { rendererVersion: "unknown" },
    {
      catalogSnapshots: [
        {
          adapterVersion: "atlas-catalog-v0",
          iconIndexHash: profile.catalog.iconIndexHash,
          catalogEntry: { name: "x", icon: "test" },
          sources: [],
        },
      ],
    },
  ]) {
    const f = structuredClone(facts);
    Object.assign(f.revisions[r], change);
    assert.throws(
      () => prep.assertRetainedCompatible(f, p, profile),
      (e) => e.code === "unavailable",
    );
  }
});
test("compatibility covers the submitted closure, not the immutable base publication", async () => {
  const p = randomUUID(),
    d = randomUUID(),
    r = randomUUID(),
    dep = randomUUID(),
    depDoc = randomUUID(),
    base = randomUUID(),
    prep = createReviewPreparation(config),
    profile = await prep.prepareCompatibility(),
    retained = (id, documentId, extra = {}) => ({
      id,
      documentId,
      reviewTargetId: d,
      valid: true,
      closureComplete: true,
      schemaVersion: "0",
      rendererVersion: "atlas-managed-v1",
      dependencies: [],
      catalogSnapshots: [],
      ...extra,
    }),
    // An older registry, and an icon of the registry's pack it no longer has.
    staleSnapshot = {
      adapterVersion: "atlas-catalog-v1",
      iconIndexHash: `sha256:${"a".repeat(64)}`,
      catalogEntry: { name: "gone", icon: "test/gone" },
      sources: [],
    },
    facts = {
      proposals: {
        [p]: {
          submittedRevisionId: r,
          submittedDocumentId: d,
          targetDocumentId: d,
          displayMetadata: { status: "recorded" },
        },
      },
      documents: {
        [d]: { id: d, kind: "diagram" },
        [depDoc]: { id: depDoc, kind: "component" },
      },
      revisions: {
        [r]: retained(r, d, {
          dependencies: [
            { kind: "diagram", documentId: depDoc, revisionId: dep },
          ],
        }),
        [dep]: retained(dep, depDoc),
        // An older published base keeps its historical snapshot forever.
        [base]: retained(base, d, { catalogSnapshots: [staleSnapshot] }),
      },
    };
  prep.assertRetainedCompatible(facts, p, profile);
  const f = structuredClone(facts);
  f.revisions[dep].catalogSnapshots = [staleSnapshot];
  assert.throws(
    () => prep.assertRetainedCompatible(f, p, profile),
    (e) => e.code === "catalog-icon-missing",
  );
  const missing = structuredClone(facts);
  delete missing.revisions[dep];
  assert.throws(
    () => prep.assertRetainedCompatible(missing, p, profile),
    (e) => e.code === "unavailable",
  );
});
test("an entry pinned to an older icon registry publishes while its icon still exists", async () => {
  // Owner report 2026-10-21: a folder saved before an icon update could not
  // be published, because every save keeps an entry's original registry hash.
  const current = {
      READ_VERSIONS: ["0", "1"],
      ICON_NAMES: ["aws/glue", "lucide/lock"],
      ICON_INDEX: {
        "aws/glue": { path: "aws/glue.svg", label: "Glue", pack: "aws" },
      },
    },
    prep = createReviewPreparation({
      contentCompatibility: createContentCompatibility({
        loadEngine: () => current,
      }),
      catalogCompatibility: createCatalogCompatibility({
        loadEngine: () => current,
      }),
    }),
    profile = await prep.prepareCompatibility(),
    p = randomUUID(),
    d = randomUUID(),
    r = randomUUID(),
    older = `sha256:${"a".repeat(64)}`,
    withEntries = (...icons) => ({
      proposals: {
        [p]: {
          submittedRevisionId: r,
          submittedDocumentId: d,
          targetDocumentId: d,
          displayMetadata: { status: "recorded" },
        },
      },
      documents: { [d]: { id: d, kind: "diagram" } },
      revisions: {
        [r]: {
          id: r,
          documentId: d,
          reviewTargetId: d,
          valid: true,
          closureComplete: true,
          schemaVersion: "0",
          rendererVersion: "atlas-managed-v1",
          dependencies: [],
          catalogSnapshots: icons.map(([icon, iconIndexHash]) => ({
            adapterVersion: "atlas-catalog-v1",
            iconIndexHash,
            catalogEntry: { name: icon, icon },
            sources: [],
          })),
        },
      },
    });
  assert.notEqual(profile.catalog.iconIndexHash, older);
  // Still in the registry, a Lucide glyph, and an uploaded image the
  // registry does not cover: all publish, next to a current entry.
  prep.assertRetainedCompatible(
    withEntries(
      ["aws/glue", older],
      ["lucide/lock", older],
      ["custom/team-logo", older],
      ["aws/glue", profile.catalog.iconIndexHash],
    ),
    p,
    profile,
  );
  // Gone from its pack: refused, by its own code.
  for (const icon of ["aws/lambda", "lucide/gone"])
    assert.throws(
      () =>
        prep.assertRetainedCompatible(
          withEntries(["aws/glue", older], [icon, older]),
          p,
          profile,
        ),
      (e) => e.code === "catalog-icon-missing",
    );
  // A current hash is never second-guessed by the icon check.
  prep.assertRetainedCompatible(
    withEntries(["aws/lambda", profile.catalog.iconIndexHash]),
    p,
    profile,
  );
});
test("fingerprints preserve exact comment and bind path/actor but exclude preconditions", () => {
  const x = {
      tenantId: randomUUID(),
      actorId: randomUUID(),
      proposalId: randomUUID(),
      input: {
        expectedPublicationId: null,
        submittedRevisionId: randomUUID(),
        comment: "\n ",
      },
    },
    a = approvalFingerprint(x);
  assert.equal(
    a,
    approvalFingerprint({
      ...x,
      input: {
        comment: "\n ",
        submittedRevisionId: x.input.submittedRevisionId,
        expectedPublicationId: null,
      },
    }),
  );
  for (const change of [
    { proposalId: randomUUID() },
    { actorId: randomUUID() },
    { input: { ...x.input, comment: "" } },
  ])
    assert.notEqual(a, approvalFingerprint({ ...x, ...change }));
});
test("an approval without publishedTextDigest keeps the fingerprint of an older server; one with it does not", () => {
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    fingerprint = (more) =>
      approvalFingerprint({
        tenantId: id(1),
        actorId: id(2),
        proposalId: id(3),
        input: {
          expectedPublicationId: null,
          submittedRevisionId: id(4),
          comment: "\n ",
          ...more,
        },
      });
  // Taken before API contract 1.163.0. A retry of an approval stored by then must still replay,
  // so this value never changes.
  assert.equal(
    fingerprint(),
    "sha256:b8ae52db8c35765d2ebe1b43bb9c07cb905f133d62125826af618ee702b64f03",
  );
  assert.notEqual(
    fingerprint({ publishedTextDigest: "a".repeat(64) }),
    fingerprint(),
  );
});
test("durable success is a closed bounded exact proposal tag binding", () => {
  const tenantId = randomUUID(),
    proposalId = randomUUID(),
    result = {
      version: 1,
      proposalId,
      publicationId: randomUUID(),
      proposalVersion: "2",
      etag: aggregateEtag({
        tenantId,
        kind: "proposal",
        id: proposalId,
        version: "2",
      }),
    };
  assert.equal(
    validateSuccessBinding(result, { tenantId, proposalId }),
    result,
  );
  for (const change of [
    { yaml: "private" },
    { version: 2 },
    { proposalVersion: "02" },
    {
      etag: aggregateEtag({
        tenantId,
        kind: "document",
        id: proposalId,
        version: "2",
      }),
    },
    { proposalId: randomUUID() },
  ])
    assert.throws(() =>
      validateSuccessBinding(
        { ...result, ...change },
        { tenantId, proposalId },
      ),
    );
});

test("DG-593: a stored approval may say that names became text, and nothing else of it", () => {
  const tenantId = randomUUID(),
    proposalId = randomUUID(),
    result = {
      version: 1,
      proposalId,
      publicationId: randomUUID(),
      proposalVersion: "2",
      etag: aggregateEtag({
        tenantId,
        kind: "proposal",
        id: proposalId,
        version: "2",
      }),
      namesWritten: true,
    };
  assert.equal(
    validateSuccessBinding(result, { tenantId, proposalId }),
    result,
  );
  for (const change of [
    { namesWritten: false },
    { namesWritten: "yes" },
    { namesWritten: 1 },
    { other: true },
  ])
    assert.throws(() =>
      validateSuccessBinding(
        { ...result, ...change },
        { tenantId, proposalId },
      ),
    );
});
