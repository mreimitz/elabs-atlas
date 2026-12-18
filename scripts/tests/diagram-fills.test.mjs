// DG-415 (RS-36 contract A1, A3) — `fill` and `outline` on marketecture tiles and regions and
// architecture nodes and zones: the fill names and the new `diagram.infra` role, the diagnostics
// (nearest name, a literal colour), the generated schema, the compiled scene data, the ink picked
// by contrast from the resolved theme, the drawing, and publishing keeping the keys. A diagram
// without the keys draws exactly as before (no fill/outline attribute, property or element).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const names = await load("spec/dialect/fill-names.ts");
const { fillInk, resolveColourValue, FILL_INK_PROPERTY } =
  await load("themes/fill-ink.ts");
const { contentThemeRoot } = await load("themes/content-root.mjs");
const { contrastRatio } = await load("spec/colour-contrast.mjs");
const { EXTENSION_DEFAULTS } = await load("themes/extension-defaults.mjs");
const { sanitizePublishedText } = await load("viewer/manifest.ts");
const { TileNode } = await load("nodes/marketecture/tile-node.tsx");
const { RegionNode } = await load("nodes/marketecture/region-node.tsx");
const { ZoneNode } = await load("nodes/zone-node.tsx");
const { ServiceNode } = await load("nodes/service-node.tsx");
const { ContentThemeScope } = await load("themes/content-theme-context.tsx");
const { createDesignIndex, resolveTheme } = await load(
  "spec/theme-resolution.mjs",
);
const { CORPORATE_THEME } = await load("themes/corporate/corporate-theme.mjs");
const { ReactFlow, ReactFlowProvider } = await import("@xyflow/react");

const mk = (body) => `diagram: "2"\nkind: marketecture\n${body}`;
const issuesOf = (text) =>
  compileText(text).issues.filter((i) => i.stage !== "flow-spec");
const byId = (graph, id) => graph.nodes.find((n) => n.id === id);

const MK = mk(`regions:
  - id: top
    type: band
    title: Platform
    fill: infra
    children:
      - { id: hero, label: Hero, fill: hero }
      - { id: paper, label: Paper, fill: paper, outline: solid }
      - { id: open, label: Open, outline: dashed }
      - { id: plain, label: Plain }
  - id: side
    type: panel
    title: Side
    outline: dashed
    children: [One]
`);

const ARCH = `diagram: "1"
title: Fills
nodeStyle: card
zones:
  - id: z
    title: Vendor
    owner: saas
    fill: zone-vendor-cloud
    outline: dashed
    children:
      - id: a
        title: A
        fill: accent
      - id: b
        title: B
        outline: solid
`;

test("the fill names: the contract's set, the theme's zone roles, and the new infra role", () => {
  for (const name of [
    "hero",
    "other",
    "zone",
    "pill",
    "muted",
    "accent",
    "highlight",
    "contrast",
    "paper",
    "infra",
  ])
    assert.ok(names.FILL_NAMES.includes(name), name);
  const zones = Object.keys(EXTENSION_DEFAULTS.diagram).filter((r) =>
    r.startsWith("zone-"),
  );
  assert.ok(zones.length >= 5);
  for (const zone of zones) assert.ok(names.FILL_NAMES.includes(zone), zone);
  assert.equal(EXTENSION_DEFAULTS.diagram.infra, "brand.accent-2");
  assert.equal(names.fillProperty("paper"), "--atlas-brand-brand-surface");
  assert.equal(names.fillProperty("infra"), "--atlas-brand-diagram-infra");
  assert.equal(names.fillProperty("accent"), "--atlas-brand-brand-accent");
  assert.equal(names.FILL_LABEL.infra, "Infrastructure");
  assert.deepEqual([...names.OUTLINES], ["solid", "dashed"]);
  // The corporate fallback paints the new role.
  const css = readFileSync(`${root}pack/neutral/theme/themes.css`, "utf8");
  assert.match(css, /--atlas-brand-diagram-infra:/);
});

test("valid fills and outlines report nothing and reach the marketecture scene", () => {
  const compiled = compileText(MK);
  assert.deepEqual(issuesOf(MK), []);
  const { graph } = compiled;
  assert.equal(byId(graph, "top").data.laneGrid.fill, "infra");
  assert.equal(byId(graph, "side").data.laneGrid.outline, "dashed");
  assert.equal(byId(graph, "hero").data.laneGrid.fill, "hero");
  assert.equal(byId(graph, "paper").data.laneGrid.outline, "solid");
  const plain = byId(graph, "plain").data.laneGrid;
  assert.equal("fill" in plain, false);
  assert.equal("outline" in plain, false);
});

test("valid fills and outlines report nothing and reach the architecture data", () => {
  const compiled = compileText(ARCH);
  assert.deepEqual(issuesOf(ARCH), []);
  const nodes = compiled.graph.nodes;
  const z = nodes.find((n) => n.id === "z").data;
  assert.equal(z.fill, "zone-vendor-cloud");
  assert.equal(z.outline, "dashed");
  assert.equal(nodes.find((n) => n.id === "a").data.fill, "accent");
  assert.equal(nodes.find((n) => n.id === "b").data.outline, "solid");
  assert.equal("fill" in nodes.find((n) => n.id === "b").data, false);
});

test("an unknown fill name is not-in-enum with the nearest name as suggestion; the value is not used", () => {
  const text = mk(`regions:
  - id: r
    type: band
    children:
      - { id: t, label: T, fill: hreo }
`);
  const found = issuesOf(text);
  assert.equal(found.length, 1);
  assert.equal(found[0].code, "not-in-enum");
  assert.equal(found[0].severity, "error");
  assert.equal(found[0].suggestion, "hero");
  assert.match(found[0].message, /Did you mean "hero"\?/);
  assert.equal(
    "fill" in byId(compileText(text).graph, "t").data.laneGrid,
    false,
  );
});

test("a literal colour where a fill name belongs says to use a theme fill name", () => {
  for (const literal of [
    "'#ff0000'",
    "rgb(1, 2, 3)",
    "oklch(0.5 0.1 200)",
    "red",
  ]) {
    for (const text of [
      mk(
        `regions:\n  - id: r\n    type: band\n    fill: ${literal}\n    children: [A]\n`,
      ),
      `diagram: "1"\ntitle: X\nnodes:\n  - id: a\n    title: A\n    fill: ${literal}\n`,
      `diagram: "1"\ntitle: X\nzones:\n  - id: z\n    title: Z\n    owner: saas\n    fill: ${literal}\n    children:\n      - id: a\n        title: A\n`,
    ]) {
      const found = issuesOf(text);
      assert.equal(found.length, 1, `${literal}: ${JSON.stringify(found)}`);
      assert.equal(found[0].code, "not-in-enum");
      assert.match(
        found[0].message,
        /^Use a theme fill name \(hero, other, .*infra.*\), not a colour\.$/,
      );
      assert.equal(found[0].suggestion, undefined);
    }
  }
});

test("a wrong outline value is not-in-enum", () => {
  const found = issuesOf(
    `diagram: "1"\ntitle: X\nnodes:\n  - id: a\n    title: A\n    outline: dotted\n`,
  );
  assert.deepEqual(
    found.map((i) => i.code),
    ["not-in-enum"],
  );
});

test("a kind without boxes of these kinds reports fill and outline as not-for-kind", () => {
  const text = `diagram: "2"
kind: process
lanes:
  - { id: l, title: L }
steps:
  - { id: s, title: S, lane: l, fill: hero, outline: solid }
`;
  const codes = issuesOf(text)
    .filter((i) => /fill|outline/.test(i.path ?? i.message))
    .map((i) => i.code);
  assert.deepEqual(codes, ["not-for-kind", "not-for-kind"]);
});

test("the generated schemas list the fill names and outline values on all four boxes", () => {
  const collect = (schema) => {
    const found = [];
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!value || typeof value !== "object") return;
      if (value.properties?.fill?.enum && value.properties?.outline?.enum)
        found.push(value);
      Object.values(value).forEach(walk);
    };
    walk(schema);
    return found;
  };
  const read = (name) =>
    JSON.parse(readFileSync(`${root}schema/${name}`, "utf8"));
  const v2 = collect(read("arch-diagram.v2.schema.json"));
  const v1 = collect(read("arch-diagram.v1.schema.json"));
  assert.ok(v2.length >= 4, `v2 boxes with fill: ${v2.length}`);
  assert.ok(v1.length >= 2, `v1 boxes with fill: ${v1.length}`);
  for (const box of [...v1, ...v2]) {
    assert.deepEqual(box.properties.fill.enum, [...names.FILL_NAMES]);
    assert.deepEqual(box.properties.outline.enum, ["solid", "dashed"]);
  }
  const theme = read("theme.v1.json");
  assert.match(JSON.stringify(theme), /infrastructure fill/);
});

test("the ink is the one with the higher contrast on the resolved fill, never a table", () => {
  const props = (fill) => ({
    "--atlas-brand-diagram-hero": fill,
    "--atlas-brand-brand-ink-inverse": "#ffffff",
    "--atlas-brand-brand-ink-strong": "var(--ink)",
    "--ink": "#111111",
  });
  // A theme that moves the fill moves its ink.
  assert.equal(
    fillInk("--atlas-brand-diagram-hero", props("#0b1f4d"), "light"),
    "ink-inverse",
  );
  assert.equal(
    fillInk("--atlas-brand-diagram-hero", props("#f5f5f0"), "light"),
    "ink-strong",
  );
  // Chains of var() resolve through the root's properties.
  assert.equal(
    resolveColourValue(
      "var(--atlas-brand-brand-ink-strong)",
      props("#000"),
      "light",
    ),
    "#111111",
  );
  // Unmeasurable: the inverse ink.
  assert.equal(
    fillInk(
      "--atlas-brand-diagram-hero",
      props("color-mix(in oklab, red, blue)"),
      "light",
    ),
    "ink-inverse",
  );
  // The shipped corporate theme: every fill name gets the better of the two inks, both schemes.
  let measured = 0;
  for (const scheme of ["light", "dark"]) {
    const properties = contentThemeRoot(scheme, null).style;
    for (const name of names.FILL_NAMES) {
      const fill = names.fillProperty(name);
      const ink = fillInk(fill, properties, scheme);
      const surface = resolveColourValue(properties[fill], properties, scheme);
      const of = (which) =>
        contrastRatio(
          resolveColourValue(
            properties[FILL_INK_PROPERTY[which]],
            properties,
            scheme,
          ) ?? "",
          surface ?? "",
        );
      const chosen = of(ink);
      const other = of(ink === "ink-inverse" ? "ink-strong" : "ink-inverse");
      if (chosen === null || other === null) continue;
      measured += 1;
      assert.ok(chosen >= other, `${scheme} ${name}: ${chosen} < ${other}`);
    }
  }
  // Most shipped fills are plain colours the contrast check can measure.
  assert.ok(measured >= names.FILL_NAMES.length, `measured ${measured}`);
});

const renderNode = (node, Component) =>
  renderToStaticMarkup(
    createElement(
      ReactFlowProvider,
      null,
      createElement(Component, {
        id: node.id,
        data: node.data,
        selected: false,
        type: node.type,
      }),
    ),
  );

test("marketecture drawing: a filled tile paints the role and its ink; an outline is a 2 px line", () => {
  const { graph } = compileText(MK);
  const hero = renderNode(byId(graph, "hero"), TileNode);
  assert.match(hero, /data-fill="hero"/);
  assert.match(hero, /background:var\(--atlas-brand-diagram-hero\)/);
  assert.match(
    hero,
    /--mk-tile-text:var\(--atlas-brand-brand-ink-(inverse|strong)\)/,
  );
  assert.match(hero, /border-color:transparent/);
  assert.doesNotMatch(hero, /box-outline/);
  const open = renderNode(byId(graph, "open"), TileNode);
  assert.match(open, /data-slot="box-outline" data-outline="dashed"/);
  assert.match(open, /stroke-dasharray="8 6"/);
  assert.match(open, /stroke-width="2"/);
  assert.match(open, /stroke:var\(--atlas-diagram-canvas-line, /);
  assert.match(open, /background:transparent/);
  const paper = renderNode(byId(graph, "paper"), TileNode);
  assert.match(paper, /data-outline="solid"/);
  assert.doesNotMatch(paper, /stroke-dasharray/);
  const top = renderNode(byId(graph, "top"), RegionNode);
  assert.match(top, /background:var\(--atlas-brand-diagram-infra\)/);
  assert.match(top, /--mk-region-title:var\(--atlas-brand-brand-ink-/);
  const side = renderNode(byId(graph, "side"), RegionNode);
  assert.match(side, /data-outline="dashed"/);
});

test("DG-324: a filled box under a story's theme takes the ink that reads on that theme's fill", () => {
  // A theme moving the hero from the default's pale fill to a dark navy, resolved as the server
  // resolves a chain (corporate's layer under it).
  const NAVY = {
    theme: "navy-hero",
    version: "1.0.0",
    extends: "corporate",
    label: "Navy hero",
    diagram: { hero: { light: "#0B1F4D", dark: "#0B1F4D" } },
  };
  const index = createDesignIndex({
    themes: [
      {
        publicationId: "pub-corporate",
        createdAt: "2026-11-08T00:00:00Z",
        manifest: CORPORATE_THEME,
      },
      {
        publicationId: "pub-navy",
        createdAt: "2026-11-08T00:00:01Z",
        manifest: NAVY,
      },
    ],
  });
  const theme = resolveTheme(
    { kind: "diagram", data: { theme: "navy-hero" } },
    index,
  ).effective;
  const { graph } = compileText(MK);
  const node = byId(graph, "hero");
  const inkOf = (markup) =>
    /--mk-tile-text:var\(--atlas-brand-brand-(ink-inverse|ink-strong)\)/.exec(
      markup,
    )?.[1];
  const plain = renderNode(node, TileNode);
  const scoped = renderToStaticMarkup(
    createElement(
      ContentThemeScope,
      { theme, scheme: "light" },
      createElement(
        ReactFlowProvider,
        null,
        createElement(TileNode, {
          id: node.id,
          data: node.data,
          selected: false,
          type: node.type,
        }),
      ),
    ),
  );
  // The default's hero is pale: the strong (dark) ink. The theme's navy hero: the inverse ink.
  assert.equal(inkOf(plain), "ink-strong");
  assert.match(scoped, /data-atlas-theme="navy-hero"/);
  assert.equal(inkOf(scoped), "ink-inverse");
});

test("marketecture drawing: a box without the keys draws exactly as before", () => {
  const { graph } = compileText(MK);
  for (const id of ["plain", "One"].map(
    (label) =>
      graph.nodes.find(
        (n) => n.id === label || n.data.laneGrid?.label === label,
      )?.id,
  )) {
    const html = renderNode(byId(graph, id), TileNode);
    assert.doesNotMatch(
      html,
      /data-fill|data-outline|box-outline|--atlas-brand/,
    );
  }
});

const renderFlow = (type, Component, data) =>
  renderToStaticMarkup(
    createElement(ReactFlow, {
      width: 800,
      height: 600,
      nodeTypes: { [type]: Component },
      nodes: [
        {
          id: "n",
          type,
          position: { x: 0, y: 0 },
          initialWidth: 300,
          initialHeight: 200,
          data,
        },
      ],
      edges: [],
    }),
  );

test("architecture drawing: a filled zone drops its owner hatch; a filled card takes the ink", () => {
  const zone = renderFlow("arch/zone", ZoneNode, {
    title: "Z",
    kind: "generic",
    owner: "saas",
    fill: "zone-vendor-cloud",
    outline: "dashed",
  });
  assert.match(
    zone,
    /background:var\(--atlas-brand-diagram-zone-vendor-cloud\)/,
  );
  assert.match(zone, /data-slot="box-outline" data-outline="dashed"/);
  assert.doesNotMatch(zone, /bg-hairline-hatch/);
  const plainZone = renderFlow("arch/zone", ZoneNode, {
    title: "Z",
    kind: "generic",
    owner: "saas",
  });
  assert.match(plainZone, /bg-hairline-hatch/);
  assert.doesNotMatch(plainZone, /data-fill|box-outline|--atlas-brand/);

  const card = renderFlow("arch/service", ServiceNode, {
    title: "A",
    variant: "card",
    fill: "accent",
  });
  assert.match(card, /background:var\(--atlas-brand-brand-accent\)/);
  assert.match(card, /--muted-foreground:var\(--atlas-brand-brand-ink-/);
  // The icon look paints the mark's tile, not the bare node box.
  const icon = renderFlow("arch/service", ServiceNode, {
    title: "A",
    fill: "accent",
    outline: "solid",
  });
  assert.match(
    icon,
    /data-slot="arch-node-tile" style="[^"]*background:var\(--atlas-brand-brand-accent\)/,
  );
  assert.match(icon, /data-outline="solid"/);
  const plain = renderFlow("arch/service", ServiceNode, { title: "A" });
  assert.doesNotMatch(plain, /data-fill|box-outline|--atlas-brand/);
});

test("publishing keeps fill and outline", () => {
  for (const text of [MK, ARCH]) {
    const published = sanitizePublishedText(text);
    for (const key of ["fill:", "outline:"])
      assert.ok(published.includes(key), key);
  }
});

test("the hosted guide lists the dialect's fill names and tells architecture and marketecture writers about fill and outline", async () => {
  const dialectGuide =
    await import("../../server/managed/mcp/dialect-guide.mjs");
  const { KIND_GUIDES } =
    await import("../../server/managed/mcp/kind-guide.mjs");
  // The server keeps its own copy (it cannot load TypeScript); it must equal the dialect's.
  assert.deepEqual([...dialectGuide.FILL_NAMES], [...names.FILL_NAMES]);
  const [rule] = dialectGuide.FILL_RULES;
  for (const name of names.FILL_NAMES) assert.ok(rule.includes(name), name);
  assert.match(rule, /outline: solid or dashed/);
  assert.match(rule, /never write a colour/);
  const mkRule = KIND_GUIDES.marketecture.rules.find((r) => r.includes("fill"));
  assert.ok(mkRule, "the marketecture guide has a fill rule");
  for (const name of names.FILL_NAMES) assert.ok(mkRule.includes(name), name);
  assert.match(mkRule, /outline \(solid or dashed/);
});
