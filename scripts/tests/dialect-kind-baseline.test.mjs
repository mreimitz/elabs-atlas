// DG-91 D1 — the compile snapshot that guards the dialect `kind` spine: with `kind` absent, every
// frozen workspace file, dialect fixture and probe keeps the same AST, FlowSpec, view and issue
// list (code, severity, path, message, range) as the pre-D1 code that captured compile.json.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  canonical,
  diffSnapshots,
  loadApi,
  main,
  parseArgs,
  readBaseline,
  snapshotAll,
  snapshotOf,
} from "../kind-baseline.mjs";

const api = await loadApi();
const baselinePath = fileURLToPath(
  new URL("../fixtures/kind-baseline/compile.json", import.meta.url),
);

test("frozen corpus and dialect fixtures compile to the committed baseline", async () => {
  const expected = (await readBaseline()).files;
  const actual = await snapshotAll(api);
  const lines = diffSnapshots(expected, actual);
  assert.deepEqual(
    lines,
    [],
    `${lines.join("\n")}\nIf intended: node scripts/kind-baseline.mjs --update`,
  );
  // The base corpus alone holds one file; a pack's corpus has its own floor in its checks.
  assert.ok(
    Object.keys(actual).filter((n) => n.startsWith("corpus/")).length >= 1,
  );
  assert.ok(
    Object.keys(actual).filter((n) => n.startsWith("fixtures/")).length >= 40,
  );
  assert.ok(
    Object.keys(actual).filter((n) => n.startsWith("probes/")).length >= 5,
  );
});

test("a key that appears without a value still changes the snapshot", () => {
  const text = 'diagram: "1"\nnodes: [{id: a}]\n';
  const checked = api.checkText(text, api.ICON_NAMES);
  const before = snapshotOf(text, checked);
  const after = snapshotOf(text, {
    ...checked,
    ast: { ...checked.ast, kind: undefined },
    spec: { ...checked.spec, kind: undefined },
  });
  assert.notEqual(canonical({ a: 1 }), canonical({ a: 1, b: undefined }));
  assert.deepEqual(diffSnapshots({ x: before }, { x: after }), [
    'x: ast gained key "kind"',
    'x: spec gained key "kind"',
  ]);
});

test("regenerating refuses when CI is set and writes nothing", async () => {
  const before = await readFile(baselinePath, "utf8");
  for (const flag of ["--update", "--freeze"]) {
    let output = "";
    const code = await main([flag], { CI: "true" }, (s) => (output += s));
    assert.equal(code, 2);
    assert.match(output, /Refusing to rewrite the kind baseline/);
  }
  assert.equal(await readFile(baselinePath, "utf8"), before);
  assert.throws(() => parseArgs(["--nope"]), /Unknown argument/);
});
