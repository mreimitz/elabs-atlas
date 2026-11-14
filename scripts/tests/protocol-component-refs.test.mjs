/** DG-114: a connection naming a workspace diagram carries that diagram's identity. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { protocolConnectionFixtures } from "../fixtures/protocol-connections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const api = (
  await runnerImport(`${root}src/server-surface.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const GATEWAY_REF = "ws/refs/gateway";
const GATEWAY =
  'diagram: "1"\ntitle: Data gateway\ncomponent:\n  icon: lucide/server\n  description: Moves data between sites.\nnodes: [{ id: gw }]\n';
const IDENTITY = {
  path: "refs/gateway.yaml",
  title: "Data gateway",
  kind: "architecture",
  icon: "lucide/server",
  description: "Moves data between sites.",
};
const files = (extra = {}) =>
  new Map(
    Object.entries({ "refs/gateway.yaml": GATEWAY, ...extra }).map(([p, t]) => [
      p,
      t === null || typeof t === "object" ? t : { text: t, mtime: 1 },
    ]),
  );
const check = (text, extra) =>
  api.checkText(text, api.ICON_NAMES, { files: files(extra) });
const fixtures = (protocol) =>
  protocolConnectionFixtures(GATEWAY_REF, protocol);
const unlabelled = () =>
  fixtures().map((f) => ({
    ...f,
    text: f.text.replaceAll('protocol: "HTTPS 443", ', ""),
  }));

for (const fixture of unlabelled())
  test(`${fixture.kind}: a connection naming a workspace diagram carries its identity and title`, () => {
    const r = check(fixture.text);
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.spec.edges.length, fixture.edges);
    for (const edge of r.spec.edges) {
      assert.deepEqual(edge.data.protocolComponent, IDENTITY);
      assert.equal(edge.data.protocol, "Data gateway");
    }
  });

for (const protocol of ["JDBC", ""])
  test(`an explicit protocol ${JSON.stringify(protocol)} is kept beside the identity`, () => {
    for (const fixture of fixtures(protocol)) {
      const r = check(fixture.text);
      assert.equal(r.ok, true, JSON.stringify(r.issues));
      for (const edge of r.spec.edges) {
        assert.equal(edge.data.protocol, protocol, fixture.kind);
        assert.equal(edge.data.protocolComponent.title, "Data gateway");
      }
    }
  });

test("a connection naming its own document, or two documents naming each other, never cycles", () => {
  const SELF =
    'diagram: "1"\ntitle: Loop\nnodes: [{id: a}, {id: b}]\nflows:\n  - a -> b: {protocolRef: ws/refs/loop}\n';
  const self = check(SELF, { "refs/loop.yaml": SELF });
  const A =
    'diagram: "1"\ntitle: A\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/b}\n';
  const B =
    'diagram: "1"\ntitle: B\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/a}\n';
  const mutual = check(A, { "refs/a.yaml": A, "refs/b.yaml": B });
  for (const r of [self, mutual]) {
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.ok(
      !r.issues.some((i) => i.code === "ref-cycle" || i.code === "ref-depth"),
    );
  }
  assert.equal(self.spec.edges[0].data.protocolComponent.title, "Loop");
  assert.equal(mutual.spec.edges[0].data.protocolComponent.title, "B");
});

test("an untitled diagram goes by its file name and its kind", () => {
  const r = check(
    'diagram: "1"\nnodes: [{id: a}, {id: b}]\nflows:\n  - a -> b: {protocolRef: ws/refs/org-chart}\n',
    {
      "refs/org-chart.yaml":
        'diagram: "2"\nkind: tree\nnodes:\n  - title: CEO\n    children: [CTO]\n',
    },
  );
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const { protocol, protocolComponent } = r.spec.edges[0].data;
  assert.equal(protocol, "org-chart");
  assert.equal(protocolComponent.title, "org-chart");
  assert.equal(protocolComponent.kind, "tree");
});

test("an inline-expanded process child keeps its connection identity", () => {
  const child =
    'diagram: "2"\nkind: process\ntitle: Child\nsteps: [{id: work}, {id: end, type: end, title: Done}]\nnext:\n  - work -> end: {label: Exit, protocolRef: ws/refs/gateway}\n';
  const host =
    'diagram: "2"\nkind: process\nsteps: [{id: sub, type: subprocess, ref: ws/refs/child, expand: true}, {id: done}]\nnext:\n  - sub -> done: {}\n';
  const r = check(host, { "refs/child.yaml": child });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const edge = r.spec.edges.find(
    (e) => e.source === "sub.work" && e.target === "done",
  );
  assert.ok(
    edge,
    r.spec.edges.map((e) => `${e.source}->${e.target}`).join(","),
  );
  assert.deepEqual(edge.data.protocolComponent, IDENTITY);
});

test("an inline-expanded architecture child keeps its connection identity", () => {
  const child =
    'diagram: "1"\ntitle: Child\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/gateway}\n';
  const host =
    'diagram: "1"\nnodes: [{id: t, ref: ws/refs/child, expand: true}]\n';
  const r = check(host, { "refs/child.yaml": child });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  const edge = r.spec.edges.find(
    (e) => e.data?.protocolRef === GATEWAY_REF && e.source.startsWith("t."),
  );
  assert.ok(edge);
  assert.deepEqual(edge.data.protocolComponent, IDENTITY);
});

for (const [label, value, code] of [
  ["missing", null, "ref-missing"],
  ["unreadable", { error: "Permission denied" }, "ref-invalid"],
])
  test(`a ${label} diagram is ${code} at the connection's protocolRef and keeps its text`, () => {
    for (const fixture of fixtures()) {
      const r = check(fixture.text, { "refs/gateway.yaml": value });
      const found = r.issues.filter((i) => i.code === code);
      assert.equal(
        found.length,
        fixture.edges,
        `${fixture.kind}: ${JSON.stringify(r.issues)}`,
      );
      for (const issue of found) assert.match(issue.path, /\.protocolRef$/);
      assert.equal(r.ok, false);
      for (const edge of r.spec.edges) {
        assert.equal(edge.data.protocol, "HTTPS 443");
        assert.equal(edge.data.protocolComponent, undefined);
      }
    }
  });

test("a reference whose files are not loaded yet reports nothing and draws no identity", () => {
  for (const fixture of fixtures()) {
    const r = api.checkText(fixture.text, api.ICON_NAMES, { files: new Map() });
    assert.equal(r.ok, true, `${fixture.kind}: ${JSON.stringify(r.issues)}`);
    for (const edge of r.spec.edges) {
      assert.equal(edge.data.protocol, "HTTPS 443");
      assert.equal(edge.data.protocolComponent, undefined);
    }
  }
});

test("a cyclic expansion is reported once, on its ref, never again on a connection", () => {
  const LOOP =
    'diagram: "1"\ntitle: Loop\nnodes: [{id: inner, ref: ws/refs/loop, expand: true}]\n';
  const host =
    'diagram: "1"\nnodes: [{id: t, ref: ws/refs/loop, expand: true}, {id: b}]\nflows:\n  - t -> b: {protocolRef: ws/refs/loop}\n';
  const r = check(host, { "refs/loop.yaml": LOOP });
  const cycles = r.issues.filter((i) => i.code === "ref-cycle");
  assert.equal(cycles.length, 1, JSON.stringify(r.issues));
  assert.match(cycles[0].path, /\.ref$/);
});
