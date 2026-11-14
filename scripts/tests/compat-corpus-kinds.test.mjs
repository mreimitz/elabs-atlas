import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  createContentCompatibility,
  hashContent,
} from "../../server/managed/content-compatibility.mjs";

// DG-60: the frozen corpus covers dialect format 2 and every diagram kind the dialect declares.
// Fixtures are frozen bytes; these tests read them and never write them.

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = await mkdtemp(join(tmpdir(), "atlas-compat-kinds-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const adapter = createContentCompatibility({ loadEngine: () => engine });
const { module: types } = await runnerImport(
  `${root}src/spec/dialect/types.ts`,
  { root, configFile: false, logLevel: "error" },
);

const read = (name) =>
  readFile(
    new URL(`../fixtures/managed-compatibility/${name}`, import.meta.url),
    "utf8",
  );
const corpus = JSON.parse(await read("corpus.json"));
const caseOf = (file) => corpus.cases.find((c) => c.file === file);
const pins = [
  {
    kind: "diagram",
    reference: "ws/components/Service.yml",
    documentId: "service",
    revisionId: "s1",
    yamlText: await read("service.yaml"),
  },
  {
    kind: "diagram",
    reference: "ws/components/Storage",
    documentId: "storage",
    revisionId: "s2",
    yamlText: await read("storage.yaml"),
  },
  {
    kind: "catalog",
    reference: "catalog/aws/rds",
    documentId: "rds",
    revisionId: "c1",
    catalogEntry: {
      name: "aws/rds",
      vendor: "aws",
      label: "Pinned RDS",
      icon: "aws/rds",
      kind: "datastore",
    },
  },
];
const inspect = async (file) => {
  const yamlText = await read(file);
  return adapter.inspectContent({
    yamlText,
    dependencies: caseOf(file)?.dependencies ? pins : [],
  });
};
const comments = (text) =>
  text
    .split(/\r?\n/)
    .map((line) => /#.*$/.exec(line)?.[0])
    .filter(Boolean);

test("the corpus has a valid format 2 fixture for every declared diagram kind", async () => {
  assert.deepEqual(
    [...types.DIAGRAM_KINDS].sort(),
    [
      "architecture",
      "erd",
      "illustration",
      "marketecture",
      "process",
      "sequence",
      "tree",
    ],
    "a new kind needs a new frozen fixture; update this list and the corpus together",
  );
  for (const kind of types.DIAGRAM_KINDS) {
    const entries = corpus.cases.filter(
      (c) =>
        c.kind === kind && c.status === "valid" && c.dialectVersion === "2",
    );
    assert.ok(entries.length >= 1, `no valid v2 fixture for kind ${kind}`);
    for (const entry of entries) {
      const result = await inspect(entry.file);
      assert.equal(result.status, "valid", entry.file);
      assert.equal(result.dialectVersion, "2", entry.file);
      assert.equal(result.spec.kind, kind, entry.file);
      assert.equal(result.canPublish, true, entry.file);
      assert.deepEqual(result.issues, [], entry.file);
      if (kind === "architecture")
        assert.ok(result.view, `${entry.file} compiles a view`);
    }
  }
});

test("a kindless v2 file is an architecture diagram and a kindless v1 file reads no kind", async () => {
  const none = await inspect("v2-no-kind.yaml");
  assert.equal(none.status, "valid");
  assert.equal(none.dialectVersion, "2");
  assert.deepEqual(
    none.spec.nodes.map((n) => n.id),
    ["only"],
  );
  assert.ok(types.IMPLEMENTED_KINDS.includes(types.DEFAULT_DIAGRAM_KIND));
  const v1 = await inspect("v1-component.yaml");
  assert.equal(v1.status, "valid");
  assert.equal(v1.dialectVersion, "1");
});

test("the managed profile reads dialect 2 and still names 1 as the write dialect", async () => {
  const result = await inspect("v2-architecture.yaml");
  assert.deepEqual(result.compatibility.readableDialects, ["0", "1", "2"]);
  assert.equal(result.compatibility.currentDialect, "1");
});

test("v2 architecture keeps comments, story and visual content byte for byte", async () => {
  const text = await read("v2-architecture.yaml");
  const result = await inspect("v2-architecture.yaml");
  assert.equal(result.yamlText, text);
  assert.equal(result.contentHash, hashContent(text));
  assert.equal(result.view.story.steps.length, 1);
  // The visual block is read by the renderer, not the compiler: it must stay and raise no issue.
  assert.match(result.yamlText, /^visual:$/m);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(comments(result.yamlText), [
    "# Synthetic v2 architecture fixture: comments, story and visual survive untouched.",
    "# dialect with kind",
    "# trailing comment kept",
    "# retained footer",
  ]);
});

test("a v2 component composition resolves pinned v1 components", async () => {
  const result = await inspect("v2-composed.yaml");
  assert.equal(result.status, "valid");
  assert.ok(result.spec.nodes.some((n) => n.id === "service.storage.db"));
  assert.ok(
    result.dependencyManifest.entries.length >= 3,
    "the pinned closure is recorded",
  );
});

test("a readable v2 file is reported current and is never rewritten or downgraded", async () => {
  for (const entry of corpus.cases.filter((c) => c.dialectVersion === "2")) {
    const text = await read(entry.file);
    const preview = await adapter.previewUpgrade(text);
    assert.equal(preview.dryRun, true, entry.file);
    assert.equal(preview.changed, false, entry.file);
    assert.equal(preview.text, text, entry.file);
    assert.equal(preview.from, "2", entry.file);
    assert.equal(preview.reason, undefined, entry.file);
    assert.equal(preview.contentHash, preview.originalHash, entry.file);
  }
});

test("unreadable or newer content is retained with a clear diagnostic, never downgraded", async () => {
  const retained = [
    ["v2-malformed.yaml.txt", "yaml-syntax"],
    ["v2-invalid-kind.yaml", "not-in-enum"],
    ["v2-not-for-kind.yaml", "not-for-kind"],
    ["newer.yaml", "unsupported-version"],
  ];
  for (const [file, code] of retained) {
    const text = await read(file);
    const result = await inspect(file);
    assert.equal(result.yamlText, text, file);
    assert.notEqual(result.status, "valid", file);
    assert.equal(result.canPublish, false, file);
    assert.ok(
      result.issues.some((i) => i.code === code && i.severity === "error"),
      `${file}: expected error ${code}`,
    );
    assert.ok(
      result.issues.every((i) => i.severity !== "error" || i.range),
      `${file}: errors carry source ranges`,
    );
    const preview = await adapter.previewUpgrade(text);
    assert.equal(preview.changed, false, file);
    assert.equal(preview.text, text, file);
  }
  // An unknown kind is not coerced to architecture.
  assert.equal((await inspect("v2-invalid-kind.yaml")).spec?.kind, undefined);
});

// The explicit v1 -> v2 path (`dialect:upgrade --kind`); the managed preview is the v0 -> v1 path.
const upgradable = () =>
  corpus.cases.filter(
    (c) => c.status === "valid" && ["0", "1"].includes(c.dialectVersion),
  );

test("the kind upgrade dry run changes nothing persisted and applying it twice is a no-op", async () => {
  assert.ok(upgradable().length >= 5);
  for (const entry of upgradable()) {
    const before = await read(entry.file);
    const first = engine.upgradeText(before, { kind: true });
    // Dry run: a pure function of the text; the frozen bytes on disk are untouched.
    assert.equal(hashContent(await read(entry.file)), entry.contentHash);
    assert.equal(first.changed, true, entry.file);
    assert.match(first.text, /diagram: "?2"?/, entry.file);
    assert.ok(first.text.includes("kind: architecture"), entry.file);
    const second = engine.upgradeText(first.text, { kind: true });
    assert.equal(second.changed, false, `${entry.file}: repeat is a no-op`);
    assert.equal(second.text, first.text, entry.file);
    // The drawing and the authored comments are preserved.
    const after = await adapter.inspectContent({
      yamlText: first.text,
      dependencies: entry.dependencies ? pins : [],
    });
    assert.equal(after.status, "valid", entry.file);
    assert.deepEqual(
      after.spec.nodes.map((n) => n.id),
      entry.nodes,
      entry.file,
    );
    assert.deepEqual(
      after.spec.edges.map((e) => [e.source, e.target]),
      entry.edges,
      entry.file,
    );
    for (const comment of comments(before).filter(
      (c) => !/yaml-language-server/.test(c),
    ))
      assert.ok(first.text.includes(comment), `${entry.file}: ${comment}`);
  }
});

test("the default upgrade is dry-run and idempotent for v0 and leaves v1 alone", async () => {
  for (const file of ["legacy.yaml", "legacy-crlf.yaml"]) {
    const text = await read(file);
    const preview = await adapter.previewUpgrade(text);
    assert.equal(preview.changed, true, file);
    assert.equal(preview.originalText, text, file);
    assert.equal(preview.dryRun, true, file);
    const again = await adapter.previewUpgrade(preview.text);
    assert.equal(again.changed, false, file);
    assert.equal(again.text, preview.text, file);
    // Applying the upgrade yields a current-dialect file that has no deprecation diagnostic.
    const upgraded = await adapter.inspectContent({
      yamlText: preview.text,
      dependencies: [],
    });
    assert.equal(upgraded.dialectVersion, "1", file);
    assert.equal(upgraded.issues.length, 0, file);
  }
  for (const file of ["current.yaml", "v1-component.yaml"]) {
    const text = await read(file);
    const preview = await adapter.previewUpgrade(text);
    assert.equal(preview.changed, false, file);
    assert.equal(preview.text, text, file);
  }
});
