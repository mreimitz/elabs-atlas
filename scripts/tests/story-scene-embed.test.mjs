/**
 * DG-224 (amendment 2026-10-31, S23): a story places one scene of another story on a slide
 * with `::scene{ref scene}` (the reference picker's slide form). The story compiler reads it
 * as an embed leaf: its reference is named for loading, and `scene` is one of its attributes,
 * not an unknown one.
 */
import assert from "node:assert/strict";
import test from "node:test";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  compilePresentation,
  presentationReferences,
} from "../../server/managed/story-compile.mjs";
import { EMBED_LEAVES } from "../../server/managed/story-source.mjs";

const OTHER = "00000000-0000-4000-8000-000000000071";
const text = `---\nkind: customer-pitch\ntemplate: corporate\ntitle: "A host story"\ncustomer: ""\n---\n\n--- {#s-one}\n# One\n\n::scene{#e-one ref=ws/${OTHER} scene=sc-arch}\n`;

test("a scene of another story is an embed leaf whose reference is named", () => {
  assert.ok(EMBED_LEAVES.includes("scene"));
  assert.deepEqual(presentationReferences(text), [
    { ref: `ws/${OTHER}`, directive: "scene", slide: "s-one", line: 11 },
  ]);
});

test("`scene` is an attribute of ::scene, and the slide holds the embed", () => {
  const { diagnostics, tree, references } = compilePresentation(text, contract);
  const errors = diagnostics.filter((d) => d.severity === "error");
  assert.deepEqual(
    errors.map((d) => `${d.code} ${d.message}`),
    [],
    "no unknown directive or attribute",
  );
  assert.deepEqual(references, [
    { ref: `ws/${OTHER}`, directive: "scene", slide: "s-one", line: 11 },
  ]);
  const json = JSON.stringify(tree);
  assert.match(json, /"type":"embed","name":"scene"|"name":"scene"/);
  assert.match(json, /"scene":"sc-arch"/);
});
