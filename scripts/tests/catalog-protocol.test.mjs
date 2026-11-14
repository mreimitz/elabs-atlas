// DG-92 S4b — the catalog protocols are `kind: protocol` with `usableIn`, read by both catalog
// readers with no problem or diagnostic. DG-115 (owner 2026-10-27): placed as a node, a protocol
// reads as the node type `service` (it drew as a `note` before) and its card says "Protocol".
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const opts = { root, configFile: false, logLevel: "error" };
const { module: api } = await runnerImport(
  join(root, "src/server-surface.ts"),
  opts,
);
const { module: browser } = await runnerImport(
  join(root, "src/catalog/catalog-merge.ts"),
  opts,
);
const disk = await import(join(root, "server/catalog-fs.mjs"));
const read = (rel) => readFile(join(root, rel), "utf8");
// DG-347: the release catalog is the base catalog with the active organization pack's over it.
const { layeredCatalogTexts } = await import(
  join(root, "server/pack-catalog-files.mjs")
);
const catalogTexts = await layeredCatalogTexts();
const generic = parse(catalogTexts.parts.generic);
const protocols = Object.entries(generic).filter(([, f]) =>
  f.tags?.includes("protocol"),
);

test("every protocol entry is kind: protocol, usable in architecture and sequence", () => {
  assert.ok(protocols.length >= 39);
  for (const [slug, fields] of protocols) {
    assert.equal(fields.kind, "protocol", slug);
    assert.deepEqual(fields.usableIn, ["architecture", "sequence"], slug);
  }
  assert.equal(
    Object.values(generic).filter((f) => f.kind === "note").length,
    0,
    "no protocol is left as a note",
  );
});

test("the RS-08 protocol list is present", () => {
  const want = {
    "TLS 1.3": "tls13",
    "HTTP/1.1": "http11",
    "HTTP/2": "http2",
    WebSocket: "websocket",
    gRPC: "grpc",
    "OAuth 2.0": "oauth2",
    "OpenID Connect": "oidc",
    "SAML 2.0": "saml",
    JWT: "jwt",
    ODBC: "odbc",
    JDBC: "jdbc",
    "QIX Engine API": "qix-engine-api",
    REST: "rest",
    "Server-Sent Events": "sse",
    "Model Context Protocol": "mcp",
    TCP: "tcp",
  };
  for (const [name, slug] of Object.entries(want))
    assert.equal(generic[slug]?.name, name, slug);
});

test("both catalog readers accept the kind without a problem and draw a protocol as a service", async () => {
  const iconNames = new Set(api.ICON_NAMES);
  const live = await disk.readAll(iconNames);
  assert.deepEqual(live.problems, []);
  // DG-168: catalog/design.yaml is the Design family, not a vendor; the readers skip it.
  const { vendors, parts } = catalogTexts;
  const index = JSON.parse(await read("public/icons/index.json"));
  const merged = browser.mergeCatalog({ index, iconNames, vendors, parts });
  assert.deepEqual(merged.problems, []);
  assert.deepEqual(merged.diagnostics, []);
  for (const result of [live, merged]) {
    for (const [slug] of protocols) {
      const entry = result.entries.find(
        (e) => e.name.endsWith(`/${slug}`) && e.name.startsWith("generic/"),
      );
      assert.ok(entry, slug);
      assert.equal(entry.kind, "service", `${slug} supplies type service`);
      assert.equal(entry.icon, generic[slug].icon);
    }
  }
});

test("a protocol node in an architecture diagram compiles as a service node", async () => {
  const iconNames = new Set(api.ICON_NAMES);
  const { entries } = await disk.readAll(iconNames);
  const checked = api.checkDiagram(
    'diagram: "1"\nnodes:\n  - id: t\n    ref: catalog/generic/tls\n  - id: h\n    ref: catalog/generic/http2\n',
    entries,
  );
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  for (const node of checked.spec.nodes)
    assert.equal(node.type, "arch/service");
});

test("DG-115: a protocol node is kept in a published page, no longer dropped as a private note", async () => {
  const iconNames = new Set(api.ICON_NAMES);
  const { entries } = await disk.readAll(iconNames);
  const { module: snapshots } = await runnerImport(
    join(root, "src/viewer/create-snapshot.ts"),
    opts,
  );
  const snapshot = await snapshots.createViewerSnapshot({
    text: 'diagram: "1"\nnodes:\n  - id: tls-node\n    ref: catalog/generic/tls\n  - id: app\n',
    theme: "light",
    catalog: entries,
    iconNames,
    loadDocument: async () => {
      throw Error("Missing");
    },
    loadIcon: async () => ({
      label: "Icon",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.match(snapshot.documents["published.yaml"], /id: tls-node/);
});

test("the fill tool still writes only node types", () => {
  assert.ok(!disk.KINDS.includes("protocol"));
  assert.ok(disk.CATALOG_KINDS.includes("protocol"));
});
