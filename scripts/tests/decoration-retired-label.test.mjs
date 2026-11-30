/**
 * DG-328 E2d: the inline document editor's decoration naming a piece the design retired says so,
 * naming the piece (chip: short, form: the problems list's message); a ref naming no piece at all
 * keeps "No design piece by this name". The Design shelf message of the server's `bad-ref`
 * warning points to Design › Artwork, where the shelf moved.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inspectDocument } from "../../server/managed/document-inspection.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
const V = await server.ssrLoadModule(
  "/src/document-editor/views/decoration-view.tsx",
);
const O = await server.ssrLoadModule("/src/catalog/design-overrides.ts");
const C = await server.ssrLoadModule("/src/catalog/catalog-source.ts");
const R = await server.ssrLoadModule("/src/managed/retired-artwork.ts");

const state = {
  pieces: [],
  layouts: {},
  added: [],
  retired: [
    {
      slug: "swoosh",
      label: null,
      revision: null,
      mediaType: null,
      changedAt: null,
      canUndo: false,
    },
  ],
  editable: false,
};
const realFetch = globalThis.fetch;
before(async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify(state), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: '"1"' },
    });
  C.setCatalogSession(true);
  await O.designOverrides.load();
});
after(async () => {
  globalThis.fetch = realFetch;
  C.setCatalogSession(false);
  await server.close();
});

const form = (ref) =>
  renderToStaticMarkup(
    h(V.DecorationForm, { attributes: { ref }, onChange() {} }),
  );

test("a decoration naming a retired piece says it is retired, naming the piece", () => {
  const name = R.pieceName("swoosh");
  const text = V.unknownPieceText("design/swoosh");
  assert.equal(
    text.chip,
    `${name} is retired from the theme's artwork: nothing is drawn`,
  );
  assert.equal(text.message, R.retiredDecorationMessage(name));
  assert.doesNotMatch(text.chip, /No design piece by this name/);
  const html = form("design/swoosh");
  // React escapes the apostrophe in markup; the text is otherwise exactly the message.
  assert.ok(
    html.includes(R.retiredDecorationMessage(name).replaceAll("'", "&#x27;")),
    html,
  );
  assert.doesNotMatch(html, /No design piece by this name/);
});

test("a ref naming no piece keeps 'No design piece by this name'", () => {
  for (const ref of ["design/no-such-piece", undefined, "nonsense"]) {
    const text = V.unknownPieceText(ref);
    assert.equal(text.chip, V.DECORATION_VIEW_LABELS.unknown);
    assert.equal(text.message, V.DECORATION_VIEW_LABELS.unknown);
  }
  assert.match(form("design/no-such-piece"), /No design piece by this name/);
});

test("the bad-ref warning points to Design › Artwork, not the removed Design shelf", () => {
  const text = "Intro.\n\n::decoration{ref=design/no-such-piece at=top}\n";
  const warning = inspectDocument(text).diagnostics.find(
    (d) => d.code === "bad-ref",
  );
  assert.ok(warning);
  assert.match(warning.message, /Design › Artwork lists the pieces\.$/);
  assert.doesNotMatch(warning.message, /shelf/);
});
