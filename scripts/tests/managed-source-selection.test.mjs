import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  builtInCompletion,
  createSourceSelection,
  inheritedSelections,
  normalizeDiagramReference,
} from "../../server/managed/source-selection.mjs";
import { registrationNamespace } from "../../server/managed/facts.mjs";
import { hashMetadata } from "../../server/managed/content-compatibility.mjs";
import { manifestFromCatalogInspection } from "../../server/managed/repositories/catalog.mjs";
test("exact diagram references normalize only contract spellings; duplicate equivalent refs cannot differ in pin", () => {
  assert.equal(
    normalizeDiagramReference("ws/components/Selected.yml"),
    "ws/components/Selected",
  );
  assert.equal(
    normalizeDiagramReference("ws/components/Selected.yaml"),
    "ws/components/Selected",
  );
  assert.throws(
    () => normalizeDiagramReference("../outside.yaml"),
    (e) => e.code === "invalid-input",
  );
});
test("catalog generation namespace includes known absence, exact slot generations, excludes unrelated slots", () => {
  const descriptor = {
      format: "atlas-catalog-v1",
      role: "vendor",
      vendor: "aws",
    },
    first = registrationNamespace([
      { descriptor, documentId: null, generation: null },
    ]),
    second = registrationNamespace([
      { descriptor, documentId: randomUUID(), generation: randomUUID() },
    ]);
  assert.notEqual(first.generation, second.generation);
  assert.equal(first.slots[0].documentId, null);
  assert.equal(Object.hasOwn(second.slots[0], "generation"), false);
});
test("source selection preparation/recheck accepts only factory-owned handles", async () => {
  const selector = createSourceSelection({ store: {}, tenantId: randomUUID() });
  assert.throws(
    () => selector.get({}),
    (e) => e.code === "invalid-input",
  );
  await assert.rejects(
    selector.recheck({}, { actor: {}, state: {}, prepared: {} }),
    (e) => e.code === "invalid-input",
  );
});

test("DG-103: built-in completion selects only known, unselected references of unregistered vendors", () => {
  const known = new Set(["catalog/quark/a", "catalog/aws/b", "catalog/sap/c"]);
  assert.deepEqual(
    builtInCompletion({
      used: [
        "catalog/aws/b",
        "catalog/quark/a",
        "catalog/quark/typo",
        "catalog/sap/c",
      ],
      covered: new Set(["catalog/sap/c"]),
      known,
      registered: new Set(),
    }),
    ["catalog/aws/b", "catalog/quark/a"],
  );
  assert.deepEqual(
    builtInCompletion({
      used: ["catalog/aws/b", "catalog/quark/a"],
      covered: new Set(),
      known,
      registered: new Set(["parts:aws"]),
    }),
    ["catalog/quark/a"],
  );
  assert.deepEqual(
    builtInCompletion({
      used: ["catalog/quark/a"],
      covered: new Set(),
      known,
      registered: new Set(["hierarchy:"]),
    }),
    [],
  );
});

test("DG-103: inherited pins become the same explicit selections", () => {
  const revision = {
    dependencies: [
      {
        kind: "diagram",
        reference: "ws/components/x",
        documentId: "d1",
        revisionId: "r1",
        contentHash: "h",
        authority: { type: "direct" },
      },
      {
        kind: "diagram",
        reference: "ws/components/y",
        documentId: "d2",
        revisionId: "r2",
        contentHash: "h",
        authority: {
          type: "publication",
          publicationId: "p2",
          targetDocumentId: "d2",
        },
      },
    ],
    catalogSnapshots: [
      {
        reference: "catalog/quark/a",
        requestedReferences: ["catalog/quark/a"],
        sources: [],
      },
      {
        reference: "catalog/acme/b",
        requestedReferences: ["catalog/acme/b", "catalog/acme/old-b"],
        sources: [
          {
            role: "vendor",
            vendor: "acme",
            documentId: "d3",
            revisionId: "r3",
            contentHash: "h",
            authority: { type: "direct" },
          },
        ],
      },
    ],
  };
  assert.deepEqual(inheritedSelections(revision), [
    {
      kind: "diagram",
      reference: "ws/components/x",
      source: { type: "revision", documentId: "d1", revisionId: "r1" },
    },
    {
      kind: "diagram",
      reference: "ws/components/y",
      source: { type: "publication", publicationId: "p2" },
    },
    { kind: "catalog", reference: "catalog/quark/a", sources: [] },
    {
      kind: "catalog",
      reference: "catalog/acme/b",
      sources: [
        {
          descriptor: {
            format: "atlas-catalog-v1",
            role: "vendor",
            vendor: "acme",
          },
          source: { type: "revision", documentId: "d3", revisionId: "r3" },
        },
      ],
    },
    {
      kind: "catalog",
      reference: "catalog/acme/old-b",
      sources: [
        {
          descriptor: {
            format: "atlas-catalog-v1",
            role: "vendor",
            vendor: "acme",
          },
          source: { type: "revision", documentId: "d3", revisionId: "r3" },
        },
      ],
    },
  ]);
});

test("adding an automatically pinned protocol keeps historical catalog metadata and unused pins", async () => {
  const oldReference = "catalog/generic/existing";
  const newReference = "catalog/generic/protocols/web/https";
  const descriptors = [
    { format: "atlas-catalog-v1", role: "hierarchy", vendor: null },
    { format: "atlas-catalog-v1", role: "parts", vendor: "generic" },
    { format: "atlas-catalog-v1", role: "vendor", vendor: "generic" },
  ];
  const slots = descriptors.map((descriptor) => ({
    descriptor,
    documentId: null,
  }));
  const namespace = registrationNamespace(slots);
  const entry = (reference, label) => {
    const catalogEntry = {
      name: reference.slice(8),
      vendor: "generic",
      label,
      icon: "lucide/lock",
    };
    return {
      kind: "catalog",
      reference,
      catalogEntry,
      metadataHash: hashMetadata(catalogEntry),
      provenance: "builtin",
      iconIndexHash: "a".repeat(64),
      sourcePins: [],
    };
  };
  const oldEntry = entry(oldReference, "Historical identity");
  const protocolEntry = {
    ...entry(newReference, "HTTPS"),
    iconIndexHash: "b".repeat(64),
  };
  const resolved = (entries) => ({
    version: 1,
    adapterVersion: "atlas-catalog-v1",
    valid: true,
    dependencyEntries: entries,
    sourceManifest: { registration: namespace },
    resolved: entries.map((e) => ({
      requestedReference: e.reference,
      canonicalReference: e.reference,
    })),
    selectionContexts: [],
  });
  const manifest = manifestFromCatalogInspection(resolved([oldEntry]));
  const revision = {
    id: "head",
    dependencies: [],
    catalogSnapshots: manifest.catalogSnapshots,
    manifest,
  };
  const inherited = { r: revision, f: { documents: {}, revisions: {} } };
  const requested = [];
  let inspected;
  const selector = createSourceSelection({
    context: { settings: { tenantId: randomUUID() } },
    contentCompatibility: {
      catalogReferencesOf: async () => [newReference],
      inspectContent: async (input) => {
        inspected = structuredClone(input);
        return { canPublish: true, dialectVersion: "1", issues: [] };
      },
    },
    catalogCompatibility: {
      builtInReferences: async () => new Set([oldReference, newReference]),
      releaseContextDescriptors: async () => descriptors,
      inspectCatalogSources: async (input) => {
        requested.push(...input.requestedReferences);
        // Resolving the old reference now would change its identity.
        return resolved(
          input.requestedReferences.map((ref) =>
            ref === newReference
              ? protocolEntry
              : entry(ref, "Mutable head identity"),
          ),
        );
      },
    },
  });
  const state = { readBudget: { metadataBytes: "100000" } };
  const tx = {
    readModels: {
      withMetadataBudget: () => ({
        catalogs: { readRegistrationSlots: async () => ({ slots }) },
        metadataConsumption: () => ({ total: "0" }),
      }),
    },
  };
  const captured = await selector.capture(tx, {
    actor: {},
    state,
    inherited,
    completion: { kind: "diagram", yamlText: "new protocol YAML" },
  });
  const prepared = await selector.inspect(captured, {
    kind: "diagram",
    yamlText: "new protocol YAML",
    schemaVersion: "1",
  });
  const saved = selector.get(prepared);
  assert.deepEqual(requested, [newReference]);
  assert.deepEqual(
    inspected.dependencies.find((d) => d.reference === oldReference),
    oldEntry,
  );
  assert.deepEqual(
    saved.manifest.catalogSnapshots.find((d) => d.reference === oldReference),
    manifest.catalogSnapshots[0],
  );
  assert.equal(saved.manifest.catalogSnapshots.length, 2);
  assert.deepEqual(
    new Set(saved.manifest.catalogSnapshots.map((s) => s.iconIndexHash)),
    new Set([
      `sha256:${oldEntry.iconIndexHash}`,
      `sha256:${protocolEntry.iconIndexHash}`,
    ]),
  );
  assert.equal(saved.valid, true);
  assert.deepEqual(
    inherited.r.manifest,
    manifest,
    "the prior immutable revision is untouched",
  );
  assert.equal(
    (await selector.recheck(tx, { actor: {}, state, prepared })).valid,
    true,
  );
  const validation = await selector.capture(tx, {
    actor: {},
    state,
    selections: [],
    completion: { kind: "diagram", yamlText: "new protocol YAML" },
  });
  const validated = selector.get(
    await selector.inspect(validation, {
      kind: "diagram",
      yamlText: "new protocol YAML",
      schemaVersion: "1",
    }),
  );
  assert.equal(validated.valid, true);
  assert.deepEqual(
    validated.manifest.catalogSnapshots.map((s) => s.reference),
    [newReference],
    "spec_validate with [] completes known catalog refs without inheriting a document's old pins",
  );
  const conflictingMetadata = structuredClone(captured);
  conflictingMetadata.retainedCapture.manifest.catalogSnapshots.push(
    manifestFromCatalogInspection(
      resolved([entry(newReference, "Older implicit dependency")]),
    ).catalogSnapshots[0],
  );
  await assert.rejects(
    selector.inspect(conflictingMetadata, {
      kind: "diagram",
      yamlText: "new protocol YAML",
      schemaVersion: "1",
    }),
    (error) =>
      error.code === "invalid-content" &&
      error.diagnostics.length === 1 &&
      error.diagnostics[0].stage === "catalog" &&
      error.diagnostics[0].message.startsWith(
        `${newReference}: its pinned catalog entry differs`,
      ) &&
      /dependencySelections/.test(error.diagnostics[0].message),
    "conflicting implicit pins cannot silently adopt a mutable catalog head; the refusal names the reference and how to repin",
  );
  const conflictingRegistration = structuredClone(captured);
  conflictingRegistration.retainedCapture.manifest.registrationSnapshot.slots[0].documentId =
    randomUUID();
  await assert.rejects(
    selector.inspect(conflictingRegistration, {
      kind: "diagram",
      yamlText: "new protocol YAML",
      schemaVersion: "1",
    }),
    (error) =>
      error.code === "invalid-content" &&
      /now name different files for the catalog/.test(
        error.diagnostics[0].message,
      ),
    "historical registration evidence is never rewritten to current absence",
  );
  slots[0].documentId = randomUUID();
  await assert.rejects(
    selector.recheck(tx, { actor: {}, state, prepared }),
    (error) => error.code === "precondition-failed",
    "new dependency registration changes between preparation and save must conflict",
  );
});
