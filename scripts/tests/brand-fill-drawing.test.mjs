// DG-610 B3: a custom colour is drawn as the box's background (tile, region, title cell,
// architecture node and zone), the same in light and dark, with the theme ink that contrasts more;
// only the canonical text of an accepted colour reaches a style; and an off-brand diagram publishes
// with its `brand: off`, drawing in the published page what the editor draws.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { compileText } = await load("state/compile-text.ts");
const { sanitizePublishedText, validateSnapshot, validateSnapshotContent } =
  await load("viewer/manifest.ts");
const { createViewerSnapshot } = await load("viewer/create-snapshot.ts");
const { TileNode } = await load("nodes/marketecture/tile-node.tsx");
const { RegionNode } = await load("nodes/marketecture/region-node.tsx");
const { ZoneNode } = await load("nodes/zone-node.tsx");
const { ServiceNode } = await load("nodes/service-node.tsx");
const { ContentThemeScope, ContentThemeValues } = await load(
  "themes/content-theme-context.tsx",
);
const { useBoxPaint } = await load("nodes/fill-paint.tsx");
const { DiagramCanvasProvider } = await load("style/react-style.tsx");
const { fillInk, FILL_INK_PROPERTY, resolveColourValue } =
  await load("themes/fill-ink.ts");
const { contentThemeRoot } = await load("themes/content-root.mjs");
const { contrastRatio } = await load("spec/colour-contrast.mjs");
const { createDesignIndex, resolveTheme } = await load(
  "spec/theme-resolution.mjs",
);
const { CORPORATE_THEME } = await load("themes/corporate/corporate-theme.mjs");
const { ReactFlow } = await import("@xyflow/react");
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const { JSDOM } = await import("jsdom");

const NAVY = "#0b1f4d";
const CREAM = "#f5f0dc";
const MK = `diagram: "2"
kind: marketecture
brand: off
regions:
  - id: top
    type: band
    title: Platform
    titlePlacement: cell
    titleFill: "${CREAM}"
    fill: "${NAVY}"
    children:
      - { id: tile, label: Tile, fill: "rgb(245, 240, 220)" }
`;
const ARCH = `diagram: "1"
brand: off
title: Fills
zones:
  - id: z
    title: Vendor
    owner: saas
    fill: "${NAVY}"
    children:
      - id: card
        title: Card
        variant: card
        fill: "${CREAM}"
      - id: mark
        title: Mark
        fill: "#F00"
`;

const componentOf = (type) =>
  type === "mk/tile"
    ? TileNode
    : type === "mk/region"
      ? RegionNode
      : type === "arch/zone"
        ? ZoneNode
        : ServiceNode;

const draw = (node, wrap = (child) => child) => {
  const flow = createElement(ReactFlow, {
    width: 800,
    height: 600,
    edges: [],
    nodeTypes: { [node.type]: componentOf(node.type) },
    nodes: [
      {
        id: node.id,
        type: node.type,
        position: { x: 0, y: 0 },
        initialWidth: 300,
        initialHeight: 200,
        data: node.data,
      },
    ],
  });
  return renderToStaticMarkup(wrap(flow));
};

const filledNodes = (text) => {
  const compiled = compileText(text);
  assert.deepEqual(
    compiled.issues.filter((i) => i.severity === "error"),
    [],
  );
  return compiled.graph.nodes.filter(
    (n) => n.data.fill ?? n.data.laneGrid?.fill,
  );
};
/** The boxes of `text` that carry a fill, drawn, by id. */
const boxes = (text, wrap) =>
  new Map(filledNodes(text).map((n) => [n.id, draw(n, wrap)]));

const stylesOf = (html) =>
  [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1]).join(";");
const backgrounds = (html) => [
  ...new Set(
    [...stylesOf(html).matchAll(/(?:background|--mk-tile):(#[0-9a-f]+)/g)].map(
      (m) => m[1],
    ),
  ),
];
const inks = (html) => [
  ...new Set(
    [
      ...html.matchAll(/var\(--atlas-brand-brand-(ink-inverse|ink-strong)\)/g),
    ].map((m) => m[1]),
  ),
];

/** A story's or document's own theme, so the scope paints a light and a dark root. */
const THEME = (() => {
  const manifest = {
    theme: "navy-hero",
    version: "1.0.0",
    extends: "corporate",
    label: "Navy hero",
    diagram: { hero: { light: "#0B1F4D", dark: "#0B1F4D" } },
  };
  const index = createDesignIndex({
    themes: [CORPORATE_THEME, manifest].map((entry, i) => ({
      publicationId: `pub-${i}`,
      createdAt: `2026-11-08T00:00:0${i}Z`,
      manifest: entry,
    })),
  });
  return resolveTheme({ kind: "diagram", data: { theme: "navy-hero" } }, index)
    .effective;
})();
const scoped = (scheme) => (child) =>
  createElement(ContentThemeScope, { theme: THEME, scheme }, child);

const EXPECTED = {
  top: [NAVY, "ink-inverse"],
  tile: [CREAM, "ink-strong"],
  z: [NAVY, "ink-inverse"],
  card: [CREAM, "ink-strong"],
};

test("a custom colour is the background of tile, region, title cell, node and zone, in light and dark", () => {
  for (const wrap of [undefined, scoped("light"), scoped("dark")]) {
    const drawn = new Map([...boxes(MK, wrap), ...boxes(ARCH, wrap)]);
    for (const [id, [colour, ink]] of Object.entries(EXPECTED)) {
      assert.deepEqual(backgrounds(drawn.get(id)), [colour], id);
      assert.deepEqual(inks(drawn.get(id)), [ink], id);
    }
    const titleCell = [...drawn.values()].find((html) =>
      html.includes("data-title-cell"),
    );
    assert.deepEqual(backgrounds(titleCell), [CREAM]);
    // The icon look paints the mark's tile.
    assert.match(
      drawn.get("mark"),
      /data-slot="arch-node-tile" style="[^"]*background:#ff0000/,
    );
    assert.doesNotMatch(drawn.get("z"), /bg-hairline-hatch/);
  }
});

const HOSTILE = [
  "#fff;color:red",
  "#fff}",
  "#fff/**/",
  "url(https://example.com/a.png)",
  "var(--x)",
  "#fff\n",
  "constructor",
  "__proto__",
  "rgb(1,2,3);background:url(x)",
];

test("a value that is not exactly a colour, handed to a box past the dialect, draws no fill", () => {
  const nodes = [...filledNodes(MK), ...filledNodes(ARCH)];
  assert.equal(new Set(nodes.map((n) => n.type)).size, 4);
  for (const value of HOSTILE)
    for (const node of nodes) {
      const data = node.data.laneGrid
        ? { ...node.data, laneGrid: { ...node.data.laneGrid, fill: value } }
        : { ...node.data, fill: value };
      const html = draw({ ...node, data });
      const where = `${node.type} ${JSON.stringify(value)}`;
      // No fill, so no ink either, and nothing of the value in a style, class or SVG.
      assert.doesNotMatch(stylesOf(html), /background:(?!transparent)/, where);
      assert.doesNotMatch(html, /brand-brand-ink-/, where);
      assert.doesNotMatch(
        html.replace(/ data-fill="[^"]*"/g, ""),
        /#fff|url\(https|url\(x\)|var\(--x\)|color:red|rgb\(1,2,3\)/,
        where,
      );
    }
});

test("a custom colour takes the theme ink that contrasts more with it", () => {
  const properties = contentThemeRoot("light", null).style;
  const ratio = (ink, surface) =>
    contrastRatio(
      resolveColourValue(
        properties[FILL_INK_PROPERTY[ink]],
        properties,
        "light",
      ),
      surface,
    );
  for (const colour of [NAVY, CREAM, "#ff0000", "#00ff00", "#777777"]) {
    const ink = fillInk(colour, properties, "light");
    const other = ink === "ink-inverse" ? "ink-strong" : "ink-inverse";
    assert.ok(ratio(ink, colour) >= ratio(other, colour), colour);
  }
});

test("a half-transparent colour is measured as laid on the canvas", () => {
  const properties = contentThemeRoot("light", null).style;
  // Nearly clear navy: on a light ground it reads as light, on a dark ground as dark.
  const faint = "#0b1f4d1a";
  assert.equal(fillInk(faint, properties, "light", "#ffffff"), "ink-strong");
  assert.equal(fillInk(faint, properties, "light", "#111111"), "ink-inverse");
  const node = compileText(
    `diagram: "1"\nbrand: off\nnodes:\n  - { id: a, title: A, variant: card, fill: "${faint}" }\n`,
  ).graph.nodes[0];
  assert.deepEqual(inks(draw(node)), ["ink-strong"]);
  const darkCanvas = (child) =>
    createElement(DiagramCanvasProvider, { canvas: "dark" }, child);
  const onDark = draw(node, darkCanvas);
  assert.deepEqual(inks(onDark), ["ink-inverse"]);
  assert.deepEqual(backgrounds(onDark), [faint]);
  // Nearly opaque white stays light on the dark ground. An unread ground would give the inverse
  // ink (the fallback), so this answer shows the ground was read.
  const white = { ...node, data: { ...node.data, fill: "#ffffffe6" } };
  assert.deepEqual(inks(draw(white, darkCanvas)), ["ink-strong"]);
});

/** The ink of a faint navy box, rendered in a browser whose page is `page`, inside `wrap`. */
async function inkInPage(page, wrap) {
  const { window } = new JSDOM("<!doctype html><div id=root></div>");
  window.matchMedia = () => ({ matches: page === "dark" });
  const names = ["window", "document", "MutationObserver"];
  const before = names.map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]);
  for (const name of names)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: name === "window" ? window : window[name],
    });
  try {
    const Probe = () =>
      createElement("i", {
        "data-ink": useBoxPaint("#0b1f4d1a", undefined).ink,
      });
    const container = window.document.getElementById("root");
    const app = createRoot(container);
    flushSync(() => app.render(wrap(createElement(Probe))));
    const ink = container.querySelector("i").dataset.ink;
    app.unmount();
    // React finishes on a later turn and still reads `window` there.
    await new Promise((done) => setTimeout(done, 20));
    return ink.match(/ink-(inverse|strong)/)[0];
  } finally {
    for (const [name, descriptor] of before)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
  }
}

test("a half-transparent colour follows the scheme its figure is drawn in, not the page's", async () => {
  assert.equal(await inkInPage("dark", (child) => child), "ink-inverse");
  assert.equal(await inkInPage("light", (child) => child), "ink-strong");
  for (const Host of [ContentThemeScope, ContentThemeValues]) {
    const drawnIn = (scheme) => (child) =>
      createElement(Host, { theme: null, scheme }, child);
    assert.equal(await inkInPage("dark", drawnIn("light")), "ink-strong");
    assert.equal(await inkInPage("light", drawnIn("dark")), "ink-inverse");
  }
});

const inputs = (text, documents = {}) => ({
  text,
  theme: "light",
  catalog: [],
  iconNames: new Set(["lucide/box"]),
  loadDocument: async (path) => {
    if (documents[path]) return documents[path];
    throw Error("Missing");
  },
  loadIcon: async () => ({
    label: "Box",
    src: "data:image/svg+xml;base64,PHN2Zy8+",
  }),
});

test("an off-brand diagram publishes with brand: off and its colour, and draws as in the editor", async () => {
  for (const text of [MK, ARCH]) {
    const snapshot = await createViewerSnapshot(inputs(text));
    validateSnapshot(snapshot);
    validateSnapshotContent(snapshot);
    const published = snapshot.documents[snapshot.root];
    assert.match(published, /^brand: off$/m);
    assert.ok(published.includes(NAVY));
    // Nobody who wrote `brand: off` is told to write it.
    assert.deepEqual(
      compileText(published).issues.filter((i) => /brand/i.test(i.message)),
      [],
    );
    // Parity: the published page draws every box, background and ink, as the editor does.
    for (const wrap of [undefined, scoped("dark")])
      assert.deepEqual([...boxes(published, wrap)], [...boxes(text, wrap)]);
  }
});

const colourNode = (brand, fill = '"#0b1f4d"') =>
  `diagram: "1"\n${brand}nodes:\n  - { id: a, title: A, fill: ${fill} }\n`;

test("publishing refuses a colour without brand: off, or in another form, and says why", async () => {
  await assert.rejects(
    createViewerSnapshot(inputs(colourNode(""))),
    /Use a theme fill name \(.*\), not a colour\. .*write "brand: off"/,
  );
  await assert.rejects(
    createViewerSnapshot(inputs(colourNode("brand: off\n", "red"))),
    /not a colour form Atlas reads/,
  );
  for (const [brand, message] of [
    ["Brand: off\n", /The key "Brand" is not read as "brand"/],
    ["<<: { brand: off }\n", /A merge key \(<<\) cannot bring/],
    ["brand: Off\n", /The value of "brand" cannot be "Off"/],
  ])
    await assert.rejects(
      createViewerSnapshot(inputs(colourNode(brand))),
      message,
    );
  // A hand-made page: the viewer's own check refuses the same two.
  const good = await createViewerSnapshot(inputs(colourNode("brand: off\n")));
  const published = good.documents[good.root];
  const withText = (text) => ({
    ...good,
    documents: { ...good.documents, [good.root]: text },
  });
  assert.throws(
    () =>
      validateSnapshotContent(withText(published.replace("brand: off\n", ""))),
    /Invalid embedded diagram published\.yaml: Use a theme fill name/,
  );
  const red = published.replace(/["']?#0b1f4d["']?/, "red");
  assert.throws(
    () => validateSnapshotContent(withText(red)),
    /Invalid embedded diagram published\.yaml: This is not a colour form/,
  );
});

test("a wrong brand value is refused without a colour too; another key name only with one", async () => {
  for (const brand of [
    "brand: Off\n",
    "brand:\n",
    "brand: false\n",
    "brand: maybe\n",
  ])
    await assert.rejects(
      createViewerSnapshot(inputs(colourNode(brand, "accent"))),
      /brand/,
      brand,
    );
  for (const brand of ["Brand: off\n", "<<: { brand: off }\n"])
    await createViewerSnapshot(inputs(colourNode(brand, "accent")));
});

test("an embedded diagram is judged by its own brand line", async () => {
  const parent = (brand) =>
    `diagram: "1"\n${brand}nodes:\n  - { id: t, ref: ws/child }\n`;
  const snapshot = await createViewerSnapshot(
    inputs(parent(""), { "child.yaml": colourNode("brand: off\n") }),
  );
  const child = snapshot.documents["embedded/component-1.yaml"];
  assert.match(child, /^brand: off$/m);
  assert.ok(child.includes(NAVY));
  assert.doesNotMatch(snapshot.documents[snapshot.root], /brand/);
  await assert.rejects(
    createViewerSnapshot(
      inputs(parent("brand: off\n"), { "child.yaml": colourNode("") }),
    ),
    /Use a theme fill name/,
  );
});

test("the sanitizer keeps a written brand line and adds none", () => {
  assert.match(
    sanitizePublishedText(colourNode("brand: on\n", "accent")),
    /^brand: on$/m,
  );
  assert.doesNotMatch(sanitizePublishedText(colourNode("", "accent")), /brand/);
});
