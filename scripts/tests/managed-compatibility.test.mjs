import { releaseSourcePath } from "../managed-release-sources.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runnerImport } from "vite";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  createContentCompatibility,
  hashContent,
} from "../../server/managed/content-compatibility.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "atlas-content-engine-"));
after(() => rm(directory, { recursive: true, force: true }));
const buildResult = await buildManagedEngine({ outDir: directory });
const engineUrl = pathToFileURL(join(directory, "content-engine.mjs")).href;
const engine = await import(engineUrl);
const adapter = createContentCompatibility({ loadEngine: () => engine });
const { module: sourceEngine } = await runnerImport(
  `${root}server/managed/content-engine-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);
const fixture = (name) =>
  readFile(
    new URL(`../fixtures/managed-compatibility/${name}`, import.meta.url),
    "utf8",
  );
const corpus = JSON.parse(await fixture("corpus.json"));
const dependencies = [
  {
    kind: "diagram",
    reference: "ws/components/Service.yml",
    documentId: "service",
    revisionId: "s1",
    yamlText: await fixture("service.yaml"),
  },
  {
    kind: "diagram",
    reference: "ws/components/Storage",
    documentId: "storage",
    revisionId: "s2",
    yamlText: await fixture("storage.yaml"),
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
const inspect = (yamlText, snapshots = []) =>
  adapter.inspectContent({ yamlText, dependencies: snapshots });

test("dependency fixtures retain their frozen source bytes", async () => {
  for (const [name, expected] of Object.entries(corpus.dependencyContentHashes))
    assert.equal(hashContent(await fixture(name)), expected);
});

test("catalog entry drafts remain exact and explicitly unvalidated by the diagram adapter", async () => {
  const yamlText =
    "# Authored catalog fields\nname: Synthetic product\nkind: datastore\n";
  const result = await adapter.inspectContent({
    kind: "catalog-entry",
    yamlText,
  });
  assert.equal(result.yamlText, yamlText);
  assert.equal(result.contentHash, hashContent(yamlText));
  assert.equal(result.status, "unvalidated");
  assert.equal(result.canPublish, false);
  assert.equal(result.spec, null);
  assert.deepEqual(
    result.issues.map((issue) => issue.code),
    ["unsupported-content-kind"],
  );
  assert.equal(
    (
      await adapter.inspectContent({
        kind: "component",
        yamlText: 'diagram: "1"',
      })
    ).kind,
    "component",
  );
  await assert.rejects(
    adapter.inspectContent({ kind: "future-kind", yamlText }),
    TypeError,
  );
});

for (const expected of corpus.cases) {
  test(`frozen corpus: ${expected.file} retains bytes and expected compilation`, async () => {
    const yamlText = await fixture(expected.file);
    const snapshots = expected.dependencies ? dependencies : [];
    const result = await inspect(yamlText, snapshots);
    assert.equal(result.yamlText, yamlText);
    assert.equal(result.contentHash, expected.contentHash);
    assert.equal(result.status, expected.status);
    assert.equal(result.dialectVersion, expected.dialectVersion);
    assert.equal(result.canPublish, expected.status === "valid");
    assert.deepEqual(
      result.spec?.nodes.map((node) => node.id) ?? null,
      expected.nodes,
    );
    assert.deepEqual(
      result.spec?.edges.map((edge) => [edge.source, edge.target]) ?? null,
      expected.edges,
    );
    assert.deepEqual(
      result.issues.map((issue) => issue.code),
      expected.issueCodes,
    );
    const sources = {
      files: new Map(
        snapshots
          .filter((d) => d.kind === "diagram")
          .map((d) => [
            sourceEngine.refFileOf(d.reference),
            { text: d.yamlText, mtime: 0 },
          ]),
      ),
      catalog: sourceEngine.catalogLookupOf(
        snapshots
          .filter((d) => d.kind === "catalog")
          .map((d) => d.catalogEntry),
      ),
    };
    const initial = sourceEngine.checkText(
      yamlText,
      sourceEngine.ICON_NAMES,
      sources,
    );
    if (initial.ast)
      sources.files = await sourceEngine.loadComponentFiles(
        initial.ast,
        async (path) => sources.files.get(path) ?? null,
        sources.files,
      );
    const source = sourceEngine.checkText(
      yamlText,
      sourceEngine.ICON_NAMES,
      sources,
    );
    assert.deepEqual(
      result.spec,
      source.spec,
      "built engine matches the unchanged source compiler",
    );
    assert.deepEqual(result.view, source.view);
    assert.deepEqual(
      result.issues.filter((issue) => issue.stage !== "compatibility"),
      source.issues,
    );
    assert.equal(
      await fixture(expected.file),
      yamlText,
      "inspection writes no fixture",
    );
  });
}

test("documentation text, graph metadata, story and visual semantics survive", async () => {
  const current = await inspect(await fixture("current.yaml"));
  const parsed = engine.parseArchYaml(current.yamlText);
  assert.equal(parsed.raw.title, "Zürich → 東京");
  assert.equal(
    parsed.raw.documentation,
    "Exact prose with Unicode: café, 🧭.  \n\n",
  );
  assert.equal(current.spec.nodes[1].type, "arch/datastore");
  assert.equal(current.spec.edges[0].data.protocol, "HTTPS 443");
  assert.equal(current.spec.edges[0].data.secure, "tls");
  const narrative = await inspect(await fixture("story-visual.yaml"));
  assert.equal(narrative.view.story.explicit, true);
  assert.equal(narrative.view.story.steps[0].duration, 8);
  assert.deepEqual(narrative.view.story.steps[0].edgeIds, ["input->output"]);
  assert.deepEqual(narrative.spec.edges[0].data.walkthrough, [
    {
      number: 1,
      title: "Send",
      text: "**Preserve** narration.",
      callouts: [{ at: "output", text: "Stored" }],
    },
  ]);
  assert.deepEqual(
    engine.parseArchYaml(narrative.yamlText).raw.visual.boxes[0].members,
    ["input", "output"],
  );
  const composed = await inspect(await fixture("composed.yaml"), dependencies);
  assert.equal(
    composed.spec.nodes.find((node) => node.id === "service.storage.db").data
      .title,
    "Pinned RDS",
  );
  assert.deepEqual(
    composed.dependencyManifest.entries.map((entry) => entry.reference),
    [
      "catalog/aws/rds",
      "ws/components/Service.yaml",
      "ws/components/Storage.yaml",
    ],
  );
});

for (const name of ["legacy.yaml", "legacy-crlf.yaml"]) {
  test(`pure idempotent upgrade preserves all unrelated bytes: ${name}`, async () => {
    const original = await fixture(name);
    const preview = await adapter.previewUpgrade(original);
    assert.equal(preview.originalText, original);
    assert.equal(preview.originalHash, hashContent(original));
    assert.equal(
      preview.text,
      original
        .replace("arch-diagram.v0.schema.json", "arch-diagram.v1.schema.json")
        .replace('diagram: "0"', 'diagram: "1"'),
    );
    assert.deepEqual(preview.lines, [1, 2]);
    assert.equal(preview.dryRun, true);
    assert.equal(preview.changed, true);
    assert.deepEqual(
      (await inspect(preview.text)).spec,
      (await inspect(original)).spec,
    );
    const again = await adapter.previewUpgrade(preview.text);
    assert.equal(again.changed, false);
    assert.equal(again.text, preview.text);
    assert.deepEqual(again.lines, []);
    assert.equal(await fixture(name), original);
  });
}

test("malformed, recursive aliases and newer content never rewrite or publish", async () => {
  for (const [yamlText, reason] of [
    [await fixture("malformed.yaml.txt"), "yaml-error"],
    [await fixture("newer.yaml"), "unsupported-version"],
    ['diagram: "1"\nx: &a [*a]\n', "yaml-error"],
  ]) {
    const result = await inspect(yamlText);
    assert.equal(result.yamlText, yamlText);
    assert.equal(result.canPublish, false);
    const preview = await adapter.previewUpgrade(yamlText);
    assert.equal(preview.text, yamlText);
    assert.equal(preview.changed, false);
    assert.equal(preview.reason, reason);
  }
  const result = await inspect(await fixture("newer.yaml"));
  assert.match(result.issues[0].message, /99/);
  assert.ok(result.issues[0].range.start.line > 0);
});

test("missing or invalid transitive pins fail publication; no ambient lookup", async () => {
  const yamlText = await fixture("composed.yaml");
  for (const snapshots of [
    [],
    dependencies.slice(0, 1),
    dependencies.slice(0, 2),
  ]) {
    const result = await inspect(yamlText, snapshots);
    assert.equal(result.canPublish, false);
    assert.ok(result.issues.some((issue) => issue.code.startsWith("ref-")));
    assert.ok(
      result.issues
        .filter((issue) => issue.severity === "error")
        .every((issue) => issue.range),
    );
  }
  const snapshots = structuredClone(dependencies);
  snapshots[1].yamlText = await fixture("newer.yaml");
  assert.equal((await inspect(yamlText, snapshots)).canPublish, false);
});

test("unused supplied diagram pins with missing direct references block publication", async () => {
  const result = await inspect('diagram: "1"\nnodes: [{id: root}]\n', [
    {
      kind: "diagram",
      reference: "ws/components/Unused",
      documentId: "unused",
      revisionId: "unused-1",
      yamlText:
        'diagram: "1"\nnodes: [{id: nested, ref: "ws/components/Missing"}]\n',
    },
  ]);
  assert.equal(result.status, "invalid");
  assert.equal(result.canPublish, false);
  assert.ok(
    result.issues.some(
      (issue) =>
        issue.stage === "dependency" &&
        issue.reference === "ws/components/Unused.yaml" &&
        issue.code === "ref-missing" &&
        issue.range,
    ),
  );
});

test("unused supplied diagram pins with missing transitive references block publication", async () => {
  const result = await inspect('diagram: "1"\nnodes: [{id: root}]\n', [
    {
      kind: "diagram",
      reference: "ws/components/Unused",
      documentId: "unused",
      revisionId: "unused-1",
      yamlText:
        'diagram: "1"\nnodes: [{id: nested, ref: "ws/components/Descendant"}]\n',
    },
    {
      kind: "diagram",
      reference: "ws/components/Descendant",
      documentId: "descendant",
      revisionId: "descendant-1",
      yamlText:
        'diagram: "1"\nnodes: [{id: missing, ref: "ws/components/Missing"}]\n',
    },
  ]);
  assert.equal(result.status, "invalid");
  assert.equal(result.canPublish, false);
  assert.ok(
    result.issues.some(
      (issue) =>
        issue.stage === "dependency" &&
        issue.reference === "ws/components/Descendant.yaml" &&
        issue.code === "ref-missing" &&
        issue.range,
    ),
  );
});

test("dependency manifests canonicalize order and extension aliases, retaining immutable pins", async () => {
  const yamlText = await fixture("composed.yaml");
  const first = await inspect(yamlText, dependencies);
  const reordered = structuredClone(dependencies).reverse();
  reordered[2].reference = "ws/components/Service.yaml";
  reordered[0].catalogEntry = Object.fromEntries(
    Object.entries(reordered[0].catalogEntry).reverse(),
  );
  assert.deepEqual(
    (await inspect(yamlText, reordered)).dependencyManifest,
    first.dependencyManifest,
  );
  const changedBytes = structuredClone(dependencies);
  changedBytes[0].yamlText += "\n";
  assert.notEqual(
    (await inspect(yamlText, changedBytes)).dependencyManifest.hash,
    first.dependencyManifest.hash,
  );
  const changedPin = structuredClone(dependencies);
  changedPin[0].revisionId = "s3";
  assert.notEqual(
    (await inspect(yamlText, changedPin)).dependencyManifest.hash,
    first.dependencyManifest.hash,
  );
  assert.equal(
    first.dependencyManifest.entries.find((d) => d.documentId === "service")
      .revisionId,
    "s1",
  );
  assert.notEqual(hashContent("é"), hashContent("e\u0301"));
  assert.notEqual(hashContent("x\n"), hashContent("x\r\n"));
});

test("ambiguous pins, malformed transport values and catalog aliases are rejected", async () => {
  const yamlText = await fixture("composed.yaml");
  for (const snapshots of [
    [
      ...dependencies,
      { ...dependencies[0], reference: "ws/components/Service.yaml" },
    ],
    [{ ...dependencies[0], documentId: "" }],
    [{ ...dependencies[0], revisionId: "" }],
    [{ ...dependencies[0], reference: "ws/../escape" }],
    [{ ...dependencies[2], reference: "catalog/aws/other" }],
    [
      dependencies[2],
      {
        ...dependencies[2],
        reference: "catalog/aws/other",
        catalogEntry: {
          ...dependencies[2].catalogEntry,
          name: "aws/other",
          legacyName: "aws/rds",
        },
      },
    ],
  ])
    await assert.rejects(inspect(yamlText, snapshots), TypeError);
  await assert.rejects(inspect(null), TypeError);
  await assert.rejects(inspect("\ud800"), TypeError);
});

test("sparse and non-JSON catalog metadata cannot collide with an empty array", async () => {
  const yamlText = 'diagram: "1"\nnodes: [{id: db, ref: "catalog/aws/rds"}]\n';
  const catalog = structuredClone(dependencies[2]);
  catalog.catalogEntry.part = { badges: [] };
  assert.equal((await inspect(yamlText, [catalog])).canPublish, true);
  for (const badges of [Array(1), [Array(1)], [undefined], [Number.NaN]]) {
    const malformed = structuredClone(catalog);
    malformed.catalogEntry.part.badges = badges;
    await assert.rejects(inspect(yamlText, [malformed]), TypeError);
  }
  const cyclic = structuredClone(catalog);
  cyclic.catalogEntry.part.badges.push(cyclic.catalogEntry.part.badges);
  await assert.rejects(inspect(yamlText, [cyclic]), TypeError);
});

test("snapshot capture precedes asynchronous loading, and failed loading can retry", async () => {
  let release;
  const pending = createContentCompatibility({
    loadEngine: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const snapshots = structuredClone(dependencies);
  const inspection = pending.inspectContent({
    yamlText: await fixture("composed.yaml"),
    dependencies: snapshots,
  });
  await Promise.resolve();
  snapshots[2].catalogEntry.label = "Later mutation";
  release(engine);
  assert.equal(
    (await inspection).spec.nodes.find(
      (node) => node.id === "service.storage.db",
    ).data.title,
    "Pinned RDS",
  );
  let attempts = 0;
  const retry = createContentCompatibility({
    loadEngine: () => {
      if (++attempts === 1) throw Error("bundle unavailable");
      return engine;
    },
  });
  await assert.rejects(
    retry.inspectContent({ yamlText: 'diagram: "1"' }),
    /bundle unavailable/,
  );
  assert.equal(
    (await retry.inspectContent({ yamlText: 'diagram: "1"' })).status,
    "valid",
  );
});

test("private generated engine imports in plain Node and excludes authored data", async () => {
  const artifacts = Array.isArray(buildResult) ? buildResult : [buildResult];
  const modules = artifacts.flatMap((result) =>
    result.output.flatMap((chunk) => Object.keys(chunk.modules ?? {})),
  );
  assert.ok(modules.some((path) => path.endsWith("/src/spec/check-text.ts")));
  assert.ok(
    modules.every((path) => {
      const relative = path.startsWith(root) ? path.slice(root.length) : path;
      // DG-103: release catalog sources and starters are content; nothing else authored.
      const authored = /^(workspace|catalog)\//.test(relative);
      return (
        !(authored && !releaseSourcePath(relative)) &&
        !/(?:^|\/)__fixtures__\/|(?:^|\/)src\/dev\/|catalog-bundle/.test(
          relative,
        )
      );
    }),
  );
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const e = await import(${JSON.stringify(engineUrl)}); const c = e.checkText('diagram: "1"\\nnodes: [{id: smoke}]\\n', e.ICON_NAMES, {files:new Map(),catalog:e.catalogLookupOf([])}); console.log(JSON.stringify({ok:c.ok,nodes:c.spec.nodes.map(n=>n.id),versions:e.READ_VERSIONS}));`,
    ],
    { cwd: directory },
  );
  assert.deepEqual(JSON.parse(stdout), {
    ok: true,
    nodes: ["smoke"],
    versions: ["0", "1", "2"],
  });
});
