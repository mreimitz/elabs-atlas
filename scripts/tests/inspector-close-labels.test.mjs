import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { InspectorPanel } = await server.ssrLoadModule(
  "/src/compat/flow/inspector-panel.tsx",
);

for (const closeLabel of ["Close comments", "Close details"])
  test(`inspector: ${closeLabel} preserves published panel and names its close action`, () => {
    const html = renderToStaticMarkup(
      h(InspectorPanel, {
        closeLabel,
        title: "Context panel",
        open: true,
        onClose() {},
        children: h("p", null, "Panel content"),
      }),
    );
    assert.match(html, /data-slot="inspector-panel"/);
    assert.ok(html.includes(`aria-label="${closeLabel}"`));
    assert.ok(!html.includes('aria-label="Close inspector"'));
    assert.match(html, /Panel content/);
  });

test("inspector: an ordinary node inspector keeps its published default close name", () => {
  const html = renderToStaticMarkup(
    h(InspectorPanel, {
      title: "Node",
      open: true,
      onClose() {},
      children: "Node content",
    }),
  );
  assert.match(html, /aria-label="Close inspector"/);
});
