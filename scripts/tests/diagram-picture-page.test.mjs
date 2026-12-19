/**
 * DG-343: the page the render service photographs for an assistant's picture of a diagram
 * (MCP `diagram_render` with `picture: true`). The server writes the address and the page reads
 * it, so both are held against each other here; then the page itself: what it asks the figure
 * renderer for, when it says it is ready, and what it says when it cannot draw.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/diagram-picture-page.test.mjs
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import {
  DIAGRAM_PICTURE_THEMES,
  DIAGRAM_PICTURE_WIDTHS as SERVER_WIDTHS,
} from "../../server/managed/mcp/diagram-picture.mjs";
import { diagramPicturePageUrl } from "../../server/managed/story-exports.mjs";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";

// The page draws outside a test's `act`.
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const DIAGRAM = "11111111-1111-4111-8111-111111111111";
const REVISION = "22222222-2222-4222-8222-222222222222";

const { parseRoute, setManagedRoutes, toHash } = await loadSource(
  "src/routes/use-hash.ts",
);
const { DiagramPictureRoute, DIAGRAM_PICTURE_WIDTHS, DIAGRAM_PICTURE_LABELS } =
  await loadSource("src/managed/figures/diagram-picture-route.tsx");
const { replaceFigureRenderer } = await loadSource(
  "src/managed/figures/render-figure.tsx",
);

const signal = () => document.documentElement.dataset;
const pages = () => [...document.querySelectorAll("[data-render-page]")];

/** A figure renderer that answers `answer` (a figure, an Error or a function) and records what it was asked. */
function figures(answer = { url: "blob:figure-1", width: 800, height: 450 }) {
  const asked = [];
  const held = [];
  replaceFigureRenderer({
    render: async (request) => {
      asked.push(request);
      const value = typeof answer === "function" ? await answer() : answer;
      if (value instanceof Error) throw value;
      return value;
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
function open(address) {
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
  root.render(h(DiagramPictureRoute, { address }));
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

test("the page reads every address the server writes, and writes it the same", () => {
  setManagedRoutes(true);
  assert.deepEqual(
    { ...DIAGRAM_PICTURE_WIDTHS },
    { ...SERVER_WIDTHS },
    "the page draws at the widths the tool offers",
  );
  for (const width of Object.keys(SERVER_WIDTHS))
    for (const theme of DIAGRAM_PICTURE_THEMES) {
      const url = diagramPicturePageUrl(DIAGRAM, {
        revisionId: REVISION,
        width,
        theme,
      });
      const hash = url.slice(1);
      const route = parseRoute(hash);
      assert.deepEqual(route, {
        kind: "diagram-picture",
        id: DIAGRAM,
        revision: REVISION,
        width,
        theme,
      });
      assert.equal(toHash(route), hash);
    }
});

test("an address that names no single revision, width or theme is no picture page", () => {
  setManagedRoutes(true);
  const good = `#diagram-picture/${DIAGRAM}&revision=${REVISION}&width=full&theme=light`;
  assert.equal(parseRoute(good).kind, "diagram-picture");
  for (const bad of [
    `#diagram-picture/${DIAGRAM}`,
    `#diagram-picture/${DIAGRAM}&width=full&theme=light`,
    `#diagram-picture/${DIAGRAM}&publication=${REVISION}&width=full&theme=light`,
    `#diagram-picture/${DIAGRAM}&revision=head&width=full&theme=light`,
    `#diagram-picture/orders&revision=${REVISION}&width=full&theme=light`,
    `#diagram-picture/${DIAGRAM}&revision=${REVISION}&width=wide&theme=light`,
    `#diagram-picture/${DIAGRAM}&revision=${REVISION}&width=full&theme=sepia`,
    `#diagram-picture/${DIAGRAM}&theme=light&revision=${REVISION}&width=full`,
    `${good}&extra=1`,
  ])
    assert.notEqual(parseRoute(bad).kind, "diagram-picture", bad);
  setManagedRoutes(false);
  assert.notEqual(
    parseRoute(good).kind,
    "diagram-picture",
    "without a session",
  );
  setManagedRoutes(true);
});

test("the page draws only the revision it names, as one page, ready once the picture shows", async () => {
  for (const [width, theme] of [
    ["full", "light"],
    ["phone", "dark"],
  ]) {
    const { asked, held } = figures();
    open({ id: DIAGRAM, revision: REVISION, width, theme });
    await until(() => pages().length === 1, "the picture");
    assert.equal(signal().renderState, "loading", "not ready before it shows");
    assert.deepEqual(asked, [
      {
        part: {
          documentId: DIAGRAM,
          revisionId: REVISION,
          publicationId: null,
        },
        lens: "technical",
        theme,
      },
    ]);
    assert.equal(held.length, 1, "the shown picture is held");
    const [page] = pages();
    assert.equal(page.dataset.renderPage, "0");
    assert.equal(page.dataset.scene, "diagram");
    assert.equal(page.dataset.renderKind, "slide");
    assert.equal(page.style.width, `${DIAGRAM_PICTURE_WIDTHS[width]}px`);
    const picture = page.querySelector("img");
    assert.equal(picture.getAttribute("src"), "blob:figure-1");
    assert.equal(picture.getAttribute("alt"), DIAGRAM_PICTURE_LABELS.picture);
    picture.dispatchEvent(new window.Event("load"));
    await settled();
    assert.equal(signal().renderState, "ready");
    left();
    await until(() => pages().length === 0, "the picture to go");
    assert.equal(signal().renderState, undefined, "no stale ready");
    assert.equal(held.length, 0, "released once the page is left");
  }
});

test("a refused read or a picture that will not load fails the job and says why", async () => {
  const refused = Object.assign(new Error("This diagram was not found."), {
    status: 404,
  });
  figures(refused);
  open({ id: DIAGRAM, revision: REVISION, width: "full", theme: "light" });
  await settled();
  assert.equal(signal().renderState, "failed");
  assert.equal(signal().renderError, "http-404");
  await until(() => document.querySelector('[role="alert"]'), "the message");
  assert.equal(
    document.querySelector('[role="alert"]').textContent,
    "This diagram was not found.",
  );
  assert.equal(pages().length, 0, "nothing to photograph");
  left();
  assert.equal(signal().renderState, undefined);
  assert.equal(signal().renderError, undefined);

  figures();
  open({ id: DIAGRAM, revision: REVISION, width: "full", theme: "light" });
  await until(() => pages().length === 1, "the picture");
  pages()[0].querySelector("img").dispatchEvent(new window.Event("error"));
  await settled();
  assert.equal(signal().renderState, "failed");
  assert.equal(signal().renderError, "failed");
});

test("a page left while it draws never reports ready", async () => {
  let answer;
  const { held } = figures(
    () =>
      new Promise((resolve) => {
        answer = () => resolve({ url: "blob:late", width: 10, height: 10 });
      }),
  );
  open({ id: DIAGRAM, revision: REVISION, width: "full", theme: "light" });
  await until(() => answer, "the drawing");
  left();
  answer();
  await new Promise((next) => setTimeout(next, 300));
  assert.equal(signal().renderState, undefined);
  assert.equal(pages().length, 0);
  assert.equal(held.length, 0, "nothing held after the page is gone");
});
