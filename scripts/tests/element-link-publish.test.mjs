/**
 * DG-286 M6b: a published stand-alone diagram links to no hosted document (DG-147's rule). The
 * publish sanitizer (`viewer/manifest.ts`) keeps only the web addresses of every element's
 * `links`, in the root and in every embedded component, and drops a list left empty; so the
 * published file names no workspace item, section or story. The web links stay as written.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { createViewerSnapshot } = await load("viewer/create-snapshot.ts");
const { validateSnapshot } = await load("viewer/manifest.ts");
const { compileText } = await load("state/compile-text.ts");

const DIAGRAM = "0b5e8f52-6f7a-4d3e-9c11-3a0f6c2d8601";
const DOC = "6d2c1e90-8b4f-4a7e-b5d2-9e3f0a1c8602";
const rootText = `diagram: "1"
title: Orders
zones:
  - id: cloud
    title: Cloud
    links: ["ws/${DOC}#section:setup"]
    children:
      - id: api
        title: API
        links:
          - "ws/${DIAGRAM}#story"
          - {to: "https://example.org/api", title: API guide}
          - {to: "ws/${DOC}", title: Runbook}
nodes:
  - {id: team, ref: ws/team/child}
`;
const childText = `diagram: "1"
title: Shared child
component: {description: Shared component}
nodes:
  - id: leaf
    title: Leaf
    links: ["ws/${DOC}#part:notes/a/section:method", "https://example.org/leaf"]
`;

const publish = () =>
  createViewerSnapshot({
    theme: "light",
    text: rootText,
    catalog: [],
    iconNames: new Set(["lucide/box"]),
    loadDocument: async (path) => {
      assert.equal(path, "team/child.yaml");
      return childText;
    },
    loadIcon: async () => ({
      label: "Box",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });

test("published links keep only web addresses, in the root and in an embedded component", async () => {
  const snapshot = await publish();
  validateSnapshot(snapshot);
  const serialized = JSON.stringify(snapshot.documents);
  for (const leak of [DIAGRAM, DOC, "#story", "#section:", "#part:", "Runbook"])
    assert.ok(!serialized.includes(leak), leak);
  const published = snapshot.documents["published.yaml"];
  const child = snapshot.documents["embedded/component-1.yaml"];
  const files = new Map(
    Object.entries(snapshot.documents).map(([path, text]) => [
      path,
      { text, mtime: 1 },
    ]),
  );
  const nodeOf = (text, id) => {
    const compiled = compileText(text, { files });
    assert.equal(compiled.ok, true, JSON.stringify(compiled.issues ?? []));
    return compiled.graph.nodes.find((node) => node.id === id);
  };
  assert.deepEqual(nodeOf(published, "api").data.links, [
    { to: "https://example.org/api", title: "API guide" },
  ]);
  // The zone had only an Atlas link: its list is gone.
  assert.equal("links" in nodeOf(published, "cloud").data, false);
  assert.doesNotMatch(published, /^\s+links: \[\]/m);
  assert.deepEqual(nodeOf(child, "leaf").data.links, [
    { to: "https://example.org/leaf" },
  ]);
});
