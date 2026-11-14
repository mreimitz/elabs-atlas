import { test } from "node:test";
import assert from "node:assert/strict";
import { editComponentLink } from "../../server/managed/component-edit.mjs";
import { parseDocument } from "yaml";
test("managed component append preserves exact BOM/comments/CRLF and unrelated edges", () => {
  const yaml =
    '\ufeff# comment  \r\ndiagram: "1"\r\nnodes:\r\n  - id: component\r\n    label: Exact  \r\nedges: [] # tail\r\n';
  const changed = editComponentLink(yaml, "ws/components/Selected.yml");
  assert.ok(changed.startsWith(yaml.slice(0, yaml.indexOf("edges:"))));
  assert.ok(changed.endsWith("edges: [] # tail\r\n"));
  const parsed = parseDocument(changed);
  assert.equal(parsed.errors.length, 0);
  assert.equal(
    parsed.get("nodes").items[1].get("ref"),
    "ws/components/Selected",
  );
  assert.equal(parsed.get("nodes").items[1].get("id"), "component_1");
});
test("component edit denies malformed, aliases, duplicate keys and unavailable insertion ranges", () => {
  for (const yaml of [
    "nodes: [",
    "nodes: &nodes\n - *nodes\n",
    "nodes:\n - id: one\nnodes:\n - id: two\n",
  ])
    assert.throws(
      () => editComponentLink(yaml, "ws/components/Selected"),
      (e) => e.code === "invalid-input",
    );
});

test("empty and populated flow nodes get a bounded exact source insertion", () => {
  for (const yaml of [
    "diagram: 1\nnodes: [] # retained\n",
    "nodes: [{id: first}]\n",
  ]) {
    const changed = editComponentLink(yaml, "ws/components/Selected");
    assert.equal(parseDocument(changed).errors.length, 0);
    assert.ok(changed.includes("ws/components/Selected"));
  }
});
