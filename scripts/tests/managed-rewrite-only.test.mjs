// DG-315 (migration 072): before a folder proposal's approval writes a
// created revision whose text names the Public documents its Personal parts
// were published as, `assertRewriteOnly` maps every rewritten reference back
// and requires the submitted bytes exactly; anything else is refused.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  assertRewriteOnly,
  publicRevision,
} from "../../server/managed/public-copies.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const engine = await server.ssrLoadModule(`${root}src/spec/dialect/ws-refs.ts`);

const PART = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const COPY = "11111111-2222-4333-8444-555555555555";
const bytes = (text) => new Uint8Array(Buffer.from(text, "utf8"));
const submitted = [
  "# Notes",
  "",
  `::diagram{ref=ws/${PART}}`,
  `See ![sketch](ws/${PART}) and ::include{ref=ws/${OTHER}#section:Intro}`,
  "",
].join("\n");
const ids = new Map([[PART, COPY]]);
const refused = (fn) =>
  assert.throws(fn, (e) => e instanceof StoreError && e.code === "unavailable");

test("accepts the text that only names the Public document instead of the part", () => {
  const { sourceBytes } = publicRevision(
    engine,
    { sourceBytes: bytes(submitted), dependencies: [] },
    [],
    { ids, pins: new Map() },
  );
  assert.ok(Buffer.from(sourceBytes).toString("utf8").includes(COPY));
  assert.doesNotThrow(() =>
    assertRewriteOnly(engine, bytes(submitted), sourceBytes, ids),
  );
});

test("refuses a rewrite that changes anything else", () => {
  const rewritten = engine.rewriteWsRefs(submitted, { [PART]: COPY }).text;
  // One more character anywhere.
  refused(() =>
    assertRewriteOnly(engine, bytes(submitted), bytes(`${rewritten} `), ids),
  );
  // A changed word.
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(submitted),
      bytes(rewritten.replace("Notes", "Nodes")),
      ids,
    ),
  );
  // A reference the plan does not rewrite, switched too.
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(submitted),
      bytes(engine.rewriteWsRefs(rewritten, { [OTHER]: COPY }).text),
      ids,
    ),
  );
  // The submitted text unchanged although the plan rewrites the part:
  // equal once mapped back, so accepted (the database then holds the
  // submitted hash); a text naming the Public document already is refused,
  // since mapping back cannot tell the two apart.
  assert.doesNotThrow(() =>
    assertRewriteOnly(engine, bytes(submitted), bytes(submitted), ids),
  );
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(`${submitted}ws/${COPY}\n`),
      bytes(engine.rewriteWsRefs(`${submitted}ws/${COPY}\n`, ids).text),
      ids,
    ),
  );
});

test("refuses two parts standing for one Public document", () => {
  const both = new Map([
    [PART, COPY],
    [OTHER, COPY],
  ]);
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(submitted),
      bytes(engine.rewriteWsRefs(submitted, both).text),
      both,
    ),
  );
});
