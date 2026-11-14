/**
 * DG-138 step 5: a document's `lens=visual` figure. The request is accepted and keyed apart from
 * the technical one; a visual story step and a kind without a visual lens are refused before
 * anything is mounted; the visual canvas draws from the part's own diagram, component files and
 * catalog (its props), never from the page's stores (`helpers/visual-figures-entry.ts` is one
 * module graph, so the stores the test fills are the ones the canvas would read).
 */
import assert from "node:assert/strict";
import { layeredCorpus } from "./helpers/dialect-fixtures.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The page's stores are client stores with no server snapshot, and this suite has no DOM:
// the canvas tests render on the server, reading each store's current value (as the client
// does), before the module graph below binds React's hook (so React is not imported statically).
const react = createRequire(import.meta.url)("react");
react.useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot();
const h = react.createElement;
const M = (
  await runnerImport(`${root}/scripts/tests/helpers/visual-figures-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
// The active pack's theme family, as the application registers it.
const { appThemes } = (
  await runnerImport(`${root}/src/themes/app-theme.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const part = {
  documentId: uuid(301),
  revisionId: uuid(303),
  publicationId: uuid(304),
};
const request = (extra = {}) => ({ part, lens: "technical", ...extra });

/** Every corpus file, as a part's component files (`components/…`, `templates/…`). */
const corpus = layeredCorpus();
const files = new Map();
const visit = (rel) => {
  for (const entry of readdirSync(join(corpus, rel), { withFileTypes: true })) {
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory()) visit(path);
    else if (path.endsWith(".yaml"))
      files.set(path, {
        text: readFileSync(join(corpus, path), "utf8"),
        mtime: 1,
      });
  }
};
for (const folder of readdirSync(corpus)) visit(folder);
// The component the architecture below expands: neutral, so the case runs under every pack.
files.set("components/acme-cloud-tenant.yaml", {
  text: `diagram: "1"
title: Acme Cloud tenant
component:
  icon: lucide/cloud
  description: An Acme Cloud tenant with analytics and answers.
nodes:
  - id: analytics
    icon: lucide/bar-chart
    title: Analytics
  - id: answers
    icon: lucide/message-circle
    title: Answers
  - id: automate
    icon: lucide/workflow
    title: Automate
flows:
  - analytics -> answers: indexes apps
`,
  mtime: 1,
});
const catalog = M.bundledCatalog();

// An architecture whose visual box names members inside a component: what the box holds
// depends on the component files the lens is resolved with.
const yaml = `diagram: "1"
title: Tenant use
zones:
  - id: acme
    title: Acme Cloud
    owner: saas
    provider: acme
    children:
      - id: tenant
        ref: ws/components/acme-cloud-tenant
nodes:
  - id: analyst
    title: Analyst
flows:
  - analyst -> tenant.analytics: opens apps
visual:
  lanes:
    - { id: people, role: sources, title: People, of: [] }
    - { id: cloud, role: vendor-cloud, title: Acme Cloud, of: [acme] }
  boxes:
    - { id: readers, lane: people, title: Readers, members: [analyst] }
    - { id: apps, lane: cloud, title: Apps, members: [tenant.analytics, tenant.answers] }
`;
const compiled = M.compileText(yaml, { files, catalog });
const style = M.resolveStyle({
  theme: M.themeBindingFor(baseSchemes.light),
  diagram: compiled.ast?.style,
  profiles: M.BUILTIN_PROFILES,
});
const apps = (lens) => lens.boxes.find((box) => box.id === "box:apps");
const sequence = readFileSync(
  join(root, "src/spec/dialect/__fixtures__/valid-sequence-full.yaml"),
  "utf8",
);
const drawn = (extra) =>
  M.drawFigure(
    { yaml: extra.yaml ?? yaml, files, catalog },
    { ...request(extra), theme: "light" },
    new AbortController().signal,
  );

test("fixture: the architecture compiles and its visual box holds the component's members", () => {
  assert.ok(compiled.ok, JSON.stringify(compiled.issues ?? []));
  assert.deepEqual(
    apps(M.visualLensOf(compiled.ast, { files, catalog })).members.map(
      (m) => m.id,
    ),
    ["tenant.analytics", "tenant.answers"],
  );
});

// ── The request ─────────────────────────────────────────────────────────────

test("request: a visual figure is accepted and keyed apart from the technical one", () => {
  assert.equal(M.unsupportedFigure(request({ lens: "visual" })), null);
  const technical = M.figureKey(request(), "light");
  const visual = M.figureKey(request({ lens: "visual" }), "light");
  assert.equal(
    technical,
    `p:${part.publicationId}|technical||internal|light|light`,
  );
  assert.equal(visual, `p:${part.publicationId}|visual||internal|light|light`);
  assert.notEqual(
    M.figureKey(request({ lens: "visual" }), "dark"),
    M.figureKey(request(), "dark"),
  );
});

test("request: the visual lens with a story step is unsupported, before anything is read or mounted", async () => {
  for (const step of ["st-abc", 1])
    assert.equal(
      M.unsupportedFigure(request({ lens: "visual", step })),
      "lens",
    );
  // Called directly (no `document` here): refused before the mount would need one.
  await assert.rejects(
    drawn({ lens: "visual", step: 1 }),
    (error) =>
      error instanceof M.FigureUnsupportedError && error.reason === "lens",
  );
});

test("draw: a kind without a visual lens is refused with reason lens before anything is mounted", async () => {
  const seq = M.compileText(sequence, { files: new Map(), catalog });
  assert.ok(seq.ok && seq.graph.nodes.length > 0, "the sequence compiles");
  await assert.rejects(
    drawn({ lens: "visual", yaml: sequence }),
    (error) =>
      error instanceof M.FigureUnsupportedError && error.reason === "lens",
  );
  // The same part in the technical lens goes on to mount, which needs the browser's document.
  await assert.rejects(drawn({ yaml: sequence }), (error) =>
    /document is not defined/.test(String(error)),
  );
  // And so does the architecture in the visual lens: it has one.
  await assert.rejects(drawn({ lens: "visual" }), (error) =>
    /document is not defined/.test(String(error)),
  );
});

test("draw: a visual pre-check that throws surfaces as a FigureDrawError", async () => {
  // The first read of the catalog compiles the part; the visual lens's own read throws.
  let reads = 0;
  const source = {
    yaml,
    files,
    get catalog() {
      if (++reads > 1) throw new TypeError("catalog went away");
      return catalog;
    },
  };
  await assert.rejects(
    M.drawFigure(
      source,
      { ...request({ lens: "visual" }), theme: "light" },
      new AbortController().signal,
    ),
    (error) => error instanceof M.FigureDrawError,
  );
});

// ── The canvas ──────────────────────────────────────────────────────────────

test("canvas: the visual graph is built from the part's own sources and resolves as the page's pane", () => {
  const props = M.visualGraphOf(compiled.ast, { files, catalog }, style);
  assert.ok(props.nodes.length > 0 && props.edges.length > 0);
  assert.ok(props.nodes.some((node) => node.id === "box:apps"));
  // The part's own component files decide what the box holds: without them it holds nothing.
  assert.deepEqual(
    apps(M.visualLensOf(compiled.ast, { files: new Map(), catalog })).members,
    [],
  );
  // Parity: the page's pane, given the same files through the page, resolves the same lens.
  M.putComponentFiles(files);
  try {
    assert.deepEqual(
      M.visualSnapshot(compiled.ast, style.hero, style.visual).lens,
      M.visualLensOf(
        compiled.ast,
        { files, catalog: M.currentDocumentCatalog() },
        style.hero,
        style.visual,
      ),
    );
  } finally {
    M.clearComponentFiles();
  }
});

test("canvas: what it draws does not depend on the page's lens, diagram, story or component files", () => {
  const before = {
    lens: M.lensStore.get(),
    diagram: M.diagramStore.get(),
    story: M.storyStore.get(),
  };
  // Drawn while the stores have never been initialised for a diagram…
  const untouched = M.visualGraphOf(compiled.ast, { files, catalog }, style);
  // …it reads and writes none of them.
  assert.equal(M.lensStore.get(), before.lens);
  assert.equal(M.diagramStore.get(), before.diagram);
  assert.equal(M.storyStore.get(), before.story);
  assert.equal(M.currentComponentFiles().size, 0);
  // Drawn while the page shows another diagram in the visual lens, with other component files:
  // the same graph.
  M.diagramActions.load(
    'diagram: "1"\ntitle: Other\nnodes:\n  - id: x\n',
    "other.yaml",
  );
  M.lensStore.set({ target: "visual", position: 1 });
  M.putComponentFiles(new Map());
  try {
    assert.deepEqual(
      M.visualGraphOf(compiled.ast, { files, catalog }, style),
      untouched,
    );
  } finally {
    M.clearComponentFiles();
    M.lensStore.set(before.lens);
    M.diagramStore.set(before.diagram);
  }
  // The module itself imports none of the page's stores (its shared chrome is the same as the
  // technical figure's `LiveCanvas`).
  const text = readFileSync(
    join(root, "src/visual/visual-live-canvas.tsx"),
    "utf8",
  );
  const imports = [...text.matchAll(/from "([^"]+)"/g)].map(
    (match) => match[1],
  );
  for (const store of [
    "lens-store",
    "diagram-store",
    "story-store",
    "workspace-store",
    "component-files",
    "document-catalog",
    "catalog-bundle",
    "/snapshot",
  ])
    assert.ok(
      !imports.some((path) => path.endsWith(store)),
      `imports ${store}`,
    );
});

test("canvas: a figure's title block shows nothing of the page's story, diagram or workspace; the page's own still does", () => {
  const saved = {
    story: M.storyStore.get(),
    diagram: M.diagramStore.get(),
    workspace: M.workspaceStore.get(),
  };
  const draw = (node) =>
    renderToStaticMarkup(
      h(
        M.ThemeProvider,
        {
          themes: appThemes,
          defaultTheme: baseSchemes.light,
          storageKey: null,
        },
        h(M.ReactFlowProvider, null, node),
      ),
    );
  const technical = M.compileText(yaml, { files, catalog });
  // The legend asks the window for its width query; there is no window here.
  const hadWindow = "window" in globalThis;
  globalThis.window ??= { matchMedia: () => ({ matches: true }) };
  const sheet = new RegExp("Sheet</dt><dd>([^<]*)</dd>");
  try {
    // The page: another file open, at step 2 of a 3-step story.
    M.diagramActions.load(
      'diagram: "1"\ntitle: Other\nnodes:\n  - id: x\n',
      "other-folder/other.yaml",
    );
    M.workspaceStore.set({
      current: {
        path: "other-folder/other.yaml",
        mtime: Date.UTC(2026, 0, 5, 12),
      },
    });
    M.storyStore.set({
      story: { ...saved.story.story, steps: [{}, {}, {}] },
      index: 1,
    });
    const figures = {
      visual: draw(
        h(M.VisualLiveCanvas, {
          ast: compiled.ast,
          sources: { files, catalog },
        }),
      ),
      technical: draw(h(M.LiveCanvas, { compiled: technical, picture: true })),
    };
    for (const [lens, html] of Object.entries(figures)) {
      assert.match(html, /data-slot="diagram-title-cells"/, lens);
      assert.equal(html.match(sheet)?.[1], "1 / 1", `${lens}: no story sheet`);
      assert.doesNotMatch(html, /other-folder|Project|Date|5 Jan 2026/, lens);
    }
    // The page's own canvas, in the same state, keeps the story sheet and the workspace cells.
    const page = draw(h(M.LiveCanvas, { compiled: technical }));
    assert.equal(page.match(sheet)?.[1], "2 / 3");
    assert.match(page, /other-folder/);
    assert.match(page, /5 Jan 2026/);
    // The figure renderer draws the technical figure in picture mode (the visual canvas always is).
    const renderer = readFileSync(
      join(root, "src/managed/figures/offscreen-figure.tsx"),
      "utf8",
    );
    assert.match(
      renderer,
      /<LiveCanvas\b[^>]*\spicture\b[^>]*\/>/,
      "the figure path passes picture to LiveCanvas",
    );
  } finally {
    M.storyStore.set(saved.story);
    M.workspaceStore.set(saved.workspace);
    M.diagramStore.set(saved.diagram);
    if (!hadWindow) delete globalThis.window;
  }
});

test("canvas: the title block reads the visual pane's own source line", () => {
  assert.equal(
    M.VISUAL_LIVE_LABELS.source(1, 1),
    "Atlas · visual lens · 1 box · 1 lane",
  );
  assert.equal(
    M.VISUAL_LIVE_LABELS.source(6, 4),
    "Atlas · visual lens · 6 boxes · 4 lanes",
  );
  const pane = readFileSync(
    join(root, "src/panes/visual-canvas-pane.tsx"),
    "utf8",
  );
  assert.ok(
    pane.includes(
      '`Atlas · visual lens · ${boxes} ${boxes === 1 ? "box" : "boxes"} · ${lanes} ${lanes === 1 ? "lane" : "lanes"}`',
    ),
    "the pane's source line is the same text",
  );
});
