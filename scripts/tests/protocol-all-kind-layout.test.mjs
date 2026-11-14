import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { protocolConnectionFixtures } from "../fixtures/protocol-connections.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { checkDiagram } = await load("src/server-surface.ts");
const { protocolLabelSize, withProtocolSize } = await load(
  "src/edges/protocol-label-size.ts",
);
const { ProtocolLabelFrame } = await load("src/edges/protocol-label-frame.tsx");
const { layoutProcess, checkProcessGeometry } = await load(
  "src/layout/families/swimlane-layered.ts",
);
const { layoutTree, checkTreeGeometry } = await load(
  "src/layout/families/tree.ts",
);
const { layoutErd, checkErdGeometry } = await load(
  "src/layout/families/erd-layered.ts",
);
const { checkLaneGridGeometry } = await load(
  "src/layout/families/lane-grid-check.ts",
);
const { layoutLaneGridScene } = await load("src/layout/families/lane-grid.ts");
const entry = {
  name: "generic/protocols/web/https",
  vendor: "generic",
  label: "HTTPS",
  icon: "lucide/lock",
  tags: ["protocol"],
};
const fixtures = protocolConnectionFixtures(`catalog/${entry.name}`);
function sceneOf(fixture, noLabel = false) {
  const text = noLabel
    ? fixture.text
        .replace(/label: Exchange, /g, "")
        .replace(/linkLabel: Exchange, /g, "")
        .replace(/label: Return, /g, "")
    : fixture.text;
  const result = checkDiagram(text, [entry]);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  return {
    nodes: result.spec.nodes.map((n) => ({ ...n, position: { x: 0, y: 0 } })),
    edges: result.spec.edges,
  };
}
function verify(scene, routes) {
  for (const edge of scene.edges) {
    if (!edge.data.protocolRef) continue;
    const route = routes.find((route) => route.id === edge.id);
    const box = route?.label?.box ?? route?.label?.rect;
    const chip = protocolLabelSize(edge.data);
    assert.ok(box, `${edge.type} ${edge.id} has allocated label`);
    assert.ok(
      box.width >= chip.width,
      `${edge.type} width ${box.width} >= ${chip.width}`,
    );
    assert.ok(
      box.height >= chip.height,
      `${edge.type} height ${box.height} >= ${chip.height}`,
    );
    const markup = renderToStaticMarkup(
      createElement(ProtocolLabelFrame, {
        data: edge.data,
        width: box.width,
        height: box.height,
      }),
    );
    assert.match(markup, /data-slot="connection-label-frame"/);
    assert.match(markup, /data-slot="arch-mark"/);
    assert.match(markup, /width="12"/);
    assert.match(markup, /HTTPS 443/);
  }
}
for (const noLabel of [false, true]) {
  const suffix = noLabel ? "protocol only" : "relationship and protocol";
  test(`marketecture ${suffix} allocates measured chip`, () => {
    const scene = sceneOf(
      fixtures.find((f) => f.kind === "marketecture"),
      noLabel,
    );
    const layout = layoutLaneGridScene(scene);
    verify(scene, layout.arrows);
    assert.deepEqual(checkLaneGridGeometry(layout), []);
  });
  for (const direction of ["TB", "LR"])
    test(`process ${direction} ${suffix} allocates next and annotation protocol chips`, async () => {
      const scene = sceneOf(
        fixtures.find((f) => f.kind === "process"),
        noLabel,
      );
      const layout = await layoutProcess(scene, { direction });
      verify(scene, [...layout.next, ...layout.associations]);
      assert.deepEqual(
        checkProcessGeometry(layout, scene).filter(
          (i) => i.severity === "error",
        ),
        [],
      );
    });
  for (const arrangement of ["layered", "star", "stress"])
    test(`ERD ${arrangement} ${suffix} allocates protocol without changing cardinalities`, async () => {
      const scene = sceneOf(
        fixtures.find((f) => f.kind === "erd"),
        noLabel,
      );
      const { erd } = await layoutErd(scene.nodes, scene.edges, {
        arrangement,
      });
      verify(scene, erd.relations);
      assert.deepEqual(
        checkErdGeometry(erd, scene).filter((i) => i.severity === "error"),
        [],
      );
    });
  for (const options of [
    { variant: "tidy", direction: "TB" },
    { variant: "tidy", direction: "LR" },
    { variant: "radial" },
  ])
    test(`tree ${JSON.stringify(options)} ${suffix} allocates both connection chips`, () => {
      const scene = sceneOf(
        fixtures.find((f) => f.kind === "tree"),
        noLabel,
      );
      const layout = layoutTree(scene, undefined, options);
      verify(scene, [...layout.links, ...layout.cross]);
      const collisions = checkTreeGeometry(layout, scene).filter(
        (i) => i.code === "label-overlap",
      );
      assert.deepEqual(collisions, []);
    });
}
test("absent protocol metadata leaves measurement and markup exactly unchanged", () => {
  const size = { width: 100, height: 20 };
  assert.equal(withProtocolSize({}, size), size);
  assert.equal(
    renderToStaticMarkup(
      createElement(
        ProtocolLabelFrame,
        { data: {}, ...size },
        createElement("span", null, "Relationship"),
      ),
    ),
    "<span>Relationship</span>",
  );
});
