// DG-369: "Duplicate and animate" in the Slides view's filmstrip (src/story-editor/filmstrip.tsx,
// `filmstripOperations` in src/story-editor/slide-actions.ts). Its one operation is the
// storyline's (`duplicateScene` with `autoAnimate`), it writes the RS-32 duplicate-slide fixture
// byte for byte through the editor's own path, and the copy pairs every box and primitive with
// its source by id (identity contract sections 6 and 10), so Play morphs from one to the other.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
const actions = await server.ssrLoadModule(
  `${root}src/story-editor/slide-actions.ts`,
);
const { FILMSTRIP_LABELS } = await server.ssrLoadModule(
  `${root}src/story-editor/filmstrip.tsx`,
);
const { pairScenes } = await server.ssrLoadModule(
  `${root}src/story-player/stage/scene-elements.ts`,
);
const { manifest } = parseTemplate(
  await read("pack/neutral/workspace/templates/corporate.story-template.yaml"),
);
const contract = contractFromManifest(manifest);
const base = await read("tests/fixtures/stories-rework/base.md");
const fixture = JSON.parse(
  await read("tests/fixtures/stories-rework/operations/duplicate-slide.json"),
);
const ctx = { layouts: ["title-content"], layout: null, route: null };

test("the filmstrip offers Duplicate and animate beside Duplicate", () => {
  assert.equal(FILMSTRIP_LABELS.duplicateAnimate, "Duplicate and animate");
  assert.equal(FILMSTRIP_LABELS.duplicate, "Duplicate slide");
});

test("Duplicate and animate is the storyline's one operation: duplicateScene with autoAnimate", () => {
  assert.deepEqual(
    actions.filmstripOperations(base, "duplicate-animate", "s-overview", ctx),
    [{ op: "duplicateScene", id: "s-overview", autoAnimate: true }],
  );
  // Plain Duplicate stays a copy without auto-animate.
  assert.deepEqual(
    actions.filmstripOperations(base, "duplicate", "s-overview", ctx),
    [{ op: "duplicateScene", id: "s-overview" }],
  );
});

test("Duplicate and animate writes the duplicate-slide fixture byte for byte", async () => {
  const [op] = fixture.operations;
  assert.equal(op.autoAnimate, true);
  const result = actions.applyEditorOperations(
    base,
    actions.filmstripOperations(base, "duplicate-animate", op.id, ctx),
  );
  assert.equal(result.ok, true, result.message);
  assert.equal(result.text, await read(fixture.after));
});

test("the copy pairs every box and primitive with its source by id", () => {
  const result = actions.applyEditorOperations(
    base,
    actions.filmstripOperations(base, "duplicate-animate", "s-overview", ctx),
  );
  const { tree } = compilePresentation(result.text, contract, null, {
    purpose: "save",
  });
  const dom = new JSDOM("<!doctype html><body></body>");
  const host = (id) => {
    const slide = tree.slides.find((s) => s.id === id);
    const el = dom.window.document.createElement("section");
    el.attachShadow({ mode: "open" }).innerHTML =
      `<div class="sv-canvas">${renderSlide(slide, manifest)}</div>`;
    dom.window.document.body.append(el);
    return el;
  };
  const source = host("s-overview");
  const copy = host("s-overview-2");
  assert.equal(
    tree.slides.find((s) => s.id === "s-overview-2")?.["auto-animate"],
    true,
  );
  const ids = Array.from(
    source.shadowRoot.querySelectorAll("[data-id]"),
    (el) => el.getAttribute("data-id"),
  );
  assert.ok(ids.length > 0, "the source has elements with ids");
  const pairing = pairScenes(source, copy);
  assert.deepEqual(
    pairing.pairs
      .filter(([, , rule]) => rule === "id")
      .map(([a, b]) => [a.getAttribute("data-id"), b.getAttribute("data-id")]),
    ids.map((id) => [id, id]),
  );
  assert.deepEqual(pairing.enter, []);
  assert.deepEqual(pairing.leave, []);
});
