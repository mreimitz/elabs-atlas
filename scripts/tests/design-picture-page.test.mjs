/**
 * DG-552: the page the render service draws a design draft's sample from. The server writes the
 * address and the page reads it, so both are held against each other here; then the page itself:
 * that it reads the draft's preview first and draws only a sample the preview names, in the
 * draft's theme and the scheme the address asks for, when it says it is ready, and what it says
 * when it cannot draw. Stories and documents are drawn by their own print paths, which their own
 * tests and the browser checks cover; the diagram's picture stands for them here.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/design-picture-page.test.mjs
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import {
  DESIGN_PICTURE_THEMES,
  designPicturePageUrl,
} from "../../server/managed/story-exports.mjs";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";

// The page draws outside a test's `act`.
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const DRAFT = "11111111-1111-4111-8111-111111111111";
const DESIGN = "22222222-2222-4222-8222-222222222222";
const DIAGRAM = "33333333-3333-4333-8333-333333333333";
const REVISION = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const THEME = {
  name: "harbour",
  colors: { accent: "#0b6e4f" },
  artwork: { wave: { image: "a".repeat(64), format: "svg" } },
};

const { parseRoute, setManagedRoutes, toHash } = await loadSource(
  "src/routes/use-hash.ts",
);
const { DesignPictureRoute, pictureOf, DESIGN_PICTURE_LABELS } =
  await loadSource("src/reviews/design-picture-route.tsx");
const { replaceFigureRenderer } = await loadSource(
  "src/managed/figures/render-figure.tsx",
);

const signal = () => document.documentElement.dataset;
const pages = () => [...document.querySelectorAll("[data-render-page]")];

const sample = (overrides = {}) => ({
  kind: "diagram",
  documentId: DIAGRAM,
  title: "Order flow",
  publicationId: null,
  revisionId: REVISION,
  follows: true,
  ...overrides,
});

/** A theme draft's preview: one theme design with one diagram sample. */
const preview = (samples = [sample()]) => ({
  documentId: DRAFT,
  package: null,
  advice: null,
  designs: [
    {
      kind: "theme",
      name: "harbour",
      documentId: DESIGN,
      change: "changed",
      version: "2.0.0",
      previousVersion: "1.0.0",
      manifest: {},
      theme: "t1",
      contract: null,
      samples,
    },
  ],
  themes: [{ id: "t1", theme: THEME }],
  omitted: 0,
  chosenSamples: [],
  maySetSamples: true,
});

/** A client that answers the preview read and records every read asked of it. */
function reader(answer) {
  const reads = [];
  return {
    reads,
    getDesignDraftPreview: async (id) => {
      reads.push(["preview", id]);
      if (answer instanceof Error) throw answer;
      return typeof answer === "function" ? answer() : answer;
    },
    getRevision: async (...read) => {
      reads.push(["revision", ...read.slice(0, 2)]);
      throw new Error("not read here");
    },
    getPublicationSnapshot: async (id) => {
      reads.push(["publication", id]);
      throw new Error("not read here");
    },
  };
}

/** A figure renderer that draws a fixed picture and records what it was asked. */
function figures() {
  const asked = [];
  const held = [];
  const figure = { url: "blob:figure-1", width: 800, height: 450 };
  replaceFigureRenderer({
    render: async (request) => {
      asked.push(request);
      return figure;
    },
    peek: () => undefined,
    hold: (shown) => {
      held.push(shown);
      return () => held.splice(held.indexOf(shown), 1);
    },
    clear: () => {},
  });
  return { asked, held };
}

let left = () => {};
afterEach(() => {
  left();
  replaceFigureRenderer(null);
});

/** Mounts the page; `left` takes it down again. */
function open(address, client) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let open = true;
  left = () => {
    if (!open) return;
    open = false;
    root.unmount();
    host.remove();
  };
  root.render(h(DesignPictureRoute, { address, client }));
}

async function until(done, what) {
  for (let tries = 0; tries < 400; tries += 1) {
    if (done()) return;
    await new Promise((next) => setTimeout(next, 25));
  }
  assert.fail(`waited too long for ${what}`);
}
const settled = () =>
  until(
    () => ["ready", "failed"].includes(signal().renderState),
    "the render signal",
  );

const address = (theme = "light") => ({
  draft: DRAFT,
  design: DESIGN,
  sample: DIAGRAM,
  theme,
});

test("the page reads every address the server writes, and writes it the same", () => {
  setManagedRoutes(true);
  for (const theme of DESIGN_PICTURE_THEMES) {
    const url = designPicturePageUrl({
      draftId: DRAFT,
      designId: DESIGN,
      sampleId: DIAGRAM,
      theme,
    });
    const hash = url.slice(1);
    const route = parseRoute(hash);
    assert.deepEqual(route, { kind: "design-picture", ...address(theme) });
    assert.equal(toHash(route), hash);
  }
});

test("an address that names no draft, design, sample or scheme exactly is no picture page", () => {
  setManagedRoutes(true);
  const good = `#design-picture/${DRAFT}&design=${DESIGN}&sample=${DIAGRAM}&theme=dark`;
  assert.equal(parseRoute(good).kind, "design-picture");
  for (const bad of [
    `#design-picture/${DRAFT}`,
    `#design-picture/${DRAFT}&design=${DESIGN}&theme=dark`,
    `#design-picture/${DRAFT}&design=${DESIGN}&sample=${DIAGRAM}`,
    `#design-picture/${DRAFT}&design=${DESIGN}&sample=${DIAGRAM}&theme=sepia`,
    `#design-picture/harbour&design=${DESIGN}&sample=${DIAGRAM}&theme=dark`,
    `#design-picture/${DRAFT}&design=${"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".toUpperCase()}&sample=${DIAGRAM}&theme=dark`,
    `#design-picture/${DRAFT}&sample=${DIAGRAM}&design=${DESIGN}&theme=dark`,
    `${good}&extra=1`,
  ])
    assert.notEqual(parseRoute(bad).kind, "design-picture", bad);
  setManagedRoutes(false);
  assert.notEqual(parseRoute(good).kind, "design-picture", "without a session");
  setManagedRoutes(true);
});

test("the picture is the design, sample and theme the preview names, or none", () => {
  const read = preview();
  const picked = pictureOf(read, address());
  assert.equal(picked.design.documentId, DESIGN);
  assert.equal(picked.sample.documentId, DIAGRAM);
  assert.equal(picked.theme, THEME);
  assert.equal(pictureOf(read, { design: OTHER, sample: DIAGRAM }), null);
  assert.equal(pictureOf(read, { design: DESIGN, sample: OTHER }), null);
  assert.equal(pictureOf({ ...read, themes: [] }, address()), null);
});

test("a diagram is drawn in the draft's theme and the scheme asked, as one page", async () => {
  for (const theme of DESIGN_PICTURE_THEMES) {
    const { asked, held } = figures();
    const client = reader(preview());
    open(address(theme), client);
    await until(() => pages().length === 1, "the picture");
    assert.equal(signal().renderState, "loading", "not ready before it shows");
    assert.deepEqual(client.reads, [["preview", DRAFT]]);
    assert.deepEqual(asked, [
      {
        part: {
          documentId: DIAGRAM,
          revisionId: REVISION,
          publicationId: null,
        },
        lens: "technical",
        theme,
        contentTheme: THEME,
        artwork: THEME.artwork,
      },
    ]);
    assert.equal(held.length, 1, "the shown picture is held");
    const [page] = pages();
    assert.equal(page.dataset.renderPage, "0");
    assert.equal(page.dataset.scene, "figure");
    assert.equal(page.dataset.renderKind, "slide");
    const picture = page.querySelector("img");
    assert.equal(picture.getAttribute("src"), "blob:figure-1");
    assert.equal(picture.getAttribute("alt"), "Order flow");
    picture.dispatchEvent(new window.Event("load"));
    await settled();
    assert.equal(signal().renderState, "ready");
    assert.match(
      document.querySelector('[data-slot="design-picture"] style').textContent,
      /@page \{ size: 800px 450px; margin: 0; \}/,
    );
    left();
    await until(() => pages().length === 0, "the picture to go");
    assert.equal(signal().renderState, undefined, "no stale ready");
    assert.equal(held.length, 0, "released once the page is left");
  }
});

test("a refused preview, or one that no longer names the sample, fails and says why", async () => {
  const refused = Object.assign(new Error("This design was not found."), {
    status: 404,
  });
  for (const [answer, code, words] of [
    [refused, "http-404", /^This design was not found\.$/],
    [preview([]), "failed", new RegExp(`^${DESIGN_PICTURE_LABELS.missing}$`)],
    [
      preview([sample({ documentId: OTHER })]),
      "failed",
      new RegExp(`^${DESIGN_PICTURE_LABELS.missing}$`),
    ],
  ]) {
    const { asked } = figures();
    const client = reader(answer);
    open(address(), client);
    await settled();
    assert.equal(signal().renderState, "failed");
    assert.equal(signal().renderError, code);
    await until(() => document.querySelector('[role="alert"]'), "the message");
    assert.match(document.querySelector('[role="alert"]').textContent, words);
    assert.equal(pages().length, 0, "nothing to photograph");
    assert.deepEqual(client.reads, [["preview", DRAFT]], "nothing else read");
    assert.equal(asked.length, 0, "nothing drawn");
    left();
    assert.equal(signal().renderState, undefined);
    assert.equal(signal().renderError, undefined);
  }
});

test("a page left while it reads never reports ready", async () => {
  const { asked } = figures();
  let answer;
  const client = reader(
    () =>
      new Promise((resolve) => {
        answer = () => resolve(preview());
      }),
  );
  open(address(), client);
  await until(() => answer, "the read");
  left();
  answer();
  await new Promise((next) => setTimeout(next, 300));
  assert.equal(signal().renderState, undefined);
  assert.equal(asked.length, 0, "nothing drawn");
  assert.equal(pages().length, 0);
});
