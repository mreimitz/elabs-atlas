/**
 * DG-533 D3: what search indexes of a whiteboard (src/spec/search-fields.ts and
 * src/spec/search-parts.ts). The authored text is indexed: sticky and text bodies, shape and
 * connector labels, frame and layout titles, step titles and captions, area names. Geometry,
 * ink, colors and a placement's asset and part are not. Frames and layouts are `element` parts,
 * steps `step` parts (no new part type: the contract's `SearchPart.type` enum is unchanged), so
 * the part links open the object or step (server/managed/search-query.mjs `partLink`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { searchPartsOfText, searchIndexOfText } = await load(
  "src/spec/search-parts.ts",
);
const { searchIndexText, searchFieldsOfText, matchDocumentText } = await load(
  "src/spec/search-fields.ts",
);

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

test("a whiteboard's parts are its authored text, frames and steps first-class", () => {
  const parts = searchPartsOfText(small, "whiteboard");
  const row = (id) => parts.find((p) => p.id === id);
  assert.deepEqual(
    parts.map((p) => [p.type, p.id]),
    [
      ["element", "f-ingest"],
      ["element", "f-store"],
      ["step", "st-1"],
      ["step", "st-2"],
      ["step", "st-3"],
      ["element", null],
      ["element", "n1"],
      ["element", "n2"],
      ["element", "s-api"],
      ["element", "c-calls"],
      ["element", "t-note"],
      ["element", "s-db"],
      ["element", "n3"],
    ],
  );
  assert.equal(row("f-ingest").label, "Ingest path");
  assert.equal(row("st-1").label, "Where requests enter");
  assert.match(row("st-3").body, /storage keeps events for 30 days/i);
  assert.match(row("n1").body, /latency budget is 200 ms/i);
  assert.equal(row("s-api").label, "Ingest API");
  assert.match(row("c-calls").body, /writes/i);
  assert.equal(parts.find((p) => p.id === null).label, "Hot path");
  // Never the placement's asset or part, never geometry, colors or ink.
  const all = JSON.stringify(parts);
  for (const absent of [
    "doc-7f3a91",
    "event-model",
    "p-schema",
    "i-mark",
    "note-2",
    "accent",
    "760",
  ])
    assert.equal(all.includes(absent), false, absent);
});

test("the body text and the matcher find the same authored words", () => {
  const body = searchIndexText(small, "whiteboard");
  assert.equal(searchIndexOfText(small, "whiteboard").bodyText, body);
  for (const word of [
    "latency",
    "retries",
    "ingest api",
    "storage",
    "30 days",
    "hot path",
    "requests enter",
  ])
    assert.equal(body.includes(word), true, word);
  for (const absent of ["doc-7f3a91", "event-model", "accent-2"])
    assert.equal(body.includes(absent), false, absent);
  const fields = searchFieldsOfText(small, "whiteboard");
  assert.equal(fields.description, "");
  assert.equal(
    matchDocumentText({
      title: "Ingest review",
      text: small,
      kind: "whiteboard",
      query: "latency budget",
    })?.titleMatch,
    false,
  );
  assert.equal(
    matchDocumentText({
      title: "Ingest review",
      text: small,
      kind: "whiteboard",
      query: "doc-7f3a91",
    }),
    null,
  );
});

test("DG-537: a placement adds nothing to the index, whatever keys it carries", () => {
  const asset = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
  const placement = (extra = "") =>
    `  - { id: p1, type: placement, asset: ${asset}, part: zebrascene, resolution: live, box: { x: 0, y: 900, w: 480, h: 320 }${extra} }\n`;
  const withPlacement = (extra) =>
    small.replace("areas:\n", `${placement(extra)}areas:\n`);
  // The stored format holds no word of the source; a key that did would still add nothing.
  for (const text of [
    withPlacement(),
    withPlacement(
      ", title: Zebraword, label: Zebraword, text: Zebraword, alt: Zebraword, caption: Zebraword, name: Zebraword",
    ),
  ]) {
    assert.notEqual(text, small);
    assert.deepEqual(
      searchIndexOfText(text, "whiteboard"),
      searchIndexOfText(small, "whiteboard"),
    );
    for (const query of ["zebraword", "zebrascene", asset, "p1"])
      assert.equal(
        matchDocumentText({
          title: "Ingest review",
          text,
          kind: "whiteboard",
          query,
        }),
        null,
        query,
      );
  }
});

test("a parseable board with unreadable objects indexes only the valid ones", () => {
  const text = [
    "whiteboard: '1'",
    "objects:",
    "  - 7",
    "  - null",
    "  - { id: bad, type: sticky, text: 5 }",
    "  - { id: good, type: sticky, box: { x: 0, y: 0, w: 100, h: 100 }, text: Keep this sentence }",
    "",
  ].join("\n");
  const parts = searchPartsOfText(text, "whiteboard");
  assert.deepEqual(
    parts.map((p) => [p.type, p.id]),
    [["element", "good"]],
  );
  const body = searchIndexText(text, "whiteboard");
  assert.equal(body.includes("keep this sentence"), true);
  assert.equal(body.includes("5"), false);
  assert.deepEqual(searchPartsOfText("objects: [", "whiteboard"), []);
  assert.equal(searchIndexText("- a\n- b\n", "whiteboard"), "");
});
