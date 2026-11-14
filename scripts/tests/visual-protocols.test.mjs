import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}src/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { checkText } = await load("spec/check-text.ts");
const { catalogLookupOf } = await load("spec/dialect/catalog-refs.ts");
const { resolveVisual } = await load("visual/resolve-visual.ts");
const { layoutVisualLens } = await load("visual/lens-lane-grid.ts");
const { buildVisualGraph } = await load("visual/build-visual-graph.ts");
const { visualGeometryIssues } = await load("visual/check-visual-geometry.ts");
const { visualProtocols } = await load("visual/visual-protocols.ts");
const { VisualFlowLabel } = await load("visual/visual-flow-edge.tsx");
const { createViewerSnapshot } = await load("viewer/create-snapshot.ts");
const entry = {
  name: "generic/https",
  vendor: "generic",
  slug: "https",
  kind: "service",
  label: "HTTPS",
  icon: "lucide/lock",
  description: "Frozen description",
  documentation: "Frozen details",
  tags: ["protocol"],
  aliases: [],
  curated: true,
};
const ftp = {
  ...entry,
  name: "generic/ftp",
  slug: "ftp",
  label: "FTP",
  icon: "lucide/file",
};
const iconNames = new Set([entry.icon, ftp.icon]);
const base = `diagram: "1"
nodes: [{id: a}, {id: b, type: actor}]
flows:
 - a -> b: {label: Transfer, protocol: HTTPS 443, protocolRef: catalog/generic/https, secure: tls}
visual:
 lanes: [{id: source, role: sources, title: Source}, {id: target, role: targets, title: Target}]
 boxes:
  - {id: a, lane: source, title: A, members: [a]}
  - {id: b, lane: target, title: B, members: [b]}
`;
const lensOf = (yaml = base, entries = [entry]) => {
  const catalog = catalogLookupOf(entries);
  const checked = checkText(yaml, iconNames, { catalog });
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  const resolved = resolveVisual(checked.ast, { catalog });
  assert.deepEqual(resolved.issues, []);
  return resolved.lens;
};
const graphOf = (lens) => buildVisualGraph(lens, layoutVisualLens(lens));

test("visual graph and label retain frozen protocol identity, explicit text and one compact focusable chip", () => {
  const lens = lensOf();
  const data = graphOf(lens).edges[0].data;
  assert.deepEqual(data.protocols, [
    {
      protocol: "HTTPS 443",
      protocolRef: "catalog/generic/https",
      protocolCatalog: entry,
      secure: "tls",
    },
  ]);
  assert.deepEqual(visualGeometryIssues(lens), []);
  assert.ok(data.protocolLabelWidth <= data.labelMaxWidth);
  const markup = renderToStaticMarkup(createElement(VisualFlowLabel, { data }));
  assert.match(markup, /<code>HTTPS 443<\/code>/);
  assert.match(markup, /catalog details, TLS/);
  assert.match(markup, /tabindex="0"/);
  assert.match(markup, /data-protocol-ref="catalog\/generic\/https"/);
  assert.equal((markup.match(/data-slot="arch-mark"/g) ?? []).length, 1);
  assert.match(markup, /width="12"/);
  assert.match(markup, new RegExp(`width:${data.protocolLabelWidth}px`));
});

test("annotated visual bundles retain distinct complete snapshots and deduplicate equal protocol chips", () => {
  const yaml =
    base.replace(
      "visual:",
      ` - a -> b: {label: Other, protocol: FTP 21, protocolRef: catalog/generic/ftp}
 - a -> b: {label: Repeated, protocol: HTTPS 443, protocolRef: catalog/generic/https, secure: tls}
visual:`,
    ) + " flows: [{from: a, to: b, label: Combined}]\n";
  const lens = lensOf(yaml, [entry, ftp]);
  assert.equal(lens.flows.length, 1);
  assert.equal(lens.flows[0].relationships.length, 3);
  const protocols = graphOf(lens).edges[0].data.protocols;
  assert.equal(protocols.length, 2);
  assert.deepEqual(
    protocols.map((p) => p.protocolCatalog),
    [entry, ftp],
  );
  assert.deepEqual(visualGeometryIssues(lens), []);
  const altered = {
    ...lens.flows[0],
    relationships: [
      ...lens.flows[0].relationships,
      {
        ...lens.flows[0].relationships[0],
        protocolCatalog: { ...entry, description: "Other revision" },
      },
    ],
  };
  assert.equal(visualProtocols(altered).length, 3);
  const reordered = {
    ...lens.flows[0],
    relationships: [
      ...lens.flows[0].relationships,
      {
        ...lens.flows[0].relationships[0],
        protocolCatalog: Object.fromEntries(Object.entries(entry).reverse()),
      },
    ],
  };
  assert.equal(visualProtocols(reordered).length, 2);
});

test("legacy visual flow protocol text and security retain the exact no-ref geometry and markup", () => {
  const legacy = lensOf(
    base.replace(", protocolRef: catalog/generic/https", ""),
  );
  const plain = lensOf(
    base.replace(
      ", protocol: HTTPS 443, protocolRef: catalog/generic/https, secure: tls",
      "",
    ),
  );
  assert.deepEqual(layoutVisualLens(legacy), layoutVisualLens(plain));
  assert.deepEqual(graphOf(legacy).nodes, graphOf(plain).nodes);
  assert.deepEqual(graphOf(legacy).edges[0].data, graphOf(plain).edges[0].data);
  const markup = renderToStaticMarkup(
    createElement(VisualFlowLabel, { data: graphOf(legacy).edges[0].data }),
  );
  assert.doesNotMatch(markup, /catalog details|arch-mark|<code>|tabindex/);
});

test("protocol-only and explicitly blank labels render catalog access without inventing protocol text", () => {
  for (const text of [undefined, ""]) {
    const yaml = base.replace(
      "label: Transfer, protocol: HTTPS 443, ",
      text === undefined ? "" : 'protocol: "", ',
    );
    const lens = lensOf(yaml);
    const data = graphOf(lens).edges[0].data;
    assert.equal(data.protocols[0].protocol, text === undefined ? "HTTPS" : "");
    assert.deepEqual(visualGeometryIssues(lens), []);
    const markup = renderToStaticMarkup(
      createElement(VisualFlowLabel, { data }),
    );
    assert.match(markup, /catalog details/);
    assert.equal(markup.includes("<code>HTTPS</code>"), text === undefined);
  }
});

test("offline publication rebuilds the same visual protocol graph solely from embedded catalog metadata", async () => {
  const snapshot = await createViewerSnapshot({
    text: base,
    theme: baseSchemes.dark,
    catalog: [entry],
    iconNames,
    loadDocument: async () => {
      throw Error("Unexpected document");
    },
    loadIcon: async () => ({
      label: "Pinned mark",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  const restored = JSON.parse(JSON.stringify(snapshot));
  const live = graphOf(lensOf());
  const offline = graphOf(
    lensOf(restored.documents[restored.root], restored.catalog),
  );
  assert.deepEqual(offline, live);
});

test("catalog labels reserve unclipped clearance on same-lane, skipping and control-plane routes", () => {
  for (const mode of ["same", "skip", "control-data", "control-control"]) {
    const lens = lensOf();
    if (mode === "same") lens.boxes[1].lane = lens.boxes[0].lane;
    if (mode === "skip") {
      lens.lanes.splice(1, 0, {
        id: "middle",
        title: "Middle",
        role: "processing",
      });
      lens.boxes.push({
        ...lens.boxes[0],
        id: "middle",
        lane: "middle",
        members: [],
      });
    }
    if (mode.startsWith("control")) lens.boxes[0].controlPlane = true;
    if (mode === "control-control") lens.boxes[1].controlPlane = true;
    const data = graphOf(lens).edges[0].data;
    assert.ok(
      data.protocolLabelWidth <= data.labelMaxWidth,
      `${mode}: ${data.protocolLabelWidth} > ${data.labelMaxWidth}`,
    );
    assert.deepEqual(visualGeometryIssues(lens), [], mode);
  }
});

test("DG-114: visual chips keep a diagram's identity; aggregation follows the diagram", () => {
  const gateway = {
    path: "refs/gateway.yaml",
    title: "Data gateway",
    kind: "architecture",
  };
  const broker = {
    path: "refs/broker.yaml",
    title: "Broker",
    kind: "sequence",
  };
  const rel = (protocolRef, protocolComponent) => ({
    id: protocolRef,
    from: "a",
    to: "b",
    protocolRef,
    protocol: protocolComponent.title,
    protocolComponent,
  });
  const same = visualProtocols({
    relationships: [
      rel("ws/refs/gateway", gateway),
      rel("ws/refs/gateway", gateway),
    ],
  });
  assert.equal(same.length, 1);
  assert.deepEqual(same[0].protocolComponent, gateway);
  assert.equal(
    visualProtocols({
      relationships: [
        rel("ws/refs/gateway", gateway),
        rel("ws/refs/broker", broker),
      ],
    }).length,
    2,
  );
});

test("DG-114: a compiled visual chip names the workspace diagram", () => {
  const yaml = base.replace(
    "protocol: HTTPS 443, protocolRef: catalog/generic/https",
    "protocolRef: ws/refs/gateway",
  );
  const files = new Map([
    [
      "refs/gateway.yaml",
      {
        text: 'diagram: "1"\ntitle: Data gateway\nnodes: [{ id: gw }]\n',
        mtime: 1,
      },
    ],
  ]);
  const checked = checkText(yaml, iconNames, { files });
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  const lens = resolveVisual(checked.ast, {
    catalog: catalogLookupOf([]),
  }).lens;
  const [chip] = graphOf(lens).edges[0].data.protocols;
  assert.equal(chip.protocol, "Data gateway");
  assert.equal(chip.protocolComponent.kind, "architecture");
});
