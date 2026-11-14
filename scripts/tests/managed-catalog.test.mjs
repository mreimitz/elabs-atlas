import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { releaseSourcePath } from "../managed-release-sources.mjs";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";
import { protocolConnectionFixtures } from "../fixtures/protocol-connections.mjs";
import {
  createCatalogCompatibility,
  CATALOG_LIMITS,
  validateCatalogSourceDescriptor,
} from "../../server/managed/catalog-compatibility.mjs";
import {
  createContentCompatibility,
  hashContent,
  hashMetadata,
} from "../../server/managed/content-compatibility.mjs";

const directory = await mkdtemp(join(tmpdir(), "atlas-managed-catalog-"));
after(() => rm(directory, { recursive: true, force: true }));
const build = await buildManagedEngine({ outDir: directory });
const engine = await import(
  pathToFileURL(join(directory, "content-engine.mjs")).href
);
// DG-103: these suites assert registered-source semantics (an unsupplied unregistered slot is an
// absence), so their engine omits the release base; the DG-103 tests below use the full engine.
const bareEngine = { ...engine, RELEASE_CATALOG: undefined };
const adapter = createCatalogCompatibility({ loadEngine: () => bareEngine });
const content = createContentCompatibility({ loadEngine: () => engine });
const iconIndex = {
  "aws/lambda": { path: "/icons/aws/lambda.svg", label: "Lambda", pack: "aws" },
};
const iconNames = ["aws/lambda", "lucide/box", "lucide/database"];
const descriptor = (role, vendor = null) => ({
  format: "atlas-catalog-v1",
  role,
  vendor,
});
const source = (role, vendor, yamlText, extra = {}) => ({
  documentId: `${role}-${vendor ?? "hierarchy"}`,
  revisionId: "r1",
  descriptor: descriptor(role, vendor),
  yamlText,
  contentHash: hashContent(yamlText),
  ...extra,
});
function input(sources = [], references = ["catalog/aws/lambda"], extra = {}) {
  const vendors = new Set([
    "aws",
    ...references.map((ref) => ref.split("/")[1]),
    ...sources
      .filter((item) => item.descriptor.vendor)
      .map((item) => item.descriptor.vendor),
  ]);
  const slots = [
    descriptor("hierarchy"),
    ...[...vendors].flatMap((vendor) => [
      descriptor("vendor", vendor),
      descriptor("parts", vendor),
    ]),
  ].map((d) => ({
    descriptor: d,
    documentId:
      sources.find(
        (s) => s.descriptor.role === d.role && s.descriptor.vendor === d.vendor,
      )?.documentId ?? null,
  }));
  return {
    sources,
    requestedReferences: references,
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "snapshot-1",
      slots,
    },
    iconIndex,
    iconNames,
    ...extra,
  };
}
const inspect = (value) => adapter.inspectCatalogSources(value);
const codes = (result) => result.diagnostics.map((item) => item.code);
const hierarchy =
  "version: 1\nfolders: {aws/compute: Compute, fresh/products: Products}\nentries: {aws/lambda: aws/compute, fresh/preset: fresh/products}\n";
const vendorText =
  "\uFEFF# Exact comments\r\nlambda: {name: Function, kind: datastore, layoutRole: support, description: Inherited, docs: 'https://example.com/docs', docs_unverified: true}\r\n";
const partText =
  "preset: {icon: aws/lambda, name: Cross-vendor, aliases: [SearchOnly], documentation: |\n    Exact Markdown  \n}\n";
const goodPart =
  "preset:\n  icon: aws/lambda\n  name: Cross-vendor\n  aliases: [SearchOnly]\n  documentation: |\n    Exact Markdown  \n";

test("pure managed sources equal existing merge/hierarchy projection and retain whole-file bytes", async () => {
  const sources = [
    source("vendor", "aws", vendorText),
    source("parts", "fresh", goodPart),
    source("hierarchy", null, hierarchy),
  ];
  const result = await inspect(
    input(sources, ["catalog/fresh/preset", "catalog/aws/compute/lambda"]),
  );
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const local = engine.applyHierarchy(
    engine.mergeCatalog({
      index: iconIndex,
      iconNames: new Set(iconNames),
      vendors: { aws: vendorText },
      parts: { fresh: goodPart },
    }).entries,
    engine.parseCatalogSource(hierarchy, "hierarchy").data,
  );
  for (const resolved of result.resolved)
    assert.deepEqual(
      resolved.catalogEntry,
      local.find((item) => item.name === resolved.catalogEntry.name),
    );
  assert.equal(sources[0].yamlText, vendorText);
  assert.equal(
    result.sourceManifest.sources.find((s) => s.role === "vendor").contentHash,
    hashContent(vendorText),
  );
  assert.equal(
    result.resolved[0].canonicalReference,
    "catalog/fresh/products/preset",
  );
  assert.deepEqual(
    result.resolved[0].sourcePins.map((s) => s.role),
    ["hierarchy", "parts", "vendor"],
  );
  const compiled = await content.inspectContent({
    yamlText: 'diagram: "1"\nnodes: [{id: p, ref: catalog/fresh/preset}]\n',
    dependencies: result.dependencyEntries,
  });
  assert.equal(compiled.canPublish, true, JSON.stringify(compiled.issues));
  assert.equal(compiled.dependencyManifest.version, 2);
  assert.equal(compiled.spec.nodes[0].type, "arch/datastore");
  assert.equal(compiled.spec.nodes[0].data.layoutRole, "support");
  const supplied = engine.suppliedBy(
    result.resolved[0].catalogEntry,
    engine.catalogLookupOf(
      result.dependencyEntries.map((item) => item.catalogEntry),
    ),
  );
  assert.equal(supplied.description, "Inherited");
  assert.equal(supplied.docs, "https://example.com/docs");
  assert.equal(supplied.docsUnverified, true);
  assert.equal(result.dependencyEntries.length, 2);
});

test("generic glyph warning remains publishable and local problem strings unchanged", async () => {
  const yamlText = "custom: {kind: service, icon: missing/icon}\n";
  const result = await inspect(
    input([source("vendor", "fresh", yamlText)], ["catalog/fresh/custom"]),
  );
  assert.equal(result.canPublish, true);
  assert.deepEqual(codes(result), ["catalog-icon-fallback"]);
  assert.equal(result.diagnostics[0].severity, "warning");
  assert.equal(result.resolved[0].catalogEntry.icon, "lucide/box");
  assert.deepEqual(
    engine.mergeCatalog({
      index: iconIndex,
      iconNames: new Set(iconNames),
      vendors: { fresh: yamlText },
      parts: {},
    }).problems,
    ['catalog/fresh.yaml: "custom" has an unknown icon; using the kind glyph.'],
  );
});

test("built-in source has exact artifact fingerprint and no fictional document identity", async () => {
  const result = await inspect(input());
  const dependency = result.dependencyEntries[0];
  assert.equal(dependency.provenance, "builtin");
  assert.deepEqual(dependency.sourcePins, []);
  assert.equal(dependency.documentId, undefined);
  assert.equal(dependency.revisionId, undefined);
  assert.equal(
    dependency.iconIndexHash,
    hashMetadata({ index: iconIndex, names: [...iconNames].sort() }),
  );
  const compiled = await content.inspectContent({
    yamlText: 'diagram: "1"\nnodes: [{id: fn, ref: catalog/aws/lambda}]',
    dependencies: [dependency],
  });
  assert.equal(compiled.canPublish, true);
  await assert.rejects(
    content.inspectContent({
      yamlText: 'diagram: "1"',
      dependencies: [{ ...dependency, documentId: "fake", revisionId: "fake" }],
    }),
    TypeError,
  );
});

test("registered vendor whole-file ownership applies even to a static icon with no slug overlay", async () => {
  const result = await inspect(input([source("vendor", "aws", "{}\n")]));
  assert.equal(result.dependencyEntries[0].provenance, "managed-catalog");
  assert.equal(result.resolved[0].sourcePins[0].documentId, "vendor-aws");
});

test("canonical and legacy are refs; search aliases never become ref identities", async () => {
  const sources = [
    source("parts", "fresh", goodPart),
    source("hierarchy", null, hierarchy),
  ];
  const result = await inspect(
    input(sources, ["catalog/fresh/preset", "catalog/fresh/products/preset"]),
  );
  assert.equal(result.canPublish, true);
  assert.equal(
    result.resolved[0].metadataHash,
    result.resolved[1].metadataHash,
  );
  assert.equal(result.dependencyEntries.length, 2);
  const alias = await inspect(input(sources, ["catalog/fresh/searchonly"]));
  assert.equal(alias.canPublish, false);
  assert.ok(codes(alias).includes("catalog-reference-missing"));
});

test("unknown absence and unavailable registered context never use static fallback", async () => {
  const absent = input();
  assert.equal((await inspect(absent)).canPublish, true);
  for (const role of ["vendor", "parts", "hierarchy"]) {
    const missing = structuredClone(absent);
    missing.registrationSnapshot.slots.find(
      (s) => s.descriptor.role === role,
    ).documentId = "denied-source";
    const result = await inspect(missing);
    assert.equal(result.canPublish, false);
    assert.deepEqual(result.resolved, []);
    assert.deepEqual(codes(result), ["catalog-source-unavailable"]);
    assert.equal(
      JSON.stringify(result.diagnostics).includes("denied-source"),
      false,
    );
    const unknown = structuredClone(absent);
    unknown.registrationSnapshot.slots =
      unknown.registrationSnapshot.slots.filter(
        (s) => s.descriptor.role !== role,
      );
    assert.ok(
      codes(await inspect(unknown)).includes("catalog-context-unknown"),
    );
  }
  const cross = input(
    [source("parts", "fresh", goodPart)],
    ["catalog/fresh/preset"],
  );
  cross.registrationSnapshot.slots = cross.registrationSnapshot.slots.filter(
    (s) => s.descriptor.vendor !== "aws",
  );
  assert.equal((await inspect(cross)).canPublish, false);
});

test("descriptor, source registration, exact hashes and authority reject substitutions", async () => {
  for (const d of [
    descriptor("vendor", "lucide"),
    descriptor("vendor", "../aws"),
    descriptor("hierarchy", "aws"),
    { ...descriptor("parts", "aws"), other: true },
  ])
    assert.throws(() => validateCatalogSourceDescriptor(d), TypeError);
  const src = source("vendor", "aws", vendorText);
  for (const changed of [
    { contentHash: "0".repeat(64) },
    { contentHash: `sha256:sha256:${src.contentHash}` },
    { documentId: "private-substitute" },
    { revisionId: "" },
    { authority: { type: "publication", targetDocumentId: "target" } },
  ]) {
    const value = input([src]);
    value.sources[0] = { ...src, ...changed };
    await assert.rejects(inspect(value), TypeError);
  }
  await assert.rejects(inspect(input([src, src])), TypeError);
  const duplicate = input([src]);
  duplicate.registrationSnapshot.slots.push(
    duplicate.registrationSnapshot.slots[0],
  );
  await assert.rejects(inspect(duplicate), TypeError);
  const prefix = await inspect(
    input([{ ...src, contentHash: `sha256:${src.contentHash}` }]),
  );
  assert.equal(prefix.sourceManifest.sources[0].contentHash, src.contentHash);
  const authority = {
    type: "publication",
    publicationId: "publication-1",
    targetDocumentId: "shared-target",
  };
  const publicationInput = input([{ ...src, authority }]);
  publicationInput.registrationSnapshot.slots.find(
    (slot) => slot.descriptor.role === "vendor",
  ).documentId = "shared-target";
  const publication = await inspect(publicationInput);
  assert.deepEqual(publication.resolved[0].sourcePins[0].authority, authority);
  assert.equal(
    publication.resolved[0].sourcePins[0].documentId,
    src.documentId,
  );
});

test("invalid private YAML and metadata block publication while input bytes remain exact", async () => {
  const cases = [
    "one: {kind: bad}\n",
    "one: []\n",
    "one: {kind: service, tags: [2]}\n",
    "one: {kind: service, layoutRole: below}\n",
    "one: {kind: service}\none: {kind: actor}\n",
    "- array\n",
    "one: [\n",
    "one: &loop {aliases: [*loop]}\n",
    partText,
  ];
  for (const yamlText of cases) {
    const value = input(
      [source("vendor", "fresh", yamlText)],
      ["catalog/aws/lambda"],
    );
    const result = await inspect(value);
    assert.equal(result.canPublish, false, yamlText);
    assert.equal(value.sources[0].yamlText, yamlText);
    assert.deepEqual(result.dependencyEntries, []);
  }
  const collision = await inspect(
    input([source("parts", "aws", "lambda: {icon: aws/lambda}\n")]),
  );
  assert.ok(codes(collision).includes("catalog-entry-collision"));
  const invalidHierarchy = await inspect(
    input([
      source("hierarchy", null, "version: 1\nfolders: []\nentries: {}\n"),
    ]),
  );
  assert.ok(codes(invalidHierarchy).includes("catalog-hierarchy-invalid"));
});

test("historical pins remain stable and compiler metadata/artifact/provenance are sealed", async () => {
  const oldInput = input([source("vendor", "aws", vendorText)]);
  const old = await inspect(oldInput);
  const current = await inspect(
    input([
      source("vendor", "aws", "lambda: {name: New, kind: service}\n", {
        revisionId: "future",
      }),
    ]),
  );
  assert.notEqual(
    old.resolved[0].metadataHash,
    current.resolved[0].metadataHash,
  );
  assert.deepEqual(await inspect(oldInput), old);
  for (const changed of [
    { metadataHash: "0".repeat(64) },
    { iconIndexHash: "fake" },
    { sourcePins: [] },
    {
      sourcePins: [
        { ...old.dependencyEntries[0].sourcePins[0], contentHash: "fake" },
      ],
    },
  ])
    await assert.rejects(
      content.inspectContent({
        yamlText: 'diagram: "1"',
        dependencies: [{ ...old.dependencyEntries[0], ...changed }],
      }),
      TypeError,
    );
});

test("capture immutable inputs before asynchronous load and propagate engine failures", async () => {
  let resolve;
  const delayed = createCatalogCompatibility({
    loadEngine: () =>
      new Promise((done) => {
        resolve = done;
      }),
  });
  const value = input([source("vendor", "aws", vendorText)]);
  const pending = delayed.inspectCatalogSources(value);
  await Promise.resolve();
  value.sources[0].yamlText = "bad: [";
  value.registrationSnapshot.slots.length = 0;
  value.iconIndex["aws/lambda"].label = "Changed";
  resolve(bareEngine);
  assert.equal((await pending).canPublish, true);
  const failed = createCatalogCompatibility({
    loadEngine: () => {
      throw new Error("engine-unavailable");
    },
  });
  await assert.rejects(
    failed.inspectCatalogSources(input()),
    /engine-unavailable/,
  );
});

test("source/reference/alias bounds and build graph prevent unbounded or authored inputs", async () => {
  await assert.rejects(
    inspect(
      input(
        Array(CATALOG_LIMITS.sourceCount + 1).fill(
          source("vendor", "aws", "{}"),
        ),
      ),
    ),
    TypeError,
  );
  await assert.rejects(
    inspect(
      input(
        [],
        Array(CATALOG_LIMITS.references + 1).fill("catalog/aws/lambda"),
      ),
    ),
    TypeError,
  );
  await assert.rejects(
    inspect(input([], ["catalog/aws/lambda", "catalog/aws/lambda"])),
    TypeError,
  );
  await assert.rejects(
    inspect(
      input([
        source("vendor", "aws", " ".repeat(CATALOG_LIMITS.sourceBytes + 1)),
      ]),
    ),
    TypeError,
  );
  await assert.rejects(
    inspect(input([], [], { iconIndexHash: "0".repeat(64) })),
    TypeError,
  );
  const yamlText = `one: &a {kind: service}\ntwo: &b [${Array(20).fill("*a").join(",")} ]\nthree: [${Array(20).fill("*b").join(",")} ]\n`;
  assert.equal(
    (await inspect(input([source("vendor", "fresh", yamlText)]))).canPublish,
    false,
  );
  for (const chunk of build.output.filter((entry) => entry.type === "chunk"))
    for (const module of Object.keys(chunk.modules)) {
      // DG-103: only release sources (catalog vendor/parts/hierarchy, starters) are content.
      const authored = module
        .split("?")[0]
        .match(/\/((?:catalog|workspace)\/.+\.yaml)$/);
      if (authored)
        assert.ok(
          releaseSourcePath(authored[1]),
          `${authored[1]} is not release content`,
        );
      assert.doesNotMatch(module, /__fixtures__/);
    }
});

test("private catalog candidate validates against registered related pins without self-dependency", async () => {
  const value = input([source("vendor", "aws", vendorText)], []);
  value.registrationSnapshot.slots.push(
    { descriptor: descriptor("parts", "fresh"), documentId: "shared-parts" },
    { descriptor: descriptor("vendor", "fresh"), documentId: null },
  );
  value.candidate = {
    documentId: "private-copy",
    targetDocumentId: "shared-parts",
    descriptor: descriptor("parts", "fresh"),
    yamlText: goodPart,
    contentHash: hashContent(goodPart),
  };
  const result = await inspect(value);
  assert.equal(result.canPublish, true, JSON.stringify(result.diagnostics));
  assert.equal(result.validationOnly, true);
  assert.deepEqual(result.dependencyEntries, []);
  assert.deepEqual(result.resolved, []);
  assert.equal(result.sourceManifest.candidate.documentId, "private-copy");
  assert.equal(
    result.sourceManifest.sources.some(
      (pin) => pin.documentId === "private-copy",
    ),
    false,
  );
  const collision = structuredClone(value);
  collision.candidate.descriptor = descriptor("parts", "aws");
  collision.registrationSnapshot.slots.find(
    (slot) =>
      slot.descriptor.role === "parts" && slot.descriptor.vendor === "aws",
  ).documentId = "shared-parts-aws";
  collision.candidate.targetDocumentId = "shared-parts-aws";
  collision.candidate.yamlText = "lambda: {icon: aws/lambda}\n";
  collision.candidate.contentHash = hashContent(collision.candidate.yamlText);
  assert.equal((await inspect(collision)).canPublish, false);
  await assert.rejects(
    inspect({
      ...value,
      candidate: { ...value.candidate, targetDocumentId: "wrong-target" },
    }),
    TypeError,
  );
});

test("new catalog candidate uses explicit absent slot and no fictional identity", async () => {
  const candidate = {
    documentId: null,
    targetDocumentId: null,
    descriptor: descriptor("vendor", "fresh"),
    yamlText: "new: {kind: service}\n",
    contentHash: hashContent("new: {kind: service}\n"),
  };
  const value = input([], []);
  value.registrationSnapshot.slots.push(
    { descriptor: descriptor("vendor", "fresh"), documentId: null },
    { descriptor: descriptor("parts", "fresh"), documentId: null },
  );
  value.candidate = candidate;
  const result = await inspect(value);
  assert.equal(result.canPublish, true);
  assert.equal(result.sourceManifest.candidate.documentId, null);
  assert.equal(
    result.sourceManifest.candidate.contentHash,
    candidate.contentHash,
  );
  assert.deepEqual(result.sourceManifest.sources, []);
  const unknown = structuredClone(value);
  unknown.registrationSnapshot.slots =
    unknown.registrationSnapshot.slots.filter(
      (slot) => slot.descriptor.vendor !== "fresh",
    );
  await assert.rejects(inspect(unknown), TypeError);
  const contextMissing = input([], []);
  contextMissing.registrationSnapshot.slots =
    contextMissing.registrationSnapshot.slots.filter(
      (slot) => slot.descriptor.vendor !== "aws",
    );
  contextMissing.registrationSnapshot.slots.push(
    { descriptor: descriptor("parts", "fresh"), documentId: null },
    { descriptor: descriptor("vendor", "fresh"), documentId: null },
  );
  contextMissing.candidate = {
    ...candidate,
    descriptor: descriptor("parts", "fresh"),
    yamlText: goodPart,
    contentHash: hashContent(goodPart),
  };
  assert.equal((await inspect(contextMissing)).canPublish, false);
});

test("compiler preserves distinct historical registry provenance in one exact catalog closure", async () => {
  const sourcePins = [
    source("vendor", "aws", vendorText),
    source("parts", "fresh", goodPart),
  ];
  const old = await inspect(input(sourcePins, ["catalog/aws/lambda"]));
  const newer = await inspect(
    input(sourcePins, ["catalog/fresh/preset"], {
      iconIndex: {
        ...iconIndex,
        "aws/added": {
          path: "/icons/aws/added.svg",
          label: "Added",
          pack: "aws",
        },
      },
      iconNames: [...iconNames, "aws/added"],
    }),
  );
  assert.equal(old.valid, true);
  assert.equal(newer.valid, true);
  const dependencies = [
    ...old.dependencyEntries,
    ...newer.dependencyEntries.filter(
      (entry) => entry.reference === "catalog/fresh/preset",
    ),
  ];
  assert.equal(
    new Set(dependencies.map((entry) => entry.iconIndexHash)).size,
    2,
  );
  const result = await content.inspectContent({
    yamlText:
      'diagram: "1"\nnodes: [{id: a, ref: catalog/aws/lambda}, {id: b, ref: catalog/fresh/preset}]\n',
    dependencies,
  });
  assert.equal(result.canPublish, true, JSON.stringify(result.issues));
  assert.deepEqual(
    result.dependencyManifest.entries
      .map((entry) => entry.iconIndexHash)
      .sort(),
    dependencies.map((entry) => entry.iconIndexHash).sort(),
  );
});

test("DG-280: independent entries keep the folder-file publication each was resolved with", async () => {
  // An administrator's catalog edit publishes the folder file (hierarchy) again: a part resolved
  // before it (a linked component's) and one resolved after it (the new diagram's) meet in one
  // compile, each with its own pin. Neither is re-resolved, so each keeps its exact metadata.
  const parts =
    "preset:\n  icon: aws/lambda\n  name: Cross-vendor\nother:\n  icon: lucide/box\n  name: Unrelated\n";
  const pinned = (revisionId) => [
    source("vendor", "aws", vendorText),
    source("parts", "fresh", parts),
    source("hierarchy", null, hierarchy, { revisionId }),
  ];
  const before = await inspect(input(pinned("r1"), ["catalog/fresh/preset"]));
  const after = await inspect(input(pinned("r2"), ["catalog/fresh/other"]));
  assert.equal(before.valid, true, JSON.stringify(before.diagnostics));
  assert.equal(after.valid, true, JSON.stringify(after.diagnostics));
  const references = (result) =>
    result.dependencyEntries.map((entry) => entry.reference);
  // Independent closures: the unrelated part shares no entry with the other part's closure.
  assert.equal(
    references(before).filter((r) => references(after).includes(r)).length,
    0,
    `${references(before)} / ${references(after)}`,
  );
  const dependencies = [
    ...before.dependencyEntries,
    ...after.dependencyEntries,
  ];
  const hierarchyPins = dependencies.map(
    (entry) =>
      entry.sourcePins.find((pin) => pin.role === "hierarchy")?.revisionId,
  );
  assert.deepEqual([...new Set(hierarchyPins)].sort(), ["r1", "r2"]);
  const result = await content.inspectContent({
    yamlText:
      'diagram: "1"\nnodes: [{id: a, ref: catalog/fresh/preset}, {id: b, ref: catalog/fresh/other}]\n',
    dependencies,
  });
  assert.equal(result.canPublish, true, JSON.stringify(result.issues));
  // The manifest keeps every entry's own pins, unchanged.
  assert.deepEqual(
    Object.fromEntries(
      result.dependencyManifest.entries.map((entry) => [
        entry.reference,
        entry.sourcePins,
      ]),
    ),
    Object.fromEntries(
      dependencies.map((entry) => [entry.reference, entry.sourcePins]),
    ),
  );
  // A part and the icon entry that supplies it must still agree: one closure, one publication.
  const split = [
    ...before.dependencyEntries.filter((entry) => entry.catalogEntry.part),
    ...(
      await inspect(input(pinned("r2"), ["catalog/fresh/preset"]))
    ).dependencyEntries.filter((entry) => !entry.catalogEntry.part),
  ];
  await assert.rejects(
    content.inspectContent({
      yamlText: 'diagram: "1"\nnodes: [{id: a, ref: catalog/fresh/preset}]\n',
      dependencies: split,
    }),
    /disagree on an immutable source pin/,
  );
  // One catalog file is one slot: the same document may not stand for two slots.
  const moved = structuredClone(dependencies);
  const pin = moved
    .find((entry) => entry.reference === "catalog/fresh/other")
    .sourcePins.find((p) => p.role === "hierarchy");
  pin.role = "vendor";
  pin.vendor = "gcp";
  await assert.rejects(
    content.inspectContent({ yamlText: 'diagram: "1"', dependencies: moved }),
    /disagree on an immutable source pin/,
  );
});

test("DG-280: catalogPinsProblem lets entries keep their own pins and refuses real disagreement", async () => {
  // The one rule addManifest, the policy's closure traversal and a save's inspection apply.
  const { catalogPinsProblem } =
    await import("../../server/managed/catalog-snapshot.mjs");
  const hash = (n) => `sha256:${String(n).repeat(64)}`;
  const folders = (revisionId, publicationId, contentHash = hash(1)) => ({
    role: "hierarchy",
    vendor: null,
    documentId: "folders",
    revisionId,
    contentHash,
    authority: {
      type: "publication",
      publicationId,
      targetDocumentId: "folders",
    },
  });
  const entry = (name, icon, ...sources) => ({
    reference: `catalog/${name}`,
    catalogEntry: { name, icon },
    sources,
  });
  // Two independent entries on two publications of the folder file: accepted.
  assert.equal(
    catalogPinsProblem([
      entry("quark/a", "quark/a", folders("r1", "p1")),
      entry("azure/b", "azure/b", folders("r2", "p2")),
    ]),
    null,
  );
  // An entry and its icon supplier (also through a second level) must agree.
  for (const chain of [
    [
      entry("fresh/part", "quark/a", folders("r1", "p1")),
      entry("quark/a", "quark/a", folders("r2", "p2")),
    ],
    [
      entry("fresh/part", "fresh/middle", folders("r1", "p1")),
      entry("fresh/middle", "quark/a"),
      entry("quark/a", "quark/a", folders("r2", "p2")),
    ],
  ])
    assert.equal(
      catalogPinsProblem(chain)?.reference,
      "catalog/fresh/part",
      JSON.stringify(chain),
    );
  // One revision is pinned one way: same revision, another hash, refused.
  assert.ok(
    catalogPinsProblem([
      entry("quark/a", "quark/a", folders("r1", "p1")),
      entry("azure/b", "azure/b", folders("r1", "p1", hash(2))),
    ]),
  );
  // One document fills one slot.
  assert.ok(
    catalogPinsProblem([
      entry("quark/a", "quark/a", folders("r1", "p1")),
      entry("azure/b", "azure/b", {
        ...folders("r2", "p2"),
        role: "vendor",
        vendor: "azure",
      }),
    ]),
  );
});

test("compiler rejects incomplete or conflicting source-aware catalog closure", async () => {
  const result = await inspect(
    input(
      [source("vendor", "aws", vendorText), source("parts", "fresh", goodPart)],
      ["catalog/fresh/preset"],
    ),
  );
  const dependencies = result.dependencyEntries;
  await assert.rejects(
    content.inspectContent({
      yamlText: 'diagram: "1"',
      dependencies: dependencies.filter((item) => item.catalogEntry.part),
    }),
    /complete icon-entry/,
  );
  const conflict = structuredClone(dependencies);
  conflict.find((item) => !item.catalogEntry.part).sourcePins[0].revisionId =
    "different-revision";
  await assert.rejects(
    content.inspectContent({
      yamlText: 'diagram: "1"',
      dependencies: conflict,
    }),
    /disagree/,
  );
  const artifact = structuredClone(dependencies);
  artifact[0].iconIndexHash = "invalid-artifact";
  await assert.rejects(
    content.inspectContent({
      yamlText: 'diagram: "1"',
      dependencies: artifact,
    }),
    /exact metadata\/artifact hashes/,
  );
  const value = input(
    [source("parts", "fresh", goodPart), source("vendor", "aws", vendorText)],
    ["catalog/fresh/preset"],
  );
  const reordered = structuredClone(value);
  reordered.sources.reverse();
  reordered.registrationSnapshot.slots.reverse();
  assert.deepEqual(await inspect(reordered), await inspect(value));
});

test("compiler rejects mixed private publications for one registered catalog slot", async () => {
  async function publicationSet(documentId, revisionId, publicationId, kind) {
    const vendor = source("vendor", "aws", `lambda: {kind: ${kind}}\n`, {
      documentId,
      revisionId,
      authority: {
        type: "publication",
        publicationId,
        targetDocumentId: "shared-aws",
      },
    });
    const value = input(
      [vendor, source("parts", "fresh", goodPart)],
      ["catalog/fresh/preset"],
    );
    value.registrationSnapshot.slots.find(
      (slot) =>
        slot.descriptor.role === "vendor" && slot.descriptor.vendor === "aws",
    ).documentId = "shared-aws";
    const inspected = await inspect(value);
    assert.equal(inspected.canPublish, true);
    return inspected.dependencyEntries;
  }
  const first = await publicationSet(
    "private-vendor-one",
    "r1",
    "pub-one",
    "datastore",
  );
  const second = await publicationSet(
    "private-vendor-two",
    "r2",
    "pub-two",
    "actor",
  );
  const yamlText =
    'diagram: "1"\nnodes: [{id: p, ref: catalog/fresh/preset}]\n';
  for (const [dependencies, kind] of [
    [first, "arch/datastore"],
    [second, "arch/actor"],
  ]) {
    const compiled = await content.inspectContent({ yamlText, dependencies });
    assert.equal(compiled.canPublish, true);
    assert.equal(compiled.spec.nodes[0].type, kind);
    // Both catalog entries carry the same source tuple: repeated closure pins are valid.
    const vendorPins = dependencies.map((entry) =>
      entry.sourcePins.find((pin) => pin.role === "vendor"),
    );
    assert.deepEqual(vendorPins[0], vendorPins[1]);
  }
  const mixed = [
    first.find((entry) => entry.catalogEntry.part),
    second.find((entry) => !entry.catalogEntry.part),
  ];
  await assert.rejects(
    content.inspectContent({ yamlText, dependencies: mixed }),
    /disagree on an immutable source pin/,
  );
  const changedTarget = structuredClone(first);
  const iconPin = changedTarget
    .find((entry) => !entry.catalogEntry.part)
    .sourcePins.find((pin) => pin.role === "vendor");
  iconPin.documentId = "different-owning-document";
  iconPin.authority.targetDocumentId = "different-target";
  await assert.rejects(
    content.inspectContent({ yamlText, dependencies: changedTarget }),
    /disagree on an immutable source pin/,
  );
});

const enumerationBudget = () => ({
  sourceBytes: 16777216,
  parseNodes: 50000,
  normalizedEntries: 10000,
  work: 200000,
  outputBytes: 12000000,
});
const artifactHash = () =>
  hashMetadata({
    index: iconIndex,
    names: [...iconNames].sort(),
  });
const enumeration = (sources = [], namespace = "aws", extra = {}) => {
  const { requestedReferences: unused, ...snapshot } = input(sources, [], {});
  void unused;
  return {
    namespace,
    ...snapshot,
    iconIndexHash: artifactHash(),
    afterReference: null,
    limit: 1,
    budget: enumerationBudget(),
    ...extra,
  };
};
test("namespace enumeration shares exact resolve/hierarchy/legacy/implicit-icon pins with full trusted artifact", async () => {
  const sources = [
    source("vendor", "aws", vendorText),
    source("parts", "fresh", goodPart),
    source("hierarchy", null, hierarchy),
  ];
  const page = await adapter.enumerateCatalogNamespace(
    enumeration(sources, "fresh"),
  );
  assert.equal(page.status, "ready");
  assert.equal(page.items.length, 1);
  assert.equal(
    page.items[0].canonicalReference,
    "catalog/fresh/products/preset",
  );
  assert.deepEqual(page.items[0].legacyReferences, ["catalog/fresh/preset"]);
  assert.equal(page.items[0].iconIndexHash, artifactHash());
  assert.equal(page.items[0].selectionContext.length, 3);
  const resolved = await inspect(input(sources, ["catalog/fresh/preset"]));
  assert.equal(page.items[0].metadataHash, resolved.resolved[0].metadataHash);
  assert.deepEqual(page.items[0].sourcePins, resolved.resolved[0].sourcePins);
  assert.equal(Object.hasOwn(page.items[0].catalogEntry, "iconPath"), false);
  assert.equal(page.exhausted, true);
});
test("unknown cross-vendor context never returns a ready partial page or false absence", async () => {
  const sourceParts = source("parts", "fresh", goodPart),
    slots = [
      descriptor("hierarchy"),
      descriptor("vendor", "fresh"),
      descriptor("parts", "fresh"),
    ].map((d) => ({
      descriptor: d,
      documentId: d.role === "parts" ? sourceParts.documentId : null,
    }));
  const page = await adapter.enumerateCatalogNamespace(
    enumeration([sourceParts], "fresh", {
      registrationSnapshot: {
        version: 1,
        complete: true,
        generation: "exact",
        slots,
      },
    }),
  );
  assert.equal(page.status, "needs-context");
  assert.deepEqual(page.requiredDescriptors, [
    descriptor("parts", "aws"),
    descriptor("vendor", "aws"),
  ]);
  assert.equal(Object.hasOwn(page, "items"), false);
  assert.ok(page.consumption.parseNodes > 0);
});
test("enumeration pages have stable canonical order, no legacy duplicate rows and exact consumption across passes", async () => {
  const icons = {
      ...iconIndex,
      "aws/zebra": { path: "/icons/zebra.svg", label: "Zebra", pack: "aws" },
    },
    names = [...iconNames, "aws/zebra"],
    hash = hashMetadata({ index: icons, names: [...names].sort() });
  const first = await adapter.enumerateCatalogNamespace(
    enumeration([], "aws", {
      iconIndex: icons,
      iconNames: names,
      iconIndexHash: hash,
    }),
  );
  assert.equal(first.status, "ready");
  assert.equal(first.exhausted, false);
  assert.equal(first.afterReference, "catalog/aws/lambda");
  const budget = Object.fromEntries(
    Object.entries(enumerationBudget()).map(([k, v]) => [
      k,
      v - first.consumption[k],
    ]),
  );
  const second = await adapter.enumerateCatalogNamespace(
    enumeration([], "aws", {
      iconIndex: icons,
      iconNames: names,
      iconIndexHash: hash,
      afterReference: first.afterReference,
      budget,
    }),
  );
  assert.equal(second.items[0].canonicalReference, "catalog/aws/zebra");
  assert.equal(second.exhausted, true);
  await assert.rejects(
    adapter.enumerateCatalogNamespace(
      enumeration([], "aws", {
        budget: { ...enumerationBudget(), normalizedEntries: 0 },
      }),
    ),
    /capacity/,
  );
});
test("enumeration source/node/work/output/context bounds deny before pretending a complete namespace", async () => {
  const sources = [source("vendor", "aws", vendorText)];
  for (const key of [
    "sourceBytes",
    "parseNodes",
    "normalizedEntries",
    "work",
    "outputBytes",
  ])
    await assert.rejects(
      adapter.enumerateCatalogNamespace(
        enumeration(sources, "aws", {
          budget: { ...enumerationBudget(), [key]: 0 },
        }),
      ),
      /capacity/,
    );
  await assert.rejects(
    adapter.enumerateCatalogNamespace(
      enumeration([
        { ...source("vendor", "aws", "x: valid\n"), yamlText: 'x: "\ud800"\n' },
      ]),
    ),
    /UTF-8/,
  );
  await assert.rejects(
    adapter.enumerateCatalogNamespace(
      enumeration(sources, "aws", { limit: 101 }),
    ),
    /input/,
  );
  await assert.rejects(
    adapter.enumerateCatalogNamespace(
      enumeration(sources, "aws", { iconIndexHash: "a".repeat(64) }),
    ),
    /hash/,
  );
});

test("enumeration rejects eleven complete context sources rather than truncating selectable authority", async () => {
  const icons = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [
      `v${i}/icon`,
      { path: `/icons/v${i}.svg`, label: "Icon", pack: `v${i}` },
    ]),
  );
  const names = Object.keys(icons);
  const sources = [
    source(
      "parts",
      "fresh",
      names.map((name, i) => `part${i}: {icon: ${name}}`).join("\n"),
    ),
    ...names.map((name, i) =>
      source("vendor", `v${i}`, "icon: {name: Icon}\n"),
    ),
  ];
  await assert.rejects(
    adapter.enumerateCatalogNamespace(
      enumeration(sources, "fresh", {
        iconIndex: icons,
        iconNames: names,
        iconIndexHash: hashMetadata({ index: icons, names: [...names].sort() }),
      }),
    ),
    /selectable-source capacity/,
  );
});

const barrier = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
test("enumeration captures every budget field before delayed engine loading", async () => {
  for (const exhausted of [true, false]) {
    const started = barrier(),
      release = barrier();
    const delayed = createCatalogCompatibility({
      loadEngine: async () => {
        started.resolve();
        await release.promise;
        return bareEngine;
      },
    });
    const budget = {
      ...enumerationBudget(),
      normalizedEntries: exhausted ? 0 : 10000,
    };
    const pending = delayed.enumerateCatalogNamespace(
      enumeration([], "aws", { budget }),
    );
    await started.promise;
    for (const key of Object.keys(budget)) budget[key] = exhausted ? NaN : 0;
    budget.normalizedEntries = exhausted ? 10000 : "invalid";
    release.resolve();
    if (exhausted) await assert.rejects(pending, /capacity/);
    else {
      const result = await pending;
      const expected = await adapter.enumerateCatalogNamespace(enumeration());
      assert.equal(result.status, "ready");
      assert.deepEqual(result.consumption, expected.consumption);
    }
  }
});
test("enumeration pre-reserves full-artifact work and actual scoped allocation before real merge", async () => {
  let allocations = [];
  const spy = createCatalogCompatibility({
    loadEngine: () => ({
      ...bareEngine,
      mergeCatalog(input) {
        const result = engine.mergeCatalog(input);
        allocations.push(result.entries.length);
        return result;
      },
    }),
  });
  const names = [
    ...iconNames,
    ...Array.from({ length: 10001 }, (_, i) => `other/icon${i}`),
  ];
  const hash = hashMetadata({ index: iconIndex, names: [...names].sort() });
  const input = enumeration([], "aws", {
    iconNames: names,
    iconIndexHash: hash,
    budget: { ...enumerationBudget(), normalizedEntries: 1 },
  });
  const page = await spy.enumerateCatalogNamespace(input);
  assert.equal(page.status, "ready");
  assert.deepEqual(allocations, [1]);
  assert.equal(page.consumption.normalizedEntries, 1);
  assert.equal(page.iconIndexHash, undefined);
  assert.equal(page.items[0].iconIndexHash, hash);
  assert.ok(page.consumption.work > names.length);
  for (const budget of [
    { ...enumerationBudget(), work: 0 },
    { ...enumerationBudget(), work: names.length },
    { ...enumerationBudget(), work: page.consumption.work - 1 },
    { ...enumerationBudget(), normalizedEntries: 0 },
  ]) {
    allocations = [];
    await assert.rejects(
      spy.enumerateCatalogNamespace({ ...input, budget }),
      /capacity/,
    );
    // Insufficient artifact/normalization work is rejected before allocation.
    if (budget.work <= names.length || budget.normalizedEntries === 0)
      assert.deepEqual(allocations, []);
  }
  const remaining = Object.fromEntries(
    Object.entries(enumerationBudget()).map(([k, v]) => [
      k,
      v - page.consumption[k],
    ]),
  );
  allocations = [];
  await assert.rejects(
    spy.enumerateCatalogNamespace({ ...input, budget: remaining }),
    /capacity/,
  );
  assert.deepEqual(allocations, []);
});
test("whole parts namespace emits reproducible multi-vendor context without invented permanent pins", async () => {
  const icons = {
    ...iconIndex,
    "azure/icon": {
      path: "/icons/azure/icon.svg",
      label: "Azure",
      pack: "azure",
    },
  };
  const names = [...iconNames, "azure/icon"];
  const sources = [
    source(
      "parts",
      "fresh",
      "one: {icon: aws/lambda}\ntwo: {icon: azure/icon}\n",
    ),
    source("vendor", "aws", vendorText),
    source("vendor", "azure", "icon: {name: Azure}\n"),
    source(
      "hierarchy",
      null,
      "version: 1\nfolders: {fresh/products: Products}\nentries: {fresh/one: fresh/products, fresh/two: fresh/products}\n",
    ),
  ];
  const page = await adapter.enumerateCatalogNamespace(
    enumeration(sources, "fresh", {
      iconIndex: icons,
      iconNames: names,
      iconIndexHash: hashMetadata({ index: icons, names: [...names].sort() }),
      limit: 100,
    }),
  );
  assert.equal(page.items.length, 2);
  for (const item of page.items) {
    assert.equal(item.selectionContext.length, 4);
    const resolved = await inspect(
      input(sources, [item.canonicalReference], {
        iconIndex: icons,
        iconNames: names,
      }),
    );
    assert.deepEqual(item.sourcePins, resolved.resolved[0].sourcePins);
    assert.deepEqual(
      resolved.selectionContexts[0].requiredDescriptors
        .map((d) => d.vendor)
        .filter(Boolean),
      ["aws", "aws", "azure", "azure", "fresh", "fresh"],
    );
    assert.equal(item.sourcePins.filter((p) => p.role === "vendor").length, 1);
  }
  await assert.rejects(
    adapter.enumerateCatalogNamespace(
      enumeration(
        [...sources, source("vendor", "unrelated", "entry: {kind: service}\n")],
        "fresh",
        {
          iconIndex: icons,
          iconNames: names,
          iconIndexHash: hashMetadata({
            index: icons,
            names: [...names].sort(),
          }),
        },
      ),
    ),
    /Unrelated/,
  );
});

test("scoped enumeration retains exact lucide implicit-icon metadata and default merge pins", async () => {
  const sources = [source("parts", "fresh", "one: {icon: lucide/box}\n")];
  let allocated;
  const spy = createCatalogCompatibility({
    loadEngine: () => ({
      ...bareEngine,
      mergeCatalog(value) {
        const result = engine.mergeCatalog(value);
        allocated = result.entries;
        return result;
      },
    }),
  });
  const page = await spy.enumerateCatalogNamespace(
    enumeration(sources, "fresh"),
  );
  const resolved = await inspect(input(sources, ["catalog/fresh/one"]));
  assert.equal(page.status, "ready");
  assert.deepEqual(
    page.items[0].catalogEntry,
    Object.fromEntries(
      Object.entries(resolved.resolved[0].catalogEntry).filter(
        ([k]) => k !== "iconPath",
      ),
    ),
  );
  assert.deepEqual(page.items[0].sourcePins, resolved.resolved[0].sourcePins);
  assert.deepEqual(
    allocated.map((e) => e.name),
    ["lucide/box", "fresh/one"],
  );
  assert.ok(allocated.length <= page.consumption.normalizedEntries);
  assert.deepEqual(
    allocated.find((e) => e.name === "lucide/box"),
    engine
      .mergeCatalog({
        index: iconIndex,
        iconNames: new Set(iconNames),
        vendors: {},
        parts: { fresh: sources[0].yamlText },
      })
      .entries.find((e) => e.name === "lucide/box"),
  );
});
test("every originally exhausted budget remains exhausted after caller mutation", async () => {
  for (const key of Object.keys(enumerationBudget())) {
    const release = barrier();
    const delayed = createCatalogCompatibility({
      loadEngine: async () => {
        await release.promise;
        return bareEngine;
      },
    });
    const budget = { ...enumerationBudget(), [key]: 0 };
    const pending = delayed.enumerateCatalogNamespace(
      enumeration([source("vendor", "aws", vendorText)], "aws", { budget }),
    );
    budget[key] = enumerationBudget()[key];
    release.resolve();
    await assert.rejects(pending, /capacity/);
  }
});
test("needs-context passes charge cumulative work and source budgets before retry", async () => {
  const sources = [source("parts", "fresh", goodPart)];
  const request = enumeration(sources, "fresh", {
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "context",
      slots: [
        descriptor("hierarchy"),
        descriptor("vendor", "fresh"),
        descriptor("parts", "fresh"),
      ].map((d) => ({
        descriptor: d,
        documentId: d.role === "parts" ? sources[0].documentId : null,
      })),
    },
  });
  const first = await adapter.enumerateCatalogNamespace(request);
  assert.equal(first.status, "needs-context");
  assert.ok(first.consumption.work > 0);
  const budget = {
    ...enumerationBudget(),
    work: first.consumption.work + 1,
    sourceBytes: first.consumption.sourceBytes,
  };
  const once = await adapter.enumerateCatalogNamespace({ ...request, budget });
  const remaining = Object.fromEntries(
    Object.entries(budget).map(([k, v]) => [k, v - once.consumption[k]]),
  );
  await assert.rejects(
    adapter.enumerateCatalogNamespace({ ...request, budget: remaining }),
    /capacity/,
  );
});

// A complete snapshot establishes absence for every slot the release base touches: release parts
// carry cross-vendor icons, so a vendor named only by a part still needs its slots listed.
const releaseSlots = (registered = {}) => {
  const vendors = new Set([
    ...Object.keys(engine.RELEASE_CATALOG.vendors),
    ...Object.keys(engine.RELEASE_CATALOG.parts),
  ]);
  return [
    { descriptor: descriptor("hierarchy"), documentId: null },
    ...[...vendors].flatMap((vendor) =>
      ["vendor", "parts"].map((role) => ({
        descriptor: descriptor(role, vendor),
        documentId: registered[`${role}:${vendor}`] ?? null,
      })),
    ),
  ];
};

test("DG-103: a release catalog entry resolves as built-in without registration", async () => {
  const releaseAdapter = createCatalogCompatibility({
    loadEngine: () => engine,
  });
  const known = await releaseAdapter.builtInReferences();
  // A base vendor every pack ships (catalog/snowflake.yaml, catalog/parts/snowflake.yaml); the
  // active pack's own vendor is its check's (pack/<id>/checks/managed-catalog.test.mjs).
  assert.ok([...known].some((r) => r.startsWith("catalog/snowflake/")));
  const reference = [...known].find((r) => r.startsWith("catalog/snowflake/"));
  const result = await releaseAdapter.inspectCatalogSources({
    sources: [],
    requestedReferences: [reference],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "g1",
      slots: releaseSlots(),
    },
  });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.equal(result.resolved[0].requestedReference, reference);
  assert.equal(
    result.dependencyEntries.find(
      (d) => d.reference === result.resolved[0].canonicalReference,
    ).provenance,
    "builtin",
  );
  assert.ok(result.resolved[0].catalogEntry.label.length > 0);
});

test("DG-129: a registered part whose icon is in the built-in icon index compiles", async () => {
  // Once every catalog file is a Public/Catalog document, the curated Generic parts are
  // registered (managed-catalog provenance) and still name the icons the release's icon index
  // provides (the active pack's icon set), not an icon entry of the closure.
  const releaseAdapter = createCatalogCompatibility({
    loadEngine: () => engine,
  });
  const reference = "catalog/generic/people/users";
  // DG-347: the release's generic parts, the base file with the active pack's over it.
  const genericParts = (await layeredCatalogTexts()).parts.generic;
  const parts = source("parts", "generic", genericParts);
  const result = await releaseAdapter.inspectCatalogSources({
    sources: [parts],
    requestedReferences: [reference],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "g1",
      slots: (await releaseAdapter.releaseContextDescriptors(["generic"])).map(
        (d) => ({
          descriptor: d,
          documentId:
            d.role === "parts" && d.vendor === "generic"
              ? parts.documentId
              : null,
        }),
      ),
    },
  });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  const dependency = result.dependencyEntries.find(
    (d) => d.reference === reference,
  );
  assert.equal(dependency.provenance, "managed-catalog");
  assert.equal(
    dependency.catalogEntry.icon,
    parseYaml(genericParts).users.icon,
  );
  assert.ok(engine.ICON_NAMES.has(dependency.catalogEntry.icon));
  const compiled = await content.inspectContent({
    yamlText: `diagram: "1"\nnodes: [{id: u, ref: ${reference}}]\n`,
    dependencies: result.dependencyEntries,
  });
  assert.equal(compiled.canPublish, true, JSON.stringify(compiled.issues));
});

test("all connection kinds discover and compile immutable protocol catalog snapshots", async () => {
  const references = [
    "catalog/generic/protocols/web/https",
    "catalog/generic/protocols/security/ldap",
    "catalog/generic/protocols/file-transfer/smb",
    "catalog/generic/protocols/data-access/odbc",
    "catalog/generic/protocols/file-transfer/ftp",
  ];
  const releaseAdapter = createCatalogCompatibility({
    loadEngine: () => engine,
  });
  const slots = await releaseAdapter.releaseContextDescriptors(["generic"]);
  // The generic parts' icon vendors (the active pack's icon set; lucide never has a slot).
  const iconVendors = new Set(
    Object.values(parseYaml((await layeredCatalogTexts()).parts.generic))
      .map((part) => part?.icon?.split("/")[0])
      .filter(
        (vendor) => vendor && vendor !== "lucide" && vendor !== "generic",
      ),
  );
  for (const vendor of ["generic", ...iconVendors])
    for (const role of ["vendor", "parts"])
      assert.ok(
        slots.some((slot) => slot.vendor === vendor && slot.role === role),
        `${vendor} ${role} must be captured for persistence`,
      );
  const resolved = await releaseAdapter.inspectCatalogSources({
    sources: [],
    requestedReferences: references,
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "protocol-snapshot",
      slots: slots.map((descriptor) => ({ descriptor, documentId: null })),
    },
  });
  assert.equal(resolved.valid, true, JSON.stringify(resolved.diagnostics));
  for (const kind of ["architecture", "sequence"]) {
    const yamlText =
      kind === "architecture"
        ? `diagram: "1"\nnodes: [{id: a}, {id: b}]\nflows:\n${references.map((ref, i) => `  - a -> b: {label: Exchange ${i}, protocolRef: ${ref}${i === 0 ? ", protocol: HTTPS 443, secure: tls" : ""}}`).join("\n")}\n`
        : `diagram: "2"\nkind: sequence\nparticipants: [{id: a}, {id: b}]\nmessages:\n${references.map((ref, i) => `  - a -> b: {label: Exchange ${i}, protocolRef: ${ref}${i === 0 ? ", protocol: HTTPS 443" : ""}}`).join("\n")}\n`;
    assert.deepEqual(
      await content.catalogReferencesOf(yamlText),
      [...references].sort(),
    );
    const compiled = await content.inspectContent({
      yamlText,
      dependencies: resolved.dependencyEntries,
    });
    assert.equal(compiled.canPublish, true, JSON.stringify(compiled.issues));
    assert.equal(compiled.spec.edges.length, 5);
    for (const [i, edge] of compiled.spec.edges.entries()) {
      const entry = resolved.dependencyEntries.find(
        (e) => e.reference === references[i],
      ).catalogEntry;
      assert.equal(edge.data.protocolRef, references[i]);
      assert.deepEqual(edge.data.protocolCatalog, entry);
      assert.equal(edge.data.protocol, i === 0 ? "HTTPS 443" : entry.label);
    }
    const missing = await content.inspectContent({
      yamlText,
      dependencies: [],
    });
    assert.equal(missing.canPublish, false);
    assert.equal(
      missing.issues.filter((issue) => issue.code === "ref-missing").length,
      5,
    );
    assert.equal(
      missing.issues.some((issue) => issue.code === "unknown-prop"),
      false,
    );
    // A historical source can disagree with today's catalog and must still render its pin.
    const historical = structuredClone(resolved.dependencyEntries);
    historical.find((e) => e.reference === references[1]).catalogEntry.label =
      "Historical LDAP identity";
    for (const entry of historical)
      entry.metadataHash = hashMetadata(entry.catalogEntry);
    const old = await content.inspectContent({
      yamlText,
      dependencies: historical,
    });
    assert.equal(old.canPublish, true, JSON.stringify(old.issues));
    assert.equal(old.spec.edges[1].data.protocol, "Historical LDAP identity");
    assert.equal(
      old.spec.edges[1].data.protocolCatalog.label,
      "Historical LDAP identity",
    );
    const restricted = historical.find((e) => e.reference === references[1]);
    restricted.catalogEntry.usableIn = [
      kind === "architecture" ? "sequence" : "architecture",
    ];
    restricted.metadataHash = hashMetadata(restricted.catalogEntry);
    const compatible = await content.inspectContent({
      yamlText,
      dependencies: historical,
    });
    assert.equal(
      compatible.canPublish,
      true,
      "node placement restrictions do not restrict protocol connections",
    );
    restricted.catalogEntry.tags = restricted.catalogEntry.tags.filter(
      (tag) => tag !== "protocol",
    );
    restricted.metadataHash = hashMetadata(restricted.catalogEntry);
    const untagged = await content.inspectContent({
      yamlText,
      dependencies: historical,
    });
    assert.equal(
      untagged.canPublish,
      true,
      "DG-114: any catalog item may name a connection",
    );
    assert.equal(
      untagged.issues.some((issue) => issue.code === "ref-invalid"),
      false,
    );
  }
  for (const { kind, text: yamlText, edges } of protocolConnectionFixtures(
    references[0],
  )) {
    assert.deepEqual(
      await content.catalogReferencesOf(yamlText),
      [references[0]],
      kind,
    );
    const snapshots = structuredClone(resolved.dependencyEntries);
    const pinned = snapshots.find((entry) => entry.reference === references[0]);
    pinned.catalogEntry.label = "Historically pinned HTTPS";
    pinned.catalogEntry.description = "Immutable protocol details";
    pinned.catalogEntry.usableIn = ["architecture"];
    pinned.metadataHash = hashMetadata(pinned.catalogEntry);
    const compiled = await content.inspectContent({
      yamlText,
      dependencies: snapshots,
    });
    assert.equal(
      compiled.canPublish,
      true,
      `${kind}: ${JSON.stringify(compiled.issues)}`,
    );
    assert.equal(compiled.spec.edges.length, edges, kind);
    for (const edge of compiled.spec.edges) {
      assert.equal(edge.data.protocolRef, references[0], kind);
      assert.equal(edge.data.protocol, "HTTPS 443", kind);
      assert.equal(
        kind === "sequence" ? edge.data.security : edge.data.secure,
        "tls",
        kind,
      );
      assert.deepEqual(edge.data.protocolCatalog, pinned.catalogEntry, kind);
    }
    const missing = await content.inspectContent({
      yamlText,
      dependencies: [],
    });
    assert.equal(missing.canPublish, false, kind);
    assert.ok(
      missing.issues.some((issue) => issue.code === "ref-missing"),
      kind,
    );
    assert.equal(
      missing.issues.some((issue) => issue.code === "unknown-prop"),
      false,
      kind,
    );
  }
});

test("DG-103: builtin parts may use indexed artwork without a catalog-entry default", async () => {
  const releaseAdapter = createCatalogCompatibility({
    loadEngine: () => engine,
  });
  // A base part; the active pack's own artwork parts are its check's.
  for (const reference of ["catalog/generic/analytics/ml-model"]) {
    const slots = await releaseAdapter.releaseContextDescriptors([
      reference.split("/")[1],
    ]);
    const resolved = await releaseAdapter.inspectCatalogSources({
      sources: [],
      requestedReferences: [reference],
      registrationSnapshot: {
        version: 1,
        complete: true,
        generation: "g-builtin-icon",
        slots: slots.map((descriptor) => ({ descriptor, documentId: null })),
      },
    });
    assert.equal(resolved.valid, true, JSON.stringify(resolved.diagnostics));
    const inspection = await content.inspectContent({
      kind: "diagram",
      yamlText: `diagram: "1"\ntitle: Icon closure\nnodes:\n  - id: test\n    ref: ${reference}\n`,
      dependencies: resolved.dependencyEntries,
    });
    assert.equal(
      inspection.canPublish,
      true,
      JSON.stringify(inspection.issues),
    );

    if (reference.endsWith("ml-model")) {
      const missingCatalogDefault = structuredClone(resolved.dependencyEntries);
      const part = missingCatalogDefault.find(
        (entry) => entry.catalogEntry.part,
      );
      assert.ok(engine.ICON_NAMES.has("aws/lambda"));
      part.catalogEntry.icon = "aws/lambda";
      part.metadataHash = hashMetadata(part.catalogEntry);
      await assert.rejects(
        content.inspectContent({
          kind: "diagram",
          yamlText: `diagram: "1"\ntitle: Icon closure\nnodes:\n  - id: test\n    ref: ${reference}\n`,
          dependencies: missingCatalogDefault,
        }),
        /complete icon-entry/,
      );
    }
  }
});

test("DG-103: an unknown name still misses, and a registered vendor slot shadows the release base", async () => {
  const releaseAdapter = createCatalogCompatibility({
    loadEngine: () => engine,
  });
  const missing = await releaseAdapter.inspectCatalogSources({
    sources: [],
    requestedReferences: ["catalog/snowflake/no-such-entry-dg103"],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "g2",
      slots: releaseSlots(),
    },
  });
  assert.equal(missing.valid, false);
  assert.ok(
    missing.diagnostics.some((d) => d.code === "catalog-reference-missing"),
  );
  const reference = [...(await releaseAdapter.builtInReferences())].find((r) =>
    r.startsWith("catalog/snowflake/"),
  );
  const shadowed = await releaseAdapter.inspectCatalogSources({
    sources: [],
    requestedReferences: [reference],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "g3",
      slots: releaseSlots({
        "vendor:snowflake": "registered-snowflake-vendor",
      }),
    },
  });
  assert.equal(shadowed.valid, false);
  assert.ok(
    shadowed.diagnostics.some((d) => d.code === "catalog-source-unavailable"),
  );
});

test("DG-103: releaseContextDescriptors cover the hierarchy and the requested vendors plus their icon vendors, never lucide", async () => {
  const releaseAdapter = createCatalogCompatibility({
    loadEngine: () => engine,
  });
  const descriptors = await releaseAdapter.releaseContextDescriptors([
    "snowflake",
  ]);
  const keys = descriptors.map((d) => `${d.role}:${d.vendor ?? ""}`);
  assert.ok(keys.length > 0 && keys.length <= 192, String(keys.length));
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("hierarchy:"));
  assert.ok(
    keys.includes("vendor:snowflake") && keys.includes("parts:snowflake"),
  );
  assert.ok(!keys.some((k) => k.endsWith(":lucide")));
  assert.deepEqual(
    descriptors.map((d) => d.format),
    descriptors.map(() => "atlas-catalog-v1"),
  );
  // A snapshot built only from these descriptors (nothing registered) resolves a real reference.
  const reference = [...(await releaseAdapter.builtInReferences())].find((r) =>
    r.startsWith("catalog/snowflake/"),
  );
  const result = await releaseAdapter.inspectCatalogSources({
    sources: [],
    requestedReferences: [reference],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "g-ctx",
      slots: descriptors.map((descriptor) => ({
        descriptor,
        documentId: null,
      })),
    },
  });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
});

test("DG-108: an injected catalog provider is the built-in base, memoised per catalog version", async () => {
  const release = engine.RELEASE_CATALOG;
  const part = (slug) =>
    `${slug}:\n  name: New part\n  icon: lucide/box\n  kind: service\n  curated: true\n`;
  let current = null;
  let reads = 0;
  const adapterWith = createCatalogCompatibility({
    loadEngine: () => engine,
    currentCatalog: async () => {
      reads++;
      return current;
    },
  });
  // No database catalog yet: the engine's release catalog is the base.
  const fallback = await adapterWith.builtInReferences();
  assert.ok(!fallback.has("catalog/acme/new-part"));
  assert.ok(
    [...fallback].some((name) => name.startsWith("catalog/snowflake/")),
  );
  assert.equal(await adapterWith.builtInReferences(), fallback);
  // The database catalog replaces it; a new version is derived afresh, the same version is not.
  current = {
    version: "5",
    vendors: { ...release.vendors },
    parts: { ...release.parts, acme: part("new-part") },
    hierarchy: release.hierarchy,
  };
  const v5 = await adapterWith.builtInReferences();
  assert.ok(v5.has("catalog/acme/new-part"));
  assert.equal(await adapterWith.builtInReferences(), v5);
  const slots = await adapterWith.releaseContextDescriptors(["acme"]);
  assert.ok(
    slots.some((slot) => slot.role === "parts" && slot.vendor === "acme"),
  );
  current = { ...current, version: "6", parts: { ...release.parts } };
  const v6 = await adapterWith.builtInReferences();
  assert.ok(!v6.has("catalog/acme/new-part"));
  assert.ok(reads >= 6);
  // A part of the database catalog resolves as built-in in an inspection.
  current = { ...current, version: "7", parts: { acme: part("new-part") } };
  const result = await adapterWith.inspectCatalogSources({
    sources: [],
    requestedReferences: ["catalog/acme/new-part"],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "g1",
      slots: [
        { descriptor: descriptor("hierarchy"), documentId: null },
        { descriptor: descriptor("vendor", "acme"), documentId: null },
        { descriptor: descriptor("parts", "acme"), documentId: null },
      ],
    },
  });
  assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
  assert.throws(
    () => createCatalogCompatibility({ currentCatalog: "x" }),
    TypeError,
  );
});
