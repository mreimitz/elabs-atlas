/**
 * DG-542: the page the render service photographs or prints for a whiteboard export. The server
 * writes the address (server/managed/whiteboard-exports.mjs `boardExportPageUrl`) and the page
 * reads it, so both are held against each other here; then the page itself: the version it reads,
 * the sheets it draws, what an export leaves out, and when it says it is ready.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/whiteboard-export-page.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { boardExportPageUrl } from "../../server/managed/whiteboard-exports.mjs";
import { WHITEBOARD_EXPORT_LONG_SIDE } from "../../src/spec/whiteboard-export.mjs";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";

// The page draws outside a test's `act`.
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const BOARD = "11111111-1111-4111-8111-111111111111";
const REVISION = "22222222-2222-4222-8222-222222222222";
const PUBLICATION = "33333333-3333-4333-8333-333333333333";
const SMALL = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

const { parseRoute, setManagedRoutes, toHash } = await loadSource(
  "src/routes/use-hash.ts",
);
const { BoardExportRoute, boardExportSheets } = await loadSource(
  "src/whiteboard/export/board-export-route.tsx",
);
const { sceneOfText } = await loadSource("src/whiteboard/scene.ts");
const { themeName } = await loadSource("src/themes/app-theme.ts");

const signal = () => document.documentElement.dataset;
const pages = () => [...document.querySelectorAll("[data-render-page]")];
const sheets = () => [
  ...document.querySelectorAll('[data-slot="board-export-sheet"]'),
];

function reader(answer) {
  const reads = [];
  const take = async (...read) => {
    reads.push(read);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return {
    reads,
    getRevision: async (id, revision) => ({
      yaml: await take("revision", id, revision),
    }),
    getPublicationSnapshot: async (id) => ({
      snapshot: { root: { yaml: await take("publication", id) } },
    }),
  };
}

let left = () => {};
afterEach(() => left());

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
  root.render(h(BoardExportRoute, { address, client }));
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
  const box = { x: -200, y: -100.5, w: 760, h: 520.25 };
  for (const [version, named] of [
    [{ revisionId: REVISION }, { revision: REVISION }],
    [
      { revisionId: null, publicationId: PUBLICATION },
      { publication: PUBLICATION },
    ],
  ])
    for (const theme of ["light", "dark"])
      for (const [what, read] of [
        [
          { png: { box, width: 1520, height: 1041 } },
          { format: "png", box, width: 1520, height: 1041 },
        ],
        [
          { pages: ["s0", "f1", "s2"] },
          { format: "pdf", pages: ["s0", "f1", "s2"] },
        ],
      ]) {
        const hash = boardExportPageUrl(BOARD, {
          ...version,
          theme,
          ...what,
        }).slice(1);
        const route = parseRoute(hash);
        assert.deepEqual(route, {
          kind: "board-export",
          id: BOARD,
          ...named,
          theme,
          ...read,
        });
        assert.equal(toHash(route), hash);
      }
});

test("an address that names no single version, a size past the long side or a bad page is no export page", () => {
  setManagedRoutes(true);
  const head = `#board-export/${BOARD}&revision=${REVISION}&theme=light`;
  const longest = `${head}&png=0,0,10,10&size=${WHITEBOARD_EXPORT_LONG_SIDE}x1`;
  assert.equal(parseRoute(longest).kind, "board-export");
  for (const bad of [
    `${head}&png=0,0,10,10&size=${WHITEBOARD_EXPORT_LONG_SIDE + 1}x1`,
    `${head}&png=0,0,10,10&size=0x10`,
    `${head}&png=0,0,10&size=10x10`,
    `${head}&pdf=`,
    `${head}&pdf=f01`,
    `${head}&pdf=x1`,
    `${head}&pdf=${Array.from({ length: 31 }, () => "f0").join(",")}`,
    `#board-export/${BOARD}&theme=light&pdf=f0`,
    `#board-export/${BOARD}&revision=head&theme=light&pdf=f0`,
    `#board-export/board&revision=${REVISION}&theme=light&pdf=f0`,
    `#board-export/${BOARD}&revision=${REVISION}&theme=sepia&pdf=f0`,
    `${head}&pdf=f0&extra=1`,
  ])
    assert.notEqual(parseRoute(bad).kind, "board-export", bad);
  setManagedRoutes(false);
  assert.notEqual(
    parseRoute(longest).kind,
    "board-export",
    "without a session",
  );
  setManagedRoutes(true);
});

test("PDF pages carry the frame's label, or the step's name and caption, in the asked order", () => {
  const read = sceneOfText(SMALL);
  assert.ok(read.ok);
  const found = boardExportSheets(read.scene, ["s0", "f0", "s2"]);
  assert.deepEqual(
    found.map(({ key, title, caption }) => ({ key, title, caption })),
    [
      {
        key: "s0",
        title: "Where requests enter",
        caption: "The ingest API takes every write.",
      },
      { key: "f0", title: found[1].title, caption: "" },
      {
        key: "s2",
        title: found[2].title,
        caption: "Storage keeps events for 30 days.",
      },
    ],
  );
  assert.ok(found[1].title.length > 0);
  assert.deepEqual(found[1].box, { x: -200, y: -100, w: 760, h: 520 });
  assert.throws(
    () => boardExportSheets(read.scene, ["s0", "f9"]),
    (error) => error.code === "target-missing",
  );
});

test("a PNG page reads only its version and offers one sheet of the address's size", async () => {
  setManagedRoutes(true);
  for (const [version, read, theme] of [
    [{ revision: REVISION }, ["revision", BOARD, REVISION], "dark"],
    [{ publication: PUBLICATION }, ["publication", PUBLICATION], "light"],
  ]) {
    const client = reader(SMALL);
    open(
      {
        id: BOARD,
        ...version,
        theme,
        format: "png",
        box: { x: -200, y: -100, w: 760, h: 520 },
        width: 1520,
        height: 1040,
      },
      client,
    );
    await settled();
    assert.equal(signal().renderState, "ready", signal().renderError);
    assert.deepEqual(client.reads, [read]);
    const [page, ...others] = pages();
    assert.equal(others.length, 0);
    assert.equal(page.style.width, "1520px");
    assert.equal(page.style.height, "1040px");
    // The theme is set on the page's own box, never on the document.
    assert.equal(page.closest("[data-theme]")?.dataset.theme, themeName(theme));
    assert.equal(document.documentElement.dataset.theme, undefined);
    const picture = page.querySelector('[data-slot="board-export-picture"]');
    assert.equal(picture.getAttribute("viewBox"), "-200 -100 760 520");
    left();
    await until(() => pages().length === 0, "the drawing to go");
    assert.equal(signal().renderState, undefined, "no stale ready");
  }
});

test("DG-542 M29: a connector's label is one plain run of text on a plate, and a connector leaving the frame ends inside it with an arrowhead", async () => {
  setManagedRoutes(true);
  // The frame "Ingest path" (x -200 to 560): "writes" runs from the Ingest API out to the
  // Event store in the frame "Storage".
  open(
    {
      id: BOARD,
      revision: REVISION,
      theme: "dark",
      format: "png",
      box: { x: -200, y: -100, w: 760, h: 520 },
      width: 1520,
      height: 1040,
    },
    reader(SMALL),
  );
  await settled();
  assert.equal(signal().renderState, "ready", signal().renderError);
  const connector = document.querySelector(
    '[data-slot="board-export-picture"] [data-whiteboard-item="connector"][data-id="c-calls"]',
  );
  assert.ok(connector, "the connector is drawn");
  // A PDF writes stroked letters into its text a second time ("wwrriitteess"): the label is
  // drawn once, unstroked, with the canvas colour behind it as a plate.
  const texts = [...connector.querySelectorAll("text")];
  assert.deepEqual(
    texts.map((text) => text.textContent),
    ["writes"],
  );
  for (const text of texts)
    assert.doesNotMatch(
      text.getAttribute("style") ?? "",
      /stroke|paint-order/,
      "no stroke round the letters",
    );
  assert.ok(
    connector.querySelector('[data-slot="whiteboard-label-plate"]'),
    "a plate behind the label",
  );
  // The connector stops 24 units inside the frame's right edge (560), its arrowhead's tip there.
  const arrow = connector.querySelector("polygon");
  assert.ok(arrow, "an arrowhead at the end inside the frame");
  const [tip] = arrow
    .getAttribute("points")
    .split(" ")
    .map((point) => point.split(",").map(Number));
  assert.ok(Math.abs(tip[0] - 536) < 0.001, String(tip));
  assert.ok(Math.abs(tip[1] - 100) < 0.001, String(tip));
});

test("DG-542 M29: a connector coming into the frame keeps only its own arrowhead, and its label stays clear of the shape it reaches", async () => {
  setManagedRoutes(true);
  // The frame "Storage" (x 640 to 1160): "writes" comes in from the Ingest API outside it and
  // ends at the Event store's left side (700, 100), with the arrowhead it was drawn with.
  open(
    {
      id: BOARD,
      revision: REVISION,
      theme: "light",
      format: "png",
      box: { x: 640, y: -100, w: 520, h: 520 },
      width: 1040,
      height: 1040,
    },
    reader(SMALL),
  );
  await settled();
  assert.equal(signal().renderState, "ready", signal().renderError);
  const connector = document.querySelector(
    '[data-slot="board-export-picture"] [data-whiteboard-item="connector"][data-id="c-calls"]',
  );
  assert.ok(connector, "the connector is drawn");
  // No second head pointing out of the frame: that read as a two-headed stub.
  const arrows = [...connector.querySelectorAll("polygon")];
  assert.equal(arrows.length, 1, "one arrowhead");
  const [tip] = arrows[0]
    .getAttribute("points")
    .split(" ")
    .map((point) => point.split(",").map(Number));
  assert.ok(Math.abs(tip[0] - 700) < 0.001, String(tip));
  assert.ok(Math.abs(tip[1] - 100) < 0.001, String(tip));
  // The end without a head stops 8 units inside the frame (648), so the label's plate ends before
  // the Event store's outline.
  const plate = connector.querySelector('[data-slot="whiteboard-label-plate"]');
  const right =
    Number(plate.getAttribute("x")) + Number(plate.getAttribute("width"));
  assert.ok(right < 700, `the plate ends at ${right}`);
});

test("a PDF page draws one sheet per page in order, and a page naming nothing fails the job", async () => {
  open(
    {
      id: BOARD,
      revision: REVISION,
      theme: "light",
      format: "pdf",
      pages: ["s0", "f1"],
    },
    reader(SMALL),
  );
  await settled();
  assert.equal(signal().renderState, "ready", signal().renderError);
  const drawn = sheets();
  assert.equal(drawn.length, 2);
  assert.match(drawn[0].textContent, /Where requests enter/);
  assert.match(drawn[0].textContent, /The ingest API takes every write\./);
  assert.equal(drawn[0].style.breakAfter, "page");
  assert.equal(drawn[1].style.breakAfter, "auto");
  left();

  open(
    {
      id: BOARD,
      revision: REVISION,
      theme: "light",
      format: "pdf",
      pages: ["f7"],
    },
    reader(SMALL),
  );
  await settled();
  assert.equal(signal().renderState, "failed");
  assert.equal(signal().renderError, "target-missing");
  assert.equal(sheets().length, 0);
  left();
  assert.equal(signal().renderState, undefined);
});
