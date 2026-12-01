// DG-443: the snapshot comparison, the raw parseDocument readers (component edit, catalog
// namespace enumeration, the curated catalog merge, the design kinds' parser, the profile
// descriptor) and the profile readers (save's read-only key check, the target kind checks) hold
// stored text to the YAML write bounds of its kind before any parser reads it. Each case is an
// input the parser on that path accepts (a %YAML 1.1 directive, 5,001 keys in one mapping, an
// alias in catalog text) but a write since DG-64 refuses, plus a control that still reads.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Composer } from "yaml";
import { pathToFileURL } from "node:url";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { compareExactTexts } from "../../server/managed/snapshot-assembly.mjs";
import { editComponentLink } from "../../server/managed/component-edit.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { hashContent } from "../../server/managed/content-compatibility.mjs";
import {
  curationRules,
  mergeCuratedGeneric,
} from "../../server/managed/curated-generic-catalog.mjs";
import {
  declaredThemeName,
  newThemeText,
  parseTheme,
} from "../../server/managed/theme.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";
import { planProfileSave } from "../../server/managed/profile-save.mjs";
import {
  frontMatterKind,
  yamlKindOf,
} from "../../server/managed/profile-checks.mjs";
import { seedCatalogIfEmpty } from "../../server/managed/hosted-catalog-seed.mjs";
import { hostedCatalogRepositories } from "../../server/managed/repositories/hosted-catalog.mjs";
import {
  mergeOfficialCollectionHierarchy,
  mergeOfficialCollectionParts,
  officialCollection,
} from "../../server/managed/official-catalog-collection.mjs";
import { mergeIllustrationPrimitivesHierarchy } from "../../server/managed/illustration-primitives-catalog.mjs";
import {
  officialGenericIcons,
  replaceGenericIcons,
} from "../../server/managed/official-catalog-icons.mjs";
import {
  YAML_CATALOG_WRITE_LIMITS,
  yamlWriteProblem,
} from "../../server/managed/safe-yaml.mjs";

/** A `%YAML 1.1` directive: the yaml library reads it; every write refuses it (`schema`). */
const V11 = "%YAML 1.1\n---\n";
/** One flow mapping of `n` keys, past the key-comparison bound from 5,001 (`keyComparisons`). */
const flowKeys = (n) =>
  `{${Array.from({ length: n }, (_, i) => `k${i}: 0`).join(", ")}}`;
const code = (expected) => (error) => error?.code === expected;

test("DG-443: the snapshot comparison reads a text past a write bound as unreadable, not parsed", () => {
  for (const kind of [undefined, "diagram", "catalog-entry"]) {
    const over = compareExactTexts({
      before: `${V11}a: 1\n`,
      after: `${V11}a: 2\n`,
      kind,
    });
    assert.equal(over.semanticStatus, "unavailable", String(kind));
    assert.deepEqual(over.changes, [
      { kind: "metadata", path: "$", change: "changed" },
    ]);
    assert.match(over.exactYamlDiff, /^-a: 1$/m);
    // Only one side past a bound is enough.
    const one = compareExactTexts({
      before: "a: 1\n",
      after: `a: 2\nb: ${flowKeys(5001)}\n`,
      kind,
    });
    assert.equal(one.semanticStatus, "unavailable", String(kind));
    assert.deepEqual(one.changes, [
      { kind: "metadata", path: "$", change: "changed" },
    ]);
    // Control: the same edit within the bounds is compared structurally.
    const control = compareExactTexts({
      before: "a: 1\n",
      after: "a: 2\n",
      kind,
    });
    assert.equal(control.semanticStatus, "available");
    assert.deepEqual(control.changes, [
      { kind: "property", path: "$.a", change: "changed" },
    ]);
  }
  // A bound the read budget shares (flow nesting) is still the budget's refusal.
  assert.throws(
    () =>
      compareExactTexts({
        before: "a: 1\n",
        after: `a: ${"[".repeat(49)}1${"]".repeat(49)}\n`,
        kind: "diagram",
      }),
    code("read-budget-exceeded"),
  );
});

test("DG-443: a component link refuses a stored diagram past a write bound before parsing it", () => {
  const diagram = "nodes:\n  - id: a\n";
  for (const yaml of [
    `${V11}${diagram}`,
    `${diagram}extra: ${flowKeys(5001)}\n`,
  ])
    assert.throws(
      () => editComponentLink(yaml, "ws/components/Selected"),
      code("invalid-input"),
    );
  // Control.
  const linked = editComponentLink(diagram, "ws/components/Selected");
  assert.match(linked, /ref: "ws\/components\/Selected"/);
});

/** A catalog adapter whose engine is never needed before the sources are read. */
function enumerationInput(yamlText) {
  const descriptor = (role, vendor = null) => ({
    format: "atlas-catalog-v1",
    role,
    vendor,
  });
  const source = {
    documentId: "vendor-acme",
    revisionId: "r1",
    descriptor: descriptor("vendor", "acme"),
    yamlText,
    contentHash: hashContent(yamlText),
  };
  return {
    namespace: "acme",
    sources: [source],
    registrationSnapshot: {
      version: 1,
      complete: true,
      generation: "snapshot-1",
      slots: [
        { descriptor: descriptor("hierarchy"), documentId: null },
        { descriptor: descriptor("vendor", "acme"), documentId: "vendor-acme" },
        { descriptor: descriptor("parts", "acme"), documentId: null },
      ],
    },
    iconIndexHash: `sha256:${"0".repeat(64)}`,
    afterReference: null,
    limit: 1,
  };
}

test("DG-443: namespace enumeration refuses a stored catalog source past a catalog bound before parsing it", async () => {
  const adapter = createCatalogCompatibility({
    loadEngine: () => {
      throw new Error("engine reached");
    },
  });
  const entry = "gateway:\n  name: Gateway\n  icon: lucide/box\n";
  for (const yamlText of [
    // An alias: a catalog source takes none (the parser here would expand it).
    `gateway: &g\n  name: Gateway\n  icon: lucide/box\nproxy: *g\n`,
    `${V11}${entry}`,
  ])
    await assert.rejects(
      adapter.enumerateCatalogNamespace(enumerationInput(yamlText)),
      { name: "TypeError", message: "Invalid catalog source." },
    );
  // Control: a source within the bounds is read and the enumeration goes on to the engine.
  await assert.rejects(
    adapter.enumerateCatalogNamespace(enumerationInput(entry)),
    { message: "engine reached" },
  );
});

test("DG-443: the curated catalog merge refuses stored parts or hierarchy past a catalog bound", () => {
  const rules = curationRules({
    vendor: "generic",
    version: 2,
    idPrefix: "qds-",
    iconSet: "qds",
    retiredFolder: "generic/old",
    baseline: { parts: {}, folders: {}, entries: {} },
  });
  const curated = {
    parts: {},
    hierarchy: { version: 1, folders: {}, entries: {} },
    rules,
  };
  const hierarchy = "version: 1\nfolders: {}\nentries: {}\n";
  for (const texts of [
    // An alias in the stored parts (the merge's own reader would expand it).
    { parts: "a: &n\n  name: A\nb: *n\n", hierarchy },
    { parts: "a:\n  name: A\n", hierarchy: `${V11}${hierarchy}` },
  ])
    assert.throws(
      () => mergeCuratedGeneric(texts, curated),
      code("invalid-input"),
    );
  // Control.
  const merged = mergeCuratedGeneric(
    { parts: "a:\n  name: A\n", hierarchy },
    curated,
  );
  assert.equal(merged.parts, "a:\n  name: A\n");
  assert.match(merged.hierarchy, /genericCuration: 2/);
});

test("DG-443: the design kinds' parser refuses a stored theme past a write bound with the bound's sentence", () => {
  const theme = newThemeText({ name: "ocean", label: "Ocean" });
  for (const text of [`${V11}${theme}`, `${theme}extra: ${flowKeys(5001)}\n`]) {
    const parsed = parseTheme(text);
    assert.equal(parsed.manifest, null);
    assert.equal(parsed.diagnostics.length, 1);
    assert.equal(parsed.diagnostics[0].code, "theme-yaml");
    assert.match(
      parsed.diagnostics[0].message,
      /^This YAML is past a server limit: /,
    );
    assert.equal(declaredThemeName(text), null);
  }
  // Control.
  assert.deepEqual(parseTheme(theme).diagnostics, []);
  assert.equal(declaredThemeName(theme), "ocean");
});

const PROJECT = readFileSync(
  new URL(
    "./fixtures/profile-descriptor/project/02-minimal-valid.yaml",
    import.meta.url,
  ),
  "utf8",
);

test("DG-443: a profile file past a write bound is content-unreadable, never parsed", () => {
  const over = inspectProfileDescriptor("project", `${V11}${PROJECT}`);
  assert.equal(over.valid, false);
  assert.equal(over.profile, null);
  assert.equal(over.diagnostics.length, 1);
  assert.equal(over.diagnostics[0].code, "content-unreadable");
  assert.match(over.diagnostics[0].message, /%YAML 1\.1 directive/);
  // Control.
  const control = inspectProfileDescriptor("project", PROJECT);
  assert.equal(control.valid, true);
  assert.equal(control.profile.name, "Demo");
});

test("DG-443: a profile save reads a head past a write bound as unreadable (its contributors unknown)", async () => {
  const contributors =
    // The date is quoted so the YAML 1.1 schema, too, reads it as text: only the bound refuses the head.
    'contributors:\n  - {subject: 00000002-0000-4000-8000-000000000002, since: "2026-01-01"}\n';
  const text = `${PROJECT}${contributors}`;
  const save = (headText) =>
    planProfileSave(
      {},
      {
        actor: { id: "00000001-0000-4000-8000-000000000001" },
        state: { now: new Date() },
        tenantId: "t",
        document: { kind: "project", folderId: "f" },
        facts: {},
        headText,
        text,
      },
    );
  // The head's contributors cannot be read, so keeping them in the text is a change to them.
  await assert.rejects(save(`${V11}${text}`), code("profile-key-readonly"));
  // Control: the same contributors over a readable head are no change.
  const control = await save(text);
  assert.equal(control.name, "Demo");
  assert.deepEqual(control.diagnostics, []);
});

test("DG-443: the profile target checks give no kind to a text or front matter past a write bound", () => {
  assert.equal(yamlKindOf(`${V11}kind: illustration\n`), null);
  assert.equal(yamlKindOf("kind: illustration\n"), "illustration");
  const front = (yaml) => `---\n${yaml}---\n# Notes\n`;
  assert.equal(
    frontMatterKind(front(`kind: release-notes\nextra: ${flowKeys(5001)}\n`)),
    null,
  );
  assert.equal(
    frontMatterKind(front("kind: release-notes\n")),
    "release-notes",
  );
});

// The catalog check (inspectCatalogSources) and the built-in references read stored catalog
// text with the content engine's parsers; the engine here records every text they are given.
const directory = await mkdtemp(join(tmpdir(), "atlas-stored-yaml-raw-"));
after(() => rm(directory, { recursive: true, force: true }));
await buildManagedEngine({ outDir: directory });
const engine = await import(
  pathToFileURL(join(directory, "content-engine.mjs")).href
);
const parsedTexts = [];
const recordingEngine = {
  ...engine,
  RELEASE_CATALOG: undefined,
  mergeCatalog(input) {
    parsedTexts.push(
      ...Object.values(input.vendors),
      ...Object.values(input.parts),
    );
    return engine.mergeCatalog(input);
  },
  parseCatalogSource(text, label) {
    parsedTexts.push(text);
    return engine.parseCatalogSource(text, label);
  },
};
const ICON_INDEX = {
  "aws/lambda": { path: "/icons/aws/lambda.svg", label: "Lambda", pack: "aws" },
};
const ICON_NAMES = ["aws/lambda", "lucide/box"];
const catalogDescriptor = (role, vendor = null) => ({
  format: "atlas-catalog-v1",
  role,
  vendor,
});
const catalogSource = (role, vendor, yamlText) => ({
  documentId: `${role}-${vendor ?? "hierarchy"}`,
  revisionId: "r1",
  descriptor: catalogDescriptor(role, vendor),
  yamlText,
  contentHash: hashContent(yamlText),
});
/** An inspection of `sources` (each registered in its slot) resolving `references`. */
function catalogInput(sources, references = ["catalog/aws/gateway"]) {
  const slots = [
    catalogDescriptor("hierarchy"),
    catalogDescriptor("vendor", "aws"),
    catalogDescriptor("parts", "aws"),
  ].map((descriptor) => ({
    descriptor,
    documentId:
      sources.find(
        (s) =>
          s.descriptor.role === descriptor.role &&
          s.descriptor.vendor === descriptor.vendor,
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
    iconIndex: ICON_INDEX,
    iconNames: ICON_NAMES,
  };
}
const GATEWAY = "gateway: {name: Gateway, icon: aws/lambda, kind: service}\n";
/** The same entry, past a catalog bound: an alias, which a catalog source never takes. */
const GATEWAY_ALIAS =
  "gateway: &g {name: Gateway, icon: aws/lambda, kind: service}\nproxy: *g\n";
const HIERARCHY = "version: 1\nfolders: {aws/compute: Compute}\nentries: {}\n";
const unreadableOf = (result) =>
  result.diagnostics.filter((d) => d.code === "catalog-yaml-unreadable");

test("DG-443: the catalog check reads a governed source past a catalog bound as unreadable, never parsed", async () => {
  const adapter = createCatalogCompatibility({
    loadEngine: () => recordingEngine,
  });
  parsedTexts.length = 0;
  const over = await adapter.inspectCatalogSources(
    catalogInput([catalogSource("vendor", "aws", GATEWAY_ALIAS)]),
  );
  assert.equal(parsedTexts.includes(GATEWAY_ALIAS), false);
  assert.equal(over.valid, false);
  assert.equal(over.resolved.length, 0);
  const [problem] = unreadableOf(over);
  assert.deepEqual(
    { ...problem, message: undefined },
    {
      severity: "error",
      code: "catalog-yaml-unreadable",
      role: "vendor",
      vendor: "aws",
      skipped: true,
      documentId: "vendor-aws",
      message: undefined,
    },
  );
  assert.match(problem.message, /^catalog\/aws\.yaml: This YAML is past/);
  // A governed hierarchy past a bound is the hierarchy problem an unparseable one is.
  parsedTexts.length = 0;
  const hierarchy = await adapter.inspectCatalogSources(
    catalogInput([
      catalogSource("vendor", "aws", GATEWAY),
      catalogSource("hierarchy", null, `${V11}${HIERARCHY}`),
    ]),
  );
  assert.equal(parsedTexts.includes(`${V11}${HIERARCHY}`), false);
  assert.deepEqual(
    unreadableOf(hierarchy).map(({ role, documentId }) => ({
      role,
      documentId,
    })),
    [{ role: "hierarchy", documentId: "hierarchy-hierarchy" }],
  );
  // Control: the same sources within the bounds are read and resolve.
  parsedTexts.length = 0;
  const control = await adapter.inspectCatalogSources(
    catalogInput([
      catalogSource("vendor", "aws", GATEWAY),
      catalogSource("hierarchy", null, HIERARCHY),
    ]),
  );
  assert.equal(parsedTexts.includes(GATEWAY), true);
  assert.deepEqual(unreadableOf(control), []);
  assert.equal(control.valid, true);
  assert.equal(control.resolved.length, 1);
});

test("DG-443: a hosted base catalog file past a catalog bound is unreadable in the check, never parsed", async () => {
  let current = {
    version: "1",
    vendors: { aws: GATEWAY_ALIAS },
    parts: {},
    hierarchy: `${V11}${HIERARCHY}`,
  };
  const adapter = createCatalogCompatibility({
    loadEngine: () => recordingEngine,
    currentCatalog: () => current,
  });
  parsedTexts.length = 0;
  const over = await adapter.inspectCatalogSources(catalogInput([]));
  assert.equal(parsedTexts.includes(GATEWAY_ALIAS), false);
  assert.equal(parsedTexts.includes(`${V11}${HIERARCHY}`), false);
  assert.equal(over.valid, false);
  assert.deepEqual(
    unreadableOf(over).map(({ role, vendor, skipped }) => ({
      role,
      vendor,
      skipped,
    })),
    [{ role: "vendor", vendor: "aws", skipped: true }],
  );
  // Control: the next catalog version within the bounds is read and resolves.
  current = { ...current, version: "2", vendors: { aws: GATEWAY } };
  current.hierarchy = HIERARCHY;
  parsedTexts.length = 0;
  const control = await adapter.inspectCatalogSources(catalogInput([]));
  assert.equal(parsedTexts.includes(GATEWAY), true);
  assert.deepEqual(unreadableOf(control), []);
  assert.equal(control.valid, true);
});

test("DG-443: a person's own catalog file past a catalog bound adds no built-in references, never parsed", async () => {
  const adapter = createCatalogCompatibility({
    loadEngine: () => recordingEngine,
  });
  const overlay = (key, yamlText) => ({
    key,
    sources: [{ role: "vendor", vendor: "aws", yamlText }],
  });
  parsedTexts.length = 0;
  const over = await adapter.builtInReferences(overlay("over", GATEWAY_ALIAS));
  assert.equal(parsedTexts.includes(GATEWAY_ALIAS), false);
  assert.equal(over.has("catalog/aws/gateway"), false);
  // Control.
  const control = await adapter.builtInReferences(overlay("control", GATEWAY));
  assert.equal(control.has("catalog/aws/gateway"), true);
});

test("DG-443: a person's own parts or hierarchy file past a catalog bound is never parsed for built-in references", async () => {
  const adapter = createCatalogCompatibility({
    loadEngine: () => recordingEngine,
  });
  const overlay = (key, role, yamlText) => ({
    key,
    sources: [{ role, vendor: role === "hierarchy" ? null : "aws", yamlText }],
  });
  const PARTS = "widget: {name: Widget, kind: service}\n";
  const PARTS_ALIAS = "widget: &w {name: Widget, kind: service}\nwidget2: *w\n";
  parsedTexts.length = 0;
  await adapter.builtInReferences(overlay("parts-over", "parts", PARTS_ALIAS));
  await adapter.builtInReferences(
    overlay("hierarchy-over", "hierarchy", `${V11}${HIERARCHY}`),
  );
  assert.equal(parsedTexts.includes(PARTS_ALIAS), false);
  assert.equal(parsedTexts.includes(`${V11}${HIERARCHY}`), false);
  // Control: the same files within the bounds are read.
  parsedTexts.length = 0;
  await adapter.builtInReferences(overlay("parts-control", "parts", PARTS));
  await adapter.builtInReferences(
    overlay("hierarchy-control", "hierarchy", HIERARCHY),
  );
  assert.equal(parsedTexts.includes(PARTS), true);
  assert.equal(parsedTexts.includes(HIERARCHY), true);
});

// The startup seed's corrections read the tenant's stored catalog files. A synthetic release:
// the curated Generic collection (curation version 2), the Illustration Primitives folder and
// an entry upgrade; `retired` is the previous release's layout (the official collection).
const CURATION = {
  vendor: "generic",
  version: 2,
  idPrefix: "qds-",
  iconSet: "qds",
  retiredFolder: "generic/old",
  baseline: { parts: {}, folders: {}, entries: {} },
};
const RELEASE_PARTS =
  "qds-box:\n  name: Box\n  description: A box.\n  tags: [box, shape, generic]\n  kind: service\n  icon: qds/box\n";
const releaseHierarchy = (layout) =>
  `version: 1\n${layout === "curated" ? "genericCuration: 2\n" : ""}roots:\n  - id: illustration-primitives\n    label: Illustration Primitives\n  - id: vendors\n    label: Vendors\n    group: true\nlabels:\n  illustration-primitives: Illustration Primitives\nfolders:\n  generic/${layout === "curated" ? "infra" : "old"}: Infrastructure\nentries:\n  generic/qds-box: generic/${layout === "curated" ? "infra" : "old"}\n`;
const seedRelease = (layout) => ({
  vendors: {
    "illustration-primitives": "square: {name: Square, kind: note}\n",
    acme: "widget:\n  name: Widget\n  kind: service\n",
  },
  parts: { generic: RELEASE_PARTS },
  hierarchy: releaseHierarchy(layout),
  curation: CURATION,
  entryUpgrade: { vendor: "acme", entry: "widget" },
});
const STORED_PARTS =
  "old:\n  name: Old\nqds-box:\n  name: Box\n  icon: generic/box\n";
const STORED_PARTS_ALIAS = `${STORED_PARTS}older: &o {name: Older}\noldest: *o\n`;
const STORED_HIERARCHY =
  "version: 1\nroots:\n  - id: vendors\n    label: Vendors\n    group: true\nlabels:\n  acme: Acme\nfolders: {}\nentries: {}\n";
const STORED_ACME = "gadget:\n  name: Gadget\n  kind: service\n";
const RECEIPTS = {
  icons: "official_icons_v1_at",
  collection: "official_collection_v1_at",
  curated: "curated_generic_v2_at",
  primitives: "illustration_primitives_v1_at",
  entry: "official_cloud_entry_v1_at",
};
const SEED_TENANT = "00000000-0000-4000-8000-000000000443";

/** A tenant seeded before every correction, as rows the repository's statements read. */
function seededTenant(stored) {
  const sources = new Map(
    Object.entries(stored).map(([slot, text]) => [
      slot,
      { revision: `r-${slot}`, source_text: text },
    ]),
  );
  const receipts = {};
  let version = "2";
  const row = (role, vendor) => {
    const found = sources.get(`${role}:${vendor}`);
    return found ? { role, vendor, ...found } : null;
  };
  const tx = {
    canWrite() {
      return true;
    },
    write() {},
    outbox: { enqueue() {} },
    async query(sql, p) {
      if (sql.startsWith("INSERT INTO hosted_catalog_versions"))
        return { rowCount: 0, rows: [] };
      if (sql.startsWith("SELECT version FROM hosted_catalog_versions"))
        return { rows: [{ version }] };
      const receipt = /^SELECT (\w+_at) FROM hosted_catalog_versions/.exec(sql);
      if (receipt)
        return { rows: [{ [receipt[1]]: receipts[receipt[1]] ?? null }] };
      if (sql.startsWith("UPDATE hosted_catalog_versions SET version=")) {
        version = p[1];
        return { rowCount: 1 };
      }
      const stamp = /^UPDATE hosted_catalog_versions SET (\w+_at)=/.exec(sql);
      if (stamp) {
        receipts[stamp[1]] = true;
        return { rowCount: 1 };
      }
      if (sql.includes("OR role='hierarchy'")) {
        const role = sql.includes("(role='parts'") ? "parts" : "vendor";
        return {
          rows: [row(role, p[1]), row("hierarchy", "")].filter(Boolean),
        };
      }
      if (
        sql.startsWith(
          "SELECT revision,source_text FROM hosted_catalog_sources",
        )
      ) {
        const found = sql.includes("role=$2")
          ? row(p[1], p[2])
          : row("parts", p[1]);
        return { rows: found ? [found] : [] };
      }
      if (sql.startsWith("SELECT s.revision,s.source_text")) {
        const found = row("vendor", p[1]);
        return { rows: found ? [{ ...found, converted: false }] : [] };
      }
      if (sql.startsWith("INSERT INTO hosted_catalog_sources")) {
        sources.set(`${p[1]}:${p[2]}`, { revision: p[4], source_text: p[3] });
        return { rowCount: 1 };
      }
      if (sql.startsWith("UPDATE hosted_catalog_sources SET source_text=$2")) {
        sources.set(`parts:${p[3]}`, { revision: p[2], source_text: p[1] });
        return { rowCount: 1 };
      }
      if (sql.startsWith("UPDATE hosted_catalog_sources SET source_text=$3")) {
        sources.set(`vendor:${p[1]}`, { revision: p[3], source_text: p[2] });
        return { rowCount: 1 };
      }
      if (sql.startsWith("INSERT INTO hosted_catalog_history"))
        return { rowCount: 1 };
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
  let repository;
  const store = {
    transaction: (fn) => {
      repository = hostedCatalogRepositories(tx).hostedCatalog;
      return fn({ ...tx, hostedCatalog: repository });
    },
  };
  const text = (slot) => sources.get(slot)?.source_text;
  const landed = () =>
    Object.entries(RECEIPTS)
      .filter(([, column]) => receipts[column])
      .map(([name]) => name);
  return { store, text, landed, skipped: () => repository.skippedUpgrades() };
}
const storedCatalog = (changes = {}) => ({
  "parts:generic": STORED_PARTS,
  "hierarchy:": STORED_HIERARCHY,
  "vendor:acme": STORED_ACME,
  ...changes,
});
const seed = async (layout, changes) => {
  const tenant = seededTenant(storedCatalog(changes));
  const result = await seedCatalogIfEmpty(tenant.store, seedRelease(layout), {
    tenantId: SEED_TENANT,
  });
  assert.equal(result.seeded, false);
  // The seed reports the skips for the startup log, and nothing when none was skipped.
  const skipped = tenant.skipped();
  assert.deepEqual(result.skipped, skipped.length ? skipped : undefined);
  return tenant;
};

test("DG-443: a seed correction whose stored file is past a catalog bound is skipped; the others still land", async () => {
  // Control: every correction of each release layout lands.
  const curated = await seed("curated");
  assert.deepEqual(curated.landed(), [
    "icons",
    "curated",
    "primitives",
    "entry",
  ]);
  assert.deepEqual(curated.skipped(), []);
  assert.match(curated.text("parts:generic"), /icon: qds\/box/);
  assert.match(curated.text("vendor:acme"), /widget:/);
  assert.equal(typeof curated.text("vendor:illustration-primitives"), "string");
  const retired = await seed("retired");
  assert.deepEqual(retired.landed(), [
    "icons",
    "collection",
    "primitives",
    "entry",
  ]);

  // Stored Generic parts past a bound: the corrections reading them are skipped (no receipt,
  // the text unchanged); the folder and the entry upgrade land.
  for (const layout of ["curated", "retired"]) {
    const parts = await seed(layout, { "parts:generic": STORED_PARTS_ALIAS });
    assert.deepEqual(parts.landed(), ["primitives", "entry"]);
    assert.equal(parts.text("parts:generic"), STORED_PARTS_ALIAS);
    assert.deepEqual(
      parts.skipped().map((s) => s.upgrade),
      [
        "official-icons",
        layout === "curated" ? "curated-generic" : "official-collection",
      ],
    );
  }

  // A stored hierarchy past a bound: the corrections that parse it are skipped.
  const over = `${V11}${STORED_HIERARCHY}`;
  for (const layout of ["curated", "retired"]) {
    const hierarchy = await seed(layout, { "hierarchy:": over });
    assert.deepEqual(hierarchy.landed(), ["icons", "entry"]);
    assert.equal(hierarchy.text("hierarchy:"), over);
    assert.equal(hierarchy.text("vendor:illustration-primitives"), undefined);
    assert.deepEqual(
      hierarchy.skipped().map(({ upgrade, role }) => ({ upgrade, role })),
      [
        {
          upgrade:
            layout === "curated" ? "curated-generic" : "official-collection",
          role: "hierarchy",
        },
        { upgrade: "illustration-primitives", role: "hierarchy" },
      ],
    );
  }

  // The entry upgrade's vendor file past a bound.
  const acme = `${STORED_ACME}extra: ${flowKeys(5001)}\n`;
  const entry = await seed("curated", { "vendor:acme": acme });
  assert.deepEqual(entry.landed(), ["icons", "curated", "primitives"]);
  assert.equal(entry.text("vendor:acme"), acme);
  assert.deepEqual(entry.skipped(), [
    {
      upgrade: "release-entry",
      role: "vendor",
      vendor: "acme",
      reason: "stored",
    },
  ]);
});

test("DG-445: a seed correction whose corrected file would be past a catalog bound is skipped, never written; the others still land", async () => {
  // Stored Generic parts exactly at the byte bound (so in bounds) whose curated part has no
  // icon: the icon correction inserts one, which takes the file past the byte bound.
  const limit = YAML_CATALOG_WRITE_LIMITS.bytes;
  const body = "old:\n  name: Old\nqds-box:\n  name: Box\n";
  const line = `# ${"x".repeat(997)}\n`;
  const lines = line.repeat(Math.floor((limit - body.length) / line.length));
  const fill = limit - Buffer.byteLength(lines + body);
  const atLimit = `${"#".repeat(fill - 1)}\n${lines}${body}`;
  assert.equal(Buffer.byteLength(atLimit), limit);
  assert.equal(yamlWriteProblem(atLimit, YAML_CATALOG_WRITE_LIMITS), null);
  const corrected = replaceGenericIcons(
    atLimit,
    officialGenericIcons(seedRelease("curated")),
  );
  assert.match(corrected, /qds-box:\n {2}icon: qds\/box\n {2}name: Box\n$/);
  assert.equal(
    yamlWriteProblem(corrected, YAML_CATALOG_WRITE_LIMITS)?.bound,
    "bytes",
  );

  const over = await seed("curated", { "parts:generic": atLimit });
  // Nothing written to the parts file, no receipt for the skipped corrections, and each is
  // reported as an output past a bound; the folder and the entry upgrade land.
  assert.equal(over.text("parts:generic"), atLimit);
  assert.deepEqual(over.landed(), ["primitives", "entry"]);
  assert.deepEqual(over.skipped(), [
    {
      upgrade: "official-icons",
      role: "parts",
      vendor: "generic",
      reason: "output",
    },
    {
      upgrade: "curated-generic",
      role: "parts",
      vendor: "generic",
      reason: "output",
    },
  ]);
  assert.match(over.text("vendor:acme"), /widget:/);

  // Control: the same file one comment line shorter is corrected as before.
  const shorter = atLimit.replace(line, "");
  const under = await seed("curated", { "parts:generic": shorter });
  assert.deepEqual(under.skipped(), []);
  assert.deepEqual(under.landed(), ["icons", "curated", "primitives", "entry"]);
  assert.match(under.text("parts:generic"), /icon: qds\/box/);
});

test("DG-443: the official collection merge refuses stored parts or hierarchy past a catalog bound", () => {
  const collection = officialCollection(seedRelease("retired"));
  assert.ok(collection);
  assert.throws(
    () => mergeOfficialCollectionParts(STORED_PARTS_ALIAS, collection),
    code("invalid-input"),
  );
  assert.throws(
    () => mergeOfficialCollectionHierarchy(`${V11}${HIERARCHY}`, collection),
    code("invalid-input"),
  );
  // Control.
  assert.match(
    mergeOfficialCollectionParts(STORED_PARTS, collection),
    /icon: qds\/box/,
  );
  assert.match(
    mergeOfficialCollectionHierarchy(HIERARCHY, collection),
    /generic\/qds-box: generic\/old/,
  );
});

test("DG-443: the Illustration Primitives correction leaves a stored hierarchy past a catalog bound (or a result past one) unchanged", () => {
  const folder = { vendor: "x: {}\n", label: "Illustration Primitives" };
  // An alias: the bound check refuses it while lexing, so it composes no document.
  const over = `${STORED_HIERARCHY}extra: &e {a: 1}\nmore: *e\n`;
  // The result is the stored text either way; whether the YAML library composed a document
  // from it (parseDocument does, the lexing bound check does not) shows no parser read it.
  const compose = Composer.prototype.compose;
  let composed = 0;
  Composer.prototype.compose = function* (...args) {
    composed += 1;
    yield* compose.apply(this, args);
  };
  try {
    assert.equal(mergeIllustrationPrimitivesHierarchy(over, folder), over);
    assert.equal(composed, 0);
    // Control: a stored hierarchy within the bounds is composed.
    mergeIllustrationPrimitivesHierarchy(STORED_HIERARCHY, folder);
    assert.ok(composed > 0);
  } finally {
    Composer.prototype.compose = compose;
  }
  // Within the bounds, but the inserted root and label take it past the byte bound.
  const padding = `# ${"x".repeat(997)}\n`;
  const large = `${padding.repeat(Math.floor((2_000_000 - STORED_HIERARCHY.length) / padding.length))}${STORED_HIERARCHY}`;
  const fill = 2_000_000 - Buffer.byteLength(large);
  const atLimit = `${"#".repeat(fill - 1)}\n${large}`;
  assert.equal(Buffer.byteLength(atLimit), 2_000_000);
  assert.equal(mergeIllustrationPrimitivesHierarchy(atLimit, folder), atLimit);
  // Control.
  assert.match(
    mergeIllustrationPrimitivesHierarchy(STORED_HIERARCHY, folder),
    /id: illustration-primitives/,
  );
});
