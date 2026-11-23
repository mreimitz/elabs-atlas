// DG-91 D1 / DG-103 — the managed platform engine reads dialect v2 like local authoring (it still
// writes v1), while v0/v1 content behaves exactly as before D1.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import {
  captureManaged,
  diffManaged,
  readManaged,
} from "../kind-managed-baseline.mjs";

const work = await mkdtemp(join(tmpdir(), "atlas-kind-managed-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);
const adapter = createContentCompatibility({ loadEngine: () => engine });

test("DG-103: the managed engine reads dialects 0, 1 and 2 and still writes 1", async () => {
  assert.deepEqual([...engine.READ_VERSIONS], ["0", "1", "2"]);
  assert.equal(engine.DIALECT_VERSION, "1");
  const profile = await adapter.compatibilityProfile();
  assert.deepEqual(profile.readVersions, ["0", "1", "2"]);
});

test('DG-103: a valid diagram: "2" file is supported and publishable, without an upgrade notice', async () => {
  for (const yamlText of [
    'diagram: "2"\nkind: architecture\nnodes: [{id: a}]\n',
    'diagram: "2"\nkind: sequence\ntitle: S\nparticipants: [{id: a}, {id: b}]\nmessages: [{from: a, to: b, label: hi}]\n',
  ]) {
    const result = await adapter.inspectContent({ yamlText });
    assert.equal(result.dialectVersion, "2", yamlText);
    assert.equal(result.supported, true, yamlText);
    assert.equal(result.canPublish, result.ok, yamlText);
    assert.ok(
      !result.issues.some((i) => i.code === "deprecated-dialect"),
      yamlText,
    );
  }
  const v0 = await adapter.inspectContent({
    yamlText: 'diagram: "0"\nnodes: [{id: a}]\n',
  });
  assert.ok(v0.issues.some((i) => i.code === "deprecated-dialect"));
});

test("the managed engine accepts a marketecture items: style and rejects it elsewhere", async () => {
  const mk = (items) =>
    `diagram: "2"\nkind: marketecture\n${items}regions:\n  - { id: a, type: band, title: A, children: [{ id: t, label: T, size: bullet }] }\n`;
  for (const items of ["", "items: classic\n", "items: feature\n"]) {
    const result = await adapter.inspectContent({ yamlText: mk(items) });
    assert.equal(result.supported, true, items);
    assert.equal(result.ok, true, JSON.stringify(result.issues));
  }
  const bad = await adapter.inspectContent({ yamlText: mk("items: huge\n") });
  assert.ok(bad.issues.some((i) => i.code === "not-in-enum"));
  const other = await adapter.inspectContent({
    yamlText: 'diagram: "2"\nkind: process\nitems: feature\n',
  });
  assert.ok(other.issues.some((i) => i.code === "not-for-kind"));
});

test("DG-103: reference readers list catalog and ws references of a diagram", async () => {
  const yamlText = [
    'diagram: "1"',
    "nodes:",
    "  - { id: a, ref: catalog/example/analytics/cloud }",
    "  - { id: b, ref: catalog/aws/lambda }",
    "  - { id: c, ref: ws/components/example-cloud-tenant }",
    "  - { id: d, ref: catalog/lucide/box }",
    "",
  ].join("\n");
  assert.deepEqual(await adapter.catalogReferencesOf(yamlText), [
    "catalog/aws/lambda",
    "catalog/example/analytics/cloud",
  ]);
  assert.deepEqual(await adapter.wsReferencesOf(yamlText), [
    "ws/components/example-cloud-tenant",
  ]);
  assert.deepEqual(await adapter.catalogReferencesOf("{{{ not yaml"), []);
});

test("v0 and v1 files without kind keep their platform status", async () => {
  const current = await adapter.inspectContent({
    yamlText: 'diagram: "1"\nnodes: [{id: a}]\n',
  });
  assert.deepEqual(
    [current.status, current.canPublish, Object.hasOwn(current.spec, "kind")],
    ["valid", true, false],
  );
  const legacy = await adapter.inspectContent({
    yamlText: 'diagram: "0"\nnodes: [{id: a}]\n',
  });
  assert.deepEqual(
    [legacy.status, legacy.canPublish, legacy.issues.map((i) => i.code)],
    ["valid", true, ["deprecated-dialect"]],
  );
});

test("the platform upgrade preview reports a readable v2 file as current, and a newer one as unsupported", async () => {
  const yamlText = 'diagram: "2"\nkind: architecture\nnodes: [{id: a}]\n';
  const preview = await adapter.previewUpgrade(yamlText);
  assert.deepEqual(
    [preview.from, preview.changed, preview.reason, preview.lines],
    ["2", false, undefined, []],
  );
  assert.equal(preview.text, yamlText);
  assert.equal(preview.targetDialect, "1");
  const newer = await adapter.previewUpgrade(
    'diagram: "3"\nnodes: [{id: a}]\n',
  );
  assert.deepEqual(
    [newer.from, newer.changed, newer.reason],
    [null, false, "unsupported-version"],
  );
  const v1 = await adapter.previewUpgrade('diagram: "0"\nnodes: [{id: a}]\n');
  assert.deepEqual([v1.from, v1.changed], ["0", true]);
  assert.match(v1.text, /diagram: "1"/);
});

test("every corpus file, fixture and probe inspects and upgrades as on the pre-D1 engine", async () => {
  const expected = await readManaged();
  const actual = await captureManaged(engine);
  assert.deepEqual(diffManaged(expected, actual), []);
  assert.ok(Object.keys(actual).length >= 66);
  // The one allowed difference (DG-103): a dialect "2" file, unsupported before, is now supported
  // and publishable exactly when it compiles clean.
  const v2 = Object.keys(expected).filter(
    (name) => expected[name].dialectVersion === "2" && !actual[name]?.pastBound,
  );
  assert.ok(v2.includes("probes/v2-no-kind.yaml"));
  for (const name of v2)
    assert.deepEqual(
      [actual[name].supported, actual[name].canPublish === actual[name].ok],
      [true, true],
      name,
    );
  // The second (DG-443): an input past a YAML write bound reads as unreadable, never parsed. Only
  // the one fixture nested past the flow-depth bound is; a new one must be named here.
  const pastBound = Object.keys(actual).filter(
    (name) => actual[name].pastBound,
  );
  assert.deepEqual(
    pastBound.map((name) => [name, actual[name].pastBound]),
    [["fixtures/invalid-tree-depth.yaml", "flowDepth"]],
  );
  for (const name of pastBound)
    assert.deepEqual(
      [actual[name].status, actual[name].ok, actual[name].canPublish],
      ["invalid", false, false],
      name,
    );
  // Every other input is byte-for-byte the same report.
  for (const name of Object.keys(expected).filter(
    (n) => !v2.includes(n) && !pastBound.includes(n),
  )) {
    const { pastBound: _none, ...report } = actual[name];
    assert.deepEqual(report, expected[name], name);
  }
});
