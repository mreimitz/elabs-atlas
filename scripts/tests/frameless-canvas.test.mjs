// DG-468 (owner decision 2026-11-29, "One frame everywhere"): `style: { canvas: none }` on
// architecture and marketecture draws no ground panel, and an embed the document frames draws its
// diagram without its ground. DG-467: the embed frame rules (`diagram-frame.ts`) and the
// document design's default (`figures.diagram-frame`).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";
import { validateDocumentDesign } from "../../server/managed/document-design.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const react = createRequire(import.meta.url)("react");
react.useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot();
const h = react.createElement;
const { module: m } = await runnerImport(
  join(root, "scripts/tests/helpers/frameless-canvas-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);

const check = (text) => m.checkText(text, m.ICON_NAMES, {});
const real = (result) =>
  result.issues.filter((i) => i.code !== "kind-not-implemented");

const MK = `diagram: "2"
kind: marketecture
title: Platform
regions:
  - id: apps
    type: band
    title: Applications
    children:
      - { id: portal, label: Customer portal }
`;
const ARCH = `diagram: "1"
title: Shop
zones:
  - id: cloud
    title: Cloud
    owner: customer
    children:
      - { id: api, title: API }
nodes:
  - { id: users, type: actor }
flows:
  - users -> api: orders
`;
const withKeys = (text, keys) =>
  text.replace(/^title: (.*)$/m, `title: $1\n${keys}`);

// ── Dialect ──────────────────────────────────────────────────────────────────────────

test("canvas none is accepted on architecture (v1 and v2) and marketecture", () => {
  for (const [name, text] of [
    ["marketecture", MK],
    ["architecture v1", ARCH],
    [
      "architecture v2",
      `diagram: "2"\nkind: architecture\ntitle: A\nnodes:\n  - { id: a, title: A }\n`,
    ],
  ]) {
    const r = check(withKeys(text, "style: { canvas: none }"));
    assert.deepEqual(real(r), [], name);
    assert.equal(r.ast.style.canvas, "none", name);
  }
});

test("canvas none on another kind is not-for-kind and is not read", () => {
  const r = check(
    `diagram: "2"\nkind: process\ntitle: P\nstyle: { canvas: none }\nlanes: []\n`,
  );
  assert.ok(
    real(r).some((i) => i.code === "not-for-kind" && i.path === "style.canvas"),
  );
  assert.equal(r.ast.style?.canvas, undefined);
});

test("the schemas describe default, dark and none plainly", async () => {
  const hover = m
    .schemasAt(["style", "canvas"], 'diagram: "1"\nstyle:\n  canvas: x\n')
    .map((s) => s.description ?? "")
    .join(" ");
  assert.match(hover, /default draws the diagram on a framed ground panel/);
  assert.match(hover, /none draws no ground panel at all/);
  assert.match(hover, /One frame per embed/);
});

// ── Style and paint ──────────────────────────────────────────────────────────────────

const resolve = (diagram) =>
  m.resolveStyle({
    theme: m.themeBindingFor(baseSchemes.light),
    diagram,
    profiles: m.BUILTIN_PROFILES,
  });

test("the resolved style carries canvas none, and its paint is a transparent ground only", () => {
  const plain = resolve(undefined);
  const none = resolve({ canvas: "none" });
  assert.equal(none.canvas, "none");
  const { canvas: _canvas, ...rest } = none;
  assert.deepEqual(rest, plain, "the lenses resolve exactly as without it");
  assert.deepEqual(m.canvasVariables("none"), { "--canvas": "transparent" });
  assert.deepEqual(m.canvasVariables(undefined), {});
});

const drawLive = (text) => {
  const compiled = m.compileText(text, { files: {}, catalog: undefined });
  const hadWindow = "window" in globalThis;
  globalThis.window ??= { matchMedia: () => ({ matches: true }) };
  try {
    return renderToStaticMarkup(
      h(
        m.ThemeProvider,
        {
          themes: m.appThemes,
          defaultTheme: baseSchemes.light,
          storageKey: null,
        },
        h(
          m.ReactFlowProvider,
          null,
          h(m.LiveCanvas, { compiled, picture: true }),
        ),
      ),
    );
  } finally {
    if (!hadWindow) delete globalThis.window;
  }
};

test("the live canvas paints no ground for canvas none, and today's ground without it", () => {
  for (const [name, base] of [
    ["marketecture", MK],
    ["architecture", ARCH],
  ]) {
    assert.match(
      drawLive(withKeys(base, "style: { canvas: none }")),
      /--canvas:transparent/,
      name,
    );
    assert.doesNotMatch(drawLive(base), /--canvas:transparent/, name);
  }
});

const sheet = (canvas) => {
  const data = {
    sheet: { rect: { x: 0, y: 0, width: 640, height: 360 }, aspect: 16 / 9 },
  };
  return renderToStaticMarkup(
    h(
      m.DiagramCanvasProvider,
      { canvas },
      h(m.SheetNode, { id: "sheet", data, selected: false, type: "mk/sheet" }),
    ),
  );
};

test("the slide's sheet keeps its box but draws no fill, border, radius or shadow on canvas none", () => {
  const framed = sheet(undefined);
  assert.match(framed, /rounded-2xl border/);
  assert.match(framed, /bg-\(--mk-sheet\)/);
  assert.match(framed, /shadow-sm/);
  const none = sheet("none");
  assert.match(none, /data-canvas="none"/);
  assert.doesNotMatch(none, /rounded|border|bg-|shadow/);
  assert.match(none, /width:640px;height:360px/);
  // A dark canvas keeps its sheet.
  assert.match(sheet("dark"), /rounded-2xl border/);
});

// ── One frame per embed ──────────────────────────────────────────────────────────────

test("withoutGround turns a default ground off in memory; dark, none and other kinds are kept", () => {
  const arch = { title: "A" };
  assert.deepEqual(m.withoutGround(arch), {
    title: "A",
    style: { canvas: "none" },
  });
  assert.deepEqual(arch, { title: "A" }, "the document is untouched");
  const mk = {
    kind: "marketecture",
    style: { canvas: "default", density: "x" },
  };
  assert.deepEqual(m.withoutGround(mk).style, { canvas: "none", density: "x" });
  for (const kept of [
    { kind: "marketecture", style: { canvas: "dark" } },
    { kind: "architecture", style: { canvas: "none" } },
    { kind: "process" },
    { kind: "sequence", style: {} },
  ])
    assert.equal(m.withoutGround(kept), kept, JSON.stringify(kept));
});

const PART = {
  documentId: "00000000-0000-4000-8000-000000000201",
  revisionId: "00000000-0000-4000-8000-000000000203",
};

test("a picture drawn without its ground has its own cache key", () => {
  const request = { part: PART, lens: "technical" };
  const plain = m.figureKey(request, "light");
  const bare = m.figureKey({ ...request, ground: false }, "light");
  assert.notEqual(plain, bare);
  assert.equal(bare, `${plain}|g0`);
});

test("the figure inputs drop the ground for ground: false, for both lenses, and keep the text", () => {
  const source = { yaml: MK, files: new Map(), catalog: undefined };
  const request = { part: PART, lens: "technical" };
  const kept = m.figureInputs(source, request);
  assert.equal(kept.compiled.ast.style?.canvas, undefined);
  const bare = m.figureInputs(source, { ...request, ground: false });
  assert.equal(bare.compiled.ast.style.canvas, "none");
  // The visual lens (architecture has one) draws from the same AST.
  const visual = m.figureInputs(
    { ...source, yaml: ARCH },
    { ...request, lens: "visual", ground: false },
  );
  assert.equal(visual.visual.ast.style.canvas, "none");
  assert.equal(source.yaml, MK);
  const dark = m.figureInputs(
    { ...source, yaml: withKeys(MK, "style: { canvas: dark }") },
    { ...request, ground: false },
  );
  assert.equal(
    dark.compiled.ast.style.canvas,
    "dark",
    "a dark canvas keeps its ground",
  );
});

// ── DG-467: the embed frame ──────────────────────────────────────────────────────────

// DG-568 (owner decision 2026-12-06): the default became none (it was card); the expectations
// below that name the default changed with that contract.
test("the embed's frame wins, then the design's default, then none", () => {
  assert.deepEqual(m.resolveDiagramFrame(undefined), {
    frame: "none",
    written: false,
  });
  assert.deepEqual(m.resolveDiagramFrame("plain", "none"), {
    frame: "plain",
    written: true,
  });
  assert.deepEqual(m.resolveDiagramFrame(undefined, "none"), {
    frame: "none",
    written: true,
  });
  assert.deepEqual(m.resolveDiagramFrame("odd", "odd"), {
    frame: "none",
    written: false,
  });
  assert.equal(m.documentDrawsFrame("none"), false);
  assert.equal(m.documentDrawsFrame("plain"), true);
  assert.equal(m.paperCard(m.resolveDiagramFrame(undefined)), false);
  assert.equal(m.paperCard(m.resolveDiagramFrame(undefined, "card")), true);
  assert.equal(m.paperCard(m.resolveDiagramFrame("plain", "card")), false);
});

test("DG-568: on the Web an embed without a frame draws no card and drops the ground panel; a written none keeps the canvas", () => {
  // No choice anywhere: no frame, and the diagram's light ground panel is dropped too.
  assert.equal(m.webDropsGround(m.resolveDiagramFrame(undefined)), true);
  assert.equal(m.webDropsGround(m.resolveDiagramFrame(undefined, null)), true);
  // A written none (the embed's or the design's) keeps the diagram's canvas as its one frame.
  assert.equal(m.webDropsGround(m.resolveDiagramFrame("none")), false);
  assert.equal(
    m.webDropsGround(m.resolveDiagramFrame(undefined, "none")),
    false,
  );
  // A written plain or card draws the document's frame and drops the panel, as before.
  assert.equal(m.webDropsGround(m.resolveDiagramFrame("plain")), true);
  assert.equal(m.webDropsGround(m.resolveDiagramFrame("card")), true);
  assert.equal(
    m.webDropsGround(m.resolveDiagramFrame(undefined, "card")),
    true,
  );
  // Paper is unchanged: without a written card there is no card.
  assert.equal(m.paperCard(m.resolveDiagramFrame(undefined)), false);
  // The request a figure makes: on the Web the default asks for no ground (a dark canvas keeps
  // its own, `figureInputs` above); on paper the default and a written none keep the canvas.
  const entry = (attributes) => ({ part: PART, attributes });
  assert.equal(m.figureRequest(entry({})).ground, false);
  assert.equal(m.figureRequest(entry({}), null, true).ground, undefined);
  assert.equal(m.figureRequest(entry({ frame: "none" })).ground, undefined);
  assert.equal(m.figureRequest(entry({}), "none").ground, undefined);
  assert.equal(
    m.figureRequest(entry({ frame: "card" }), null, true).ground,
    false,
  );
});

test("a diagram directive's frame none, plain and card reach the figure as written", () => {
  for (const frame of ["none", "plain", "card"])
    assert.equal(m.figureAttributes({ attributes: { frame } }).frame, frame);
  assert.equal(
    m.figureAttributes({ attributes: { frame: "odd" } }).frame,
    undefined,
  );
});

const DESIGN = {
  design: "brief",
  version: "1.0.0",
  theme: "atlas",
  family: "plain",
};

test("a document design's figures.diagram-frame is read and validated", () => {
  for (const frame of ["none", "plain", "card"]) {
    const design = { ...DESIGN, figures: { "diagram-frame": frame } };
    assert.deepEqual(validateDocumentDesign(design), [], frame);
    assert.equal(m.designDiagramFrame(design), frame);
  }
  assert.equal(m.designDiagramFrame(DESIGN), null);
  assert.equal(m.designDiagramFrame(null), null);
  const odd = validateDocumentDesign({
    ...DESIGN,
    figures: { "diagram-frame": "shadow" },
  });
  assert.deepEqual(
    odd.map((d) => d.message),
    [
      "figures.diagram-frame must be none, plain or card, the frame of a diagram embed without its own.",
    ],
  );
  const other = validateDocumentDesign({
    ...DESIGN,
    figures: { image: "card" },
  });
  assert.deepEqual(
    other.map((d) => d.message),
    ["figures takes diagram-frame only; image is not one of them."],
  );
});

test("DG-467 and DG-468: the MCP guide names the frame values, the design default, canvas none and the one-frame rule", async () => {
  const { WHITEPAPER_GUIDE } =
    await import("../../server/managed/mcp/document-guide.mjs");
  const { KIND_GUIDES } =
    await import("../../server/managed/mcp/kind-guide.mjs");
  const { FILL_RULES } =
    await import("../../server/managed/mcp/dialect-guide.mjs");
  const diagram = JSON.stringify(WHITEPAPER_GUIDE);
  for (const phrase of [
    "frame is none",
    "plain (a hairline border)",
    "or card",
    "figures.diagram-frame",
    "one frame per embed",
  ])
    assert.ok(diagram.includes(phrase), phrase);
  const marketecture = KIND_GUIDES.marketecture.rules.join("\n");
  const architecture = FILL_RULES.join("\n");
  for (const rules of [marketecture, architecture]) {
    assert.match(rules, /style\.canvas: default draws .* none no panel/);
    assert.match(rules, /frame plain or card drops the panel itself/);
    assert.match(rules, /with frame none the canvas is the only frame/);
  }
});
