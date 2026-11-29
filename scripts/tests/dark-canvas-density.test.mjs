// DG-416 (RS-36 A2, A5, A8): the dark diagram canvas (`style: { canvas: dark }`, architecture and
// marketecture) and presentation density (`density: presentation`, marketecture). The dialect
// (values, positioned diagnostics, not-for-kind, the workspace refusing a canvas), the schema and
// editor help, the compiled scene, the lane-grid measurement at the larger sizes, the scoped
// paint every host spreads on its diagram root, and — the additive rule — a diagram without the
// new keys resolving, compiling, laying out and drawing exactly as before.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";
import { packAlias, THEME_FAMILY } from "../../tests/pack-values.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The live canvas reads client stores with no server snapshot; render on the server from each
// store's current value, before the module graph binds React's hook.
const react = createRequire(import.meta.url)("react");
react.useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot();
const h = react.createElement;
const { module: m } = await runnerImport(
  join(root, "scripts/tests/helpers/dark-canvas-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);

const check = (text) => m.checkText(text, m.ICON_NAMES, {});
const real = (result) =>
  result.issues.filter((i) => i.code !== "kind-not-implemented");
const codes = (result) => real(result).map((i) => `${i.code}@${i.path ?? ""}`);

const MK = `diagram: "2"
kind: marketecture
title: Platform
regions:
  - id: apps
    type: band
    title: Applications
    children:
      - { id: portal, label: Customer portal, icon: lucide/globe }
      - { id: mobile, label: Mobile, caption: iOS and Android }
      - { id: partner, label: Partner integration programme API }
  - id: core
    type: row
    children:
      - id: data
        type: column
        title: Data
        children:
          - { id: lake, label: Lake }
          - { id: stream, label: Streaming, size: chip }
          - { id: list, label: A list line, size: bullet }
      - id: ops
        type: panel
        title: Operations
        children:
          - { id: mon, label: Monitoring, icon: lucide/activity }
          - { id: card, label: Incident desk, size: card, caption: Paged on call. }
arrows:
  - lake -> mon: feeds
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
/** Insert root keys after `title:` (the same place in both fixtures). */
const withKeys = (text, keys) =>
  keys ? text.replace(/^title: (.*)$/m, `title: $1\n${keys}`) : text;

// ── Dialect ──────────────────────────────────────────────────────────────────────────

test("canvas accepts default and dark on architecture and marketecture", () => {
  for (const base of [MK, ARCH])
    for (const value of ["default", "dark"]) {
      const r = check(withKeys(base, `style: { canvas: ${value} }`));
      assert.deepEqual(codes(r), [], value);
      assert.equal(r.ast.style.canvas, value);
    }
  // A v2 architecture takes it too.
  const v2 = check(
    withKeys(
      ARCH.replace('"1"', '"2"\nkind: architecture'),
      "style: { canvas: dark }",
    ),
  );
  assert.deepEqual(codes(v2), []);
  assert.equal(v2.ast.style.canvas, "dark");
});

test("another canvas value is a positioned not-in-enum and invalid-style error", () => {
  const r = check(withKeys(MK, "style: { canvas: midnight }"));
  const issues = real(r);
  assert.deepEqual(issues.map((i) => i.code).sort(), [
    "invalid-style",
    "not-in-enum",
  ]);
  for (const issue of issues) {
    assert.equal(issue.severity, "error");
    assert.equal(issue.range?.start.line, 4, issue.code);
  }
  assert.ok(
    issues.some((i) =>
      i.message.includes("Use default, dark or none for the canvas."),
    ),
  );
});

// DG-113: the style selection rules a save is checked against (was tests/style-mcp.mjs over
// local /mcp). A visual profile on its own lens is valid; a technical-only name as visual, a
// visual profile as technical, an unknown profile and an unknown key are positioned errors.
test("style selection: a profile on the wrong lens, an unknown profile or key is a positioned invalid-style error", () => {
  const source = 'diagram: "1"\nnodes: [{id: a}, {id: b}]\nflows: ["a -> b"]\n';
  const styled = (style) => `${source}style: ${JSON.stringify(style)}\n`;
  const marketecture = packAlias("styles", "marketecture");
  assert.deepEqual(
    codes(check(styled({ technical: "inherit", visual: marketecture }))),
    [],
  );
  for (const style of [
    { visual: "atlas-clean" },
    { technical: marketecture },
    { visual: "invented" },
    { hero: THEME_FAMILY?.hero ?? "hero" },
  ]) {
    const styleIssues = real(check(styled(style))).filter(
      (i) => i.code === "invalid-style",
    );
    assert.ok(styleIssues.length > 0, JSON.stringify(style));
    for (const issue of styleIssues) {
      assert.equal(issue.severity, "error", JSON.stringify(style));
      assert.equal(issue.range?.start.line, 4, JSON.stringify(style));
    }
  }
});

test("canvas is not-for-kind outside architecture and marketecture, and is not read there", () => {
  const sources = {
    process: `diagram: "2"\nkind: process\ntitle: P\nstyle: { canvas: dark }\nlanes: []\n`,
    sequence: `diagram: "2"\nkind: sequence\ntitle: S\nstyle: { canvas: dark }\nparticipants: [a, b]\nmessages: [a -> b: hi]\n`,
  };
  for (const [kind, text] of Object.entries(sources)) {
    const r = check(text);
    assert.ok(
      r.issues.some(
        (i) => i.code === "not-for-kind" && i.path === "style.canvas",
      ),
      `${kind}: ${JSON.stringify(r.issues.map((i) => i.code))}`,
    );
    assert.equal(r.ast.style?.canvas, undefined, kind);
  }
  // The rest of the style selection survives the refusal.
  const kept = check(
    `diagram: "2"\nkind: process\ntitle: P\nstyle: { canvas: dark, technical: atlas-clean }\nlanes: []\n`,
  );
  assert.deepEqual(kept.ast.style, { technical: "atlas-clean" });
});

test("the workspace styles configuration has no canvas: it is a diagram's own choice", () => {
  const refused = m.parseStyleConfig("styles:\n  canvas: dark\n");
  assert.equal(refused.config, undefined);
  assert.deepEqual(
    refused.issues.map((i) => [i.code, i.path.join(".")]),
    [["style-selection", "styles.canvas"]],
  );
  assert.deepEqual(
    m.parseStyleConfig("styles:\n  technical: inherit\n").issues,
    [],
  );
  // The diagram's own selection accepts it; the lens-only check does not.
  assert.deepEqual(m.selectionIssues({ canvas: "dark" }), []);
  assert.equal(
    m.selectionIssues({ canvas: "dark" }, [], undefined, { lensesOnly: true })
      .length,
    1,
  );
});

test("density accepts standard and presentation; another value is a positioned not-in-enum", () => {
  for (const value of ["standard", "presentation"]) {
    const r = check(withKeys(MK, `density: ${value}`));
    assert.deepEqual(codes(r), [], value);
    assert.equal(r.ast.marketecture.density, value);
  }
  assert.equal(check(MK).ast.marketecture.density, undefined);
  const bad = check(withKeys(MK, "density: huge"));
  assert.deepEqual(
    real(bad).map((i) => `${i.code}@${i.range?.start.line}`),
    ["not-in-enum@4"],
  );
  assert.equal(bad.ast.marketecture.density, undefined);
});

test("density is not-for-kind on the kinds that reject items", () => {
  const r = check(
    `diagram: "2"\nkind: process\ntitle: P\ndensity: presentation\nlanes: []\n`,
  );
  assert.ok(
    r.issues.some((i) => i.code === "not-for-kind" && i.path === "density"),
    JSON.stringify(r.issues.map((i) => i.code)),
  );
});

// ── Schema and editor help ───────────────────────────────────────────────────────────

test("the v1 and v2 schemas and the editor's completions carry canvas and density", async () => {
  const read = async (name) =>
    JSON.parse(await readFile(join(root, `schema/${name}`), "utf8"));
  const v1 = await read("arch-diagram.v1.schema.json");
  const v2 = await read("arch-diagram.v2.schema.json");
  // DG-468: canvas also takes none (owner decision 2026-11-29, "One frame everywhere").
  assert.deepEqual(v1.properties.style.properties.canvas.enum, [
    "default",
    "dark",
    "none",
  ]);
  assert.deepEqual(v2.$defs.rootStyle.properties.canvas.enum, [
    "default",
    "dark",
    "none",
  ]);
  assert.deepEqual(v2.$defs.rootMarketectureDensity.enum, [
    "standard",
    "presentation",
  ]);
  const branch = (kind) =>
    v2.oneOf.find((b) => b.title.endsWith(`kind: ${kind}`));
  assert.ok(branch("marketecture").properties.density);
  for (const other of ["process", "sequence", "erd", "tree", "architecture"])
    assert.equal(branch(other).properties.density, undefined, other);
  const offered = (path, text) =>
    m.schemasAt(path, text).flatMap((s) => s.enum ?? []);
  assert.deepEqual(
    offered(["density"], 'diagram: "2"\nkind: marketecture\ndensity: x\n'),
    ["standard", "presentation"],
  );
  assert.deepEqual(
    offered(
      ["style", "canvas"],
      'diagram: "2"\nkind: marketecture\nstyle:\n  canvas: x\n',
    ),
    ["default", "dark", "none"],
  );
  const hover = m
    .schemasAt(["style", "canvas"], 'diagram: "1"\nstyle:\n  canvas: x\n')
    .map((s) => s.description ?? "")
    .join(" ");
  assert.match(hover, /dark draws the ground/);
});

// ── Style resolution and paint ───────────────────────────────────────────────────────

const resolve = (diagram) =>
  m.resolveStyle({
    theme: m.themeBindingFor(baseSchemes.light),
    diagram,
    profiles: m.BUILTIN_PROFILES,
  });

test("the resolved style carries canvas only when the diagram writes dark", () => {
  const plain = resolve(undefined);
  assert.equal("canvas" in plain, false);
  assert.deepEqual(resolve({ canvas: "default" }), plain);
  assert.deepEqual(resolve({}), plain);
  const dark = resolve({ canvas: "dark" });
  assert.equal(dark.canvas, "dark");
  const { canvas: _canvas, ...rest } = dark;
  assert.deepEqual(rest, plain, "the lenses resolve exactly as without it");
});

test("the default canvas adds no variable; the dark one sets the two root properties from theme roles", () => {
  assert.deepEqual(m.canvasVariables(undefined), {});
  const dark = m.canvasVariables("dark");
  assert.equal(m.CANVAS_LINE, "--atlas-diagram-canvas-line");
  assert.equal(m.CANVAS_INK, "--atlas-diagram-canvas-ink");
  assert.equal(dark[m.CANVAS_LINE], "var(--atlas-brand-diagram-muted)");
  assert.equal(dark[m.CANVAS_INK], "var(--atlas-brand-diagram-typography)");
  assert.equal(dark["--canvas"], "var(--atlas-brand-diagram-ground)");
  assert.equal(dark["--card"], "var(--atlas-brand-diagram-zone)");
  assert.equal(dark["--border"], "var(--atlas-brand-diagram-muted)");
  assert.equal(dark["--flow-edge"], "var(--atlas-brand-diagram-typography)");
  for (const [key, value] of Object.entries(dark))
    assert.doesNotMatch(
      String(value),
      /#[0-9a-f]{3,8}\b|rgb|hsl|oklch\(/i,
      key,
    );
});

test("marketecture paint: the default is unchanged; the dark canvas paints the diagram roles", () => {
  const style = resolve(undefined);
  const profile = m.marketectureProfile(style, undefined);
  assert.deepEqual(
    m.marketecturePaint(profile, undefined),
    m.marketecturePaint(profile),
  );
  const dark = m.marketecturePaint(profile, "dark");
  assert.equal(dark["--mk-sheet"], "var(--atlas-brand-diagram-ground)");
  assert.equal(dark["--mk-region"], "var(--atlas-brand-diagram-zone)");
  assert.equal(dark["--mk-region-muted"], "var(--atlas-brand-diagram-zone)");
  assert.equal(dark["--mk-region-border"], "var(--atlas-brand-diagram-muted)");
  assert.equal(dark["--mk-tile"], "transparent");
  assert.equal(dark["--mk-tile-border"], "var(--atlas-brand-diagram-muted)");
  for (const key of [
    "--mk-region-title",
    "--mk-tile-text",
    "--mk-caption",
    "--mk-arrow",
    "--mk-chevron",
  ])
    assert.equal(dark[key], "var(--atlas-brand-diagram-typography)", key);
});

// ── Compile ──────────────────────────────────────────────────────────────────────────

const items = (doc) => {
  const out = [];
  const visit = (item) => {
    out.push(item);
    for (const child of item.children ?? []) visit(child);
  };
  visit(doc.root);
  return out;
};

test("compile: no density key writes none; presentation reaches the root, every region and every tile", () => {
  const plain = m.marketectureDocument(check(MK).ast);
  assert.ok(items(plain).every((item) => !("density" in item)));
  assert.deepEqual(
    m.marketectureDocument(check(withKeys(MK, "density: standard")).ast),
    plain,
  );
  const ast = check(withKeys(MK, "density: presentation")).ast;
  const doc = m.marketectureDocument(ast);
  for (const item of items(doc))
    if (item.item === "region" || item.item === "tile")
      assert.equal(item.density, "presentation", item.id);
  const scene = m.compileMarketecture(ast);
  const rootNode = scene.spec.nodes.find((n) => n.id === doc.root.id);
  assert.equal(rootNode.data.laneGrid.density, "presentation");
});

// ── Lane-grid measurement ────────────────────────────────────────────────────────────

const layoutOf = (keys) => {
  const r = check(withKeys(MK, keys));
  assert.deepEqual(codes(r), [], keys);
  return m.layoutLaneGrid(m.marketectureDocument(r.ast));
};

test("standard density lays out exactly as no key", () => {
  assert.deepEqual(layoutOf("density: standard"), layoutOf(undefined));
  assert.deepEqual(layoutOf("style: { canvas: dark }"), layoutOf(undefined));
});

test("presentation measures the larger text: every line fits its framed tile, and the layout is clean", () => {
  const layout = layoutOf("density: presentation");
  assert.deepEqual(m.checkLaneGridGeometry(layout), []);
  const metrics = m.itemMetricsOf(undefined, "presentation");
  assert.equal(metrics.labelFont, 26);
  assert.equal(metrics.labelWeight, "bold");
  assert.equal(metrics.captionFont, 18);
  assert.equal(metrics.titleFont, 18);
  assert.equal(metrics.radius, 6);
  assert.equal(metrics.uppercaseTitles, true);
  const plain = layoutOf(undefined);
  for (const tile of layout.tiles) {
    if (tile.size === "card" || tile.size === "bullet") continue;
    const before = plain.tiles.find((t) => t.id === tile.id);
    assert.ok(tile.rect.height >= before.rect.height, `${tile.id}: taller`);
    const inner = {
      left: tile.rect.x + metrics.padX,
      right: tile.rect.x + tile.rect.width - metrics.padX,
    };
    for (const line of tile.lines) {
      const width = Math.ceil(
        m.visualTextWidth(line.text) * metrics.labelScale,
      );
      assert.ok(
        width <= inner.right - inner.left,
        `${tile.id}: "${line.text}" (${width}) fits ${inner.right - inner.left}`,
      );
      assert.ok(
        line.rect.y >= tile.rect.y &&
          line.rect.y + line.rect.height <= tile.rect.y + tile.rect.height,
        `${tile.id}: inside`,
      );
    }
  }
  // A long label wraps at the larger size rather than running past its frame.
  const partner = layout.tiles.find((t) => t.id === "partner");
  assert.ok(partner.lines.length >= 2, "the long label wraps");
});

test("presentation tiles fill their cells, centre their text and keep an icon left of the label", () => {
  const layout = layoutOf("density: presentation");
  const region = (id) => layout.regions.find((r) => r.id === id);
  const tile = (id) => layout.tiles.find((t) => t.id === id);
  // The band's three tiles share its row equally and stand as tall as each other.
  const band = ["portal", "mobile", "partner"].map(tile);
  const widths = band.map((t) => t.outer.width);
  assert.ok(
    Math.max(...widths) - Math.min(...widths) <= 1,
    `equal widths ${widths}`,
  );
  assert.equal(
    new Set(band.map((t) => t.rect.height)).size,
    1,
    "equal heights",
  );
  // A column's framed tiles stretch across its width (cross axis), the chip included.
  const column = region("data");
  for (const id of ["lake", "stream"]) {
    const t = tile(id);
    assert.ok(
      t.rect.width >= column.rect.width - 2 * 32,
      `${id}: ${t.rect.width} fills ${column.rect.width}`,
    );
  }
  // Without an icon a line is centred in its frame; with one the icon sits left of the label.
  const lake = tile("lake");
  const line = lake.lines[0].rect;
  const left = line.x - lake.rect.x;
  const right = lake.rect.x + lake.rect.width - (line.x + line.width);
  assert.ok(Math.abs(left - right) <= 2, `centred: ${left} vs ${right}`);
  const portal = tile("portal");
  assert.ok(
    portal.icon.x + portal.icon.width <= portal.label.x,
    "icon left of label",
  );
  const iconMid = portal.icon.y + portal.icon.height / 2;
  assert.ok(
    iconMid >= portal.label.y &&
      iconMid <= portal.label.y + portal.label.height,
  );
});

test("presentation measures region titles in upper case", () => {
  const metrics = m.itemMetricsOf(undefined, "presentation");
  assert.equal(m.shownTitle("Applications", metrics), "APPLICATIONS");
  assert.equal(
    m.shownTitle("Applications", m.itemMetricsOf("feature")),
    "Applications",
  );
  const layout = layoutOf("density: presentation");
  const ops = layout.regions.find((r) => r.id === "ops");
  const needed = Math.ceil(
    m.visualTextWidth("OPERATIONS") * metrics.titleScale,
  );
  assert.ok(ops.rect.width >= needed, `${ops.rect.width} holds ${needed}`);
});

// ── Hosts: the live canvas every embed draws through ─────────────────────────────────

const draw = (text) => {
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

test("the live canvas sets the dark canvas's root properties, and draws a diagram without the key as before", () => {
  for (const [name, base] of [
    ["marketecture", MK],
    ["architecture", ARCH],
  ]) {
    const plain = draw(base);
    assert.doesNotMatch(
      plain,
      /--atlas-diagram-canvas-/,
      `${name}: none by default`,
    );
    assert.equal(
      draw(withKeys(base, "style: { canvas: default }")),
      plain,
      `${name}: default is today's drawing`,
    );
    const dark = draw(withKeys(base, "style: { canvas: dark }"));
    assert.match(
      dark,
      /--atlas-diagram-canvas-line:var\(--atlas-brand-diagram-muted\)/,
      name,
    );
    assert.match(
      dark,
      /--atlas-diagram-canvas-ink:var\(--atlas-brand-diagram-typography\)/,
      name,
    );
    assert.match(dark, /--canvas:var\(--atlas-brand-diagram-ground\)/, name);
  }
});

// The renderers every host shares (canvas, viewer, embeds), drawn from the compiled geometry.
const drawNodes = (text) => {
  const { graph } = m.compileText(text, { files: {}, catalog: undefined });
  return graph.nodes
    .filter((node) => node.type === "mk/region" || node.type === "mk/tile")
    .map((node) =>
      renderToStaticMarkup(
        h(
          m.ReactFlowProvider,
          null,
          h(node.type === "mk/region" ? m.RegionNode : m.TileNode, {
            id: node.id,
            data: node.data,
            selected: false,
            type: node.type,
          }),
        ),
      ),
    )
    .join("\n");
};
const tagsOf = (html, slot) =>
  [
    ...html.matchAll(new RegExp(`<[a-z]+[^>]*data-slot="${slot}"[^>]*>`, "g")),
  ].map((match) => match[0]);

test("the renderers draw presentation tiles framed and region titles uppercase", () => {
  const plain = drawNodes(MK);
  const html = drawNodes(withKeys(MK, "density: presentation"));
  const titles = tagsOf(html, "mk-region-title");
  assert.ok(titles.length > 0, "region titles drawn");
  for (const tag of titles) {
    assert.match(tag, /\buppercase\b/);
    assert.match(tag, /letter-spacing:0\.06em/);
  }
  const plainTitles = tagsOf(plain, "mk-region-title");
  assert.ok(plainTitles.length > 0, "default region titles drawn");
  for (const tag of plainTitles) {
    assert.doesNotMatch(tag, /\buppercase\b/);
    assert.doesNotMatch(tag, /letter-spacing/);
  }
  const radius = "border-radius:6px";
  assert.ok(
    tagsOf(html, "mk-tile-frame").some((tag) => tag.includes(radius)),
    "a framed tile with radius 6",
  );
  const plainFrames = tagsOf(plain, "mk-tile-frame");
  assert.ok(plainFrames.length > 0, "default tiles drawn");
  assert.ok(plainFrames.every((tag) => !tag.includes("border-radius")));
});

test("on a dark canvas a foundation region fills with the zone, unmixed; by default it keeps its tier", () => {
  const text = MK.replace(
    "    type: band\n",
    "    type: band\n    role: foundation\n",
  );
  const { graph } = m.compileText(text, { files: {}, catalog: undefined });
  const node = graph.nodes.find((n) => n.id === "apps");
  const frame = (canvas) =>
    tagsOf(
      renderToStaticMarkup(
        h(
          m.DiagramCanvasProvider,
          { canvas },
          h(
            m.ReactFlowProvider,
            null,
            h(m.RegionNode, {
              id: node.id,
              data: node.data,
              selected: false,
              type: node.type,
            }),
          ),
        ),
      ),
      "mk-region-frame",
    )[0];
  const tier = /background:color-mix\(in oklab, var\(--mk-region-muted\) 55%/;
  assert.match(frame(undefined), tier);
  const dark = frame("dark");
  assert.doesNotMatch(dark, /color-mix/);
  assert.match(dark, /bg-\(--mk-region-muted\)/);
  // The dark paint sets that fill to the zone role.
  assert.equal(
    m.marketecturePaint(null, "dark")["--mk-region-muted"],
    "var(--atlas-brand-diagram-zone)",
  );
});
