// DG-181: `rewriteWsRefs` and `wsRefIdsOf`, the pure rewrite a folder publication applies to
// its documents' `ws/<id>` references so their Public copies name each other's copies.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { rewriteWsRefs, wsRefIdsOf } = await server.ssrLoadModule(
  `${root}src/spec/dialect/ws-refs.ts`,
);

const A = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const B = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const PA = "11111111-2222-4333-8444-555555555555";
const PB = "66666666-7777-4888-9999-aaaaaaaaaaaa";

test("rewrites Markdown directives, images and YAML refs, keeping every other byte", () => {
  const text = [
    "# Title",
    `::diagram{ref=ws/${A}}`,
    `::include{ref=ws/${B}#section:Intro}`,
    `![Picture](ws/${A})`,
    "```yaml",
    `ref: ws/${B} # comment`,
    "```",
    "",
  ].join("\r\n");
  const result = rewriteWsRefs(text, { [A]: PA, [B]: PB });
  assert.equal(result.count, 4);
  assert.equal(
    result.text,
    [
      "# Title",
      `::diagram{ref=ws/${PA}}`,
      `::include{ref=ws/${PB}#section:Intro}`,
      `![Picture](ws/${PA})`,
      "```yaml",
      `ref: ws/${PB} # comment`,
      "```",
      "",
    ].join("\r\n"),
  );
});

test("leaves references outside the map, path refs and look-alikes alone", () => {
  const text = [
    `ref: ws/${B}`,
    "ref: ws/components/gateway",
    `aws/${A}`,
    `x/ws/${A}`,
    `ws/${A}0`,
    `ws/${A}-x`,
    `_ws/${A}`,
  ].join("\n");
  const result = rewriteWsRefs(text, { [A]: PA });
  assert.equal(result.count, 0);
  assert.equal(result.text, text);
});

test("matches ids in any case and writes the mapped id in lower case", () => {
  const result = rewriteWsRefs(`ref: ws/${A.toUpperCase()}.yaml`, {
    [A.toUpperCase()]: PA.toUpperCase(),
  });
  assert.deepEqual(result, { text: `ref: ws/${PA}.yaml`, count: 1 });
});

test("accepts a Map and an empty map", () => {
  assert.deepEqual(rewriteWsRefs(`ws/${A}`, new Map([[A, PA]])), {
    text: `ws/${PA}`,
    count: 1,
  });
  assert.deepEqual(rewriteWsRefs(`ws/${A}`, {}), {
    text: `ws/${A}`,
    count: 0,
  });
});

test("refuses a map whose keys or values are not UUIDs, and non-text input", () => {
  assert.throws(() => rewriteWsRefs("x", { nope: PA }), TypeError);
  assert.throws(() => rewriteWsRefs("x", { [A]: "ws/other" }), TypeError);
  assert.throws(() => rewriteWsRefs("x", null), TypeError);
  assert.throws(() => rewriteWsRefs(1, {}), TypeError);
  assert.throws(() => wsRefIdsOf(undefined), TypeError);
});

test("wsRefIdsOf lists distinct ids in first-seen order", () => {
  assert.deepEqual(
    wsRefIdsOf(
      `ws/${B} ws/${A.toUpperCase()} ws/${B}#part:x aws/${PA} ws/components/x`,
    ),
    [B, A],
  );
});
