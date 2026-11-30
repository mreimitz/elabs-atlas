// DG-111 step 1: a catalog-referenced node offers its documentation and "View in catalog" in hosted
// mode, local behaviour is unchanged, and opening a component's own document stays gated.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const root = fileURLToPath(new URL("../../", import.meta.url));
// The app's stores pass no server snapshot (browser only); as in hosted-home-collections.test.mjs,
// a shim lets the app's own modules read the client snapshot during static rendering.
globalThis.window = {
  location: { hash: "", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
};
const SHIM = "/@hosted-docs-react-shim";
const plugins = [
  {
    name: "hosted-docs-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins,
    })
  ).module;
// One module graph, so the card and the test share the same diagram store.
const { CardBody, diagramActions, managedPath } = await load(
  "scripts/tests/fixtures/hosted-catalog-docs-entry.ts",
);

const base = {
  name: "AWS Glue",
  icon: "aws/glue",
  badges: [],
  documentation: "Glue runs ETL jobs.",
};
const catalogDetails = { ...base, catalog: { vendor: "aws", entry: "glue" } };
const componentDetails = { ...base, componentPath: "components/billing.yaml" };
const render = (details, path) => {
  diagramActions.load("", path);
  return renderToStaticMarkup(
    createElement(CardBody, { details, titleId: "t" }),
  );
};
const hosted = managedPath("11111111-1111-1111-1111-111111111111");

test("hosted: catalog node offers documentation and open in catalog", () => {
  const html = render(catalogDetails, hosted);
  assert.match(html, /Read documentation for AWS Glue/);
  assert.match(
    html,
    /href="#[^"]*catalog[^"]*aws[^"]*glue[^"]*"[^>]*>View in catalog/,
  );
});
test("local: catalog node behaves as before", () => {
  const html = render(catalogDetails, "workspace/a.yaml");
  assert.match(html, /Read documentation for AWS Glue/);
  assert.match(html, />View in catalog</);
});
test("component open stays gated in hosted, available locally", () => {
  const h = render(componentDetails, hosted);
  assert.doesNotMatch(h, /Open diagram/);
  assert.doesNotMatch(h, /View in catalog/);
  assert.match(render(componentDetails, "workspace/a.yaml"), /Open diagram/);
});
