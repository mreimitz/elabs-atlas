import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { testViteServer } from "./helpers/vite-server.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { protocolDetails, protocolComponentDetails } = await load(
  "src/edges/protocol-details.ts",
);
const { ProtocolChip } = await load("src/edges/protocol-chip.tsx");
const { clusterParts } = await load("src/edges/edge-label-size.ts");
const entry = {
  name: "generic/protocols/web/https",
  vendor: "generic",
  label: "HTTPS",
  icon: "lucide/lock",
  description: "Pinned HTTPS description",
  documentation: "Pinned details",
  docs: "javascript:alert(1)",
  tags: ["protocol"],
};
test("protocol details preserve snapshot identity, security and safe link policy", () => {
  const details = protocolDetails(entry, "tls");
  assert.equal(details.name, "HTTPS");
  assert.equal(details.subtitle, entry.name);
  assert.equal(details.description, entry.description);
  assert.equal(details.documentation, entry.documentation);
  assert.deepEqual(details.badges, ["TLS"]);
  assert.equal(details.docs, undefined);
  assert.deepEqual(details.catalog, {
    vendor: "generic",
    entry: "protocols/web/https",
  });
  assert.equal(
    protocolDetails({ ...entry, docs: "https://example.org/docs" }).docs,
    "https://example.org/docs",
  );
});
test("DG-114: a protocol-tagged entry says Protocol; any other catalog item names its kind", () => {
  assert.equal(protocolDetails(entry).eyebrow, "Protocol");
  assert.equal(
    protocolDetails({
      ...entry,
      kind: "datastore",
      tags: ["protocol"],
    }).eyebrow,
    "Protocol",
  );
  assert.equal(
    protocolDetails({ ...entry, kind: "datastore", tags: [] }).eyebrow,
    "Data store",
  );
  assert.equal(
    protocolDetails({ ...entry, kind: undefined, tags: undefined }).eyebrow,
    "Protocol",
  );
});
test("protocol chip replaces security glyph with one compact catalog mark and keeps explicit text", () => {
  const markup = renderToStaticMarkup(
    createElement(ProtocolChip, {
      data: {
        protocol: "HTTPS 443",
        protocolRef: `catalog/${entry.name}`,
        protocolCatalog: entry,
        secure: "tls",
      },
    }),
  );
  assert.equal((markup.match(/data-slot="arch-mark"/g) ?? []).length, 1);
  assert.equal((markup.match(/<svg/g) ?? []).length, 1);
  assert.match(markup, /width="12"/);
  assert.match(markup, /height="12"/);
  assert.match(markup, /<code>HTTPS 443<\/code>/);
  assert.match(markup, /tabindex="0"/);
  assert.match(markup, /aria-haspopup="dialog"/);
  assert.match(markup, /catalog details, TLS/);
  assert.doesNotMatch(markup, /data-slot="details-card"/);
});
test("legacy protocol/security chip has no added focus stop or catalog behavior", () => {
  const markup = renderToStaticMarkup(
    createElement(ProtocolChip, {
      data: { protocol: "HTTPS 443", secure: "tls" },
    }),
  );
  assert.match(markup, /<code>HTTPS 443<\/code>/);
  assert.equal((markup.match(/<svg/g) ?? []).length, 1);
  assert.doesNotMatch(markup, /tabindex|aria-haspopup|arch-mark/);
  assert.equal(
    clusterParts({ protocol: "FTP", protocolCatalog: entry }, "data")
      .protocolGlyph,
    true,
  );
  assert.equal(clusterParts({ protocol: "FTP" }, "data").protocolGlyph, false);
});

test("pinned protocol marks ignore live icon replacement chains", async () => {
  const server = await testViteServer({
    root,
    configFile: false,
    logLevel: "error",
    server: { middlewareMode: true, hmr: false },
  });
  try {
    const { ProtocolChip: SharedChip } = await server.ssrLoadModule(
      "/src/edges/protocol-chip.tsx",
    );
    const { ArchMark } = await server.ssrLoadModule("/src/nodes/arch-mark.tsx");
    const { setIconLibrary } = await server.ssrLoadModule(
      "/src/icons/icon-library.ts",
    );
    setIconLibrary({
      images: {},
      replacements: { "lucide/lock": "lucide/box" },
    });
    assert.match(
      renderToStaticMarkup(createElement(ArchMark, { icon: "lucide/lock" })),
      /lucide-box/,
    );
    const markup = renderToStaticMarkup(
      createElement(SharedChip, {
        data: { protocol: "HTTPS", protocolCatalog: entry, secure: "none" },
      }),
    );
    assert.match(markup, /lucide-lock/);
    assert.doesNotMatch(markup, /lucide-box/);
    const { registerServiceLogos } = await import("@elabs-ai/components-icons");
    registerServiceLogos({
      "aws/lambda": { label: "Replaced lambda", src: "/wrong-live-image.svg" },
    });
    const vendorMarkup = renderToStaticMarkup(
      createElement(SharedChip, {
        data: {
          protocol: "HTTPS",
          protocolCatalog: { ...entry, icon: "aws/lambda" },
        },
      }),
    );
    assert.match(vendorMarkup, /icons\/aws\//);
    assert.doesNotMatch(vendorMarkup, /wrong-live-image/);
    assert.match(markup, /No transport security/);
    assert.deepEqual(protocolDetails(entry, "none").badges, [
      "No transport security",
    ]);
  } finally {
    await server.close();
  }
});

test("the padded badge and count are inside the single protocol hover and focus boundary", () => {
  const markup = renderToStaticMarkup(
    createElement(ProtocolChip, {
      data: {
        protocol: "HTTPS 443",
        protocolRef: `catalog/${entry.name}`,
        protocolCatalog: entry,
        secure: "tls",
      },
      badge: {
        className: "border-ring",
        style: { width: 140 },
        prefix: createElement("span", { className: "text-meta" }, "×4"),
      },
    }),
  );
  const outer = markup.match(/^<span[^>]*>/)?.[0];
  assert.ok(outer);
  assert.match(outer, /data-slot="badge"/);
  assert.match(outer, /px-2\.5/);
  assert.match(outer, /py-0\.5/);
  assert.match(outer, /role="button"/);
  assert.match(outer, /tabindex="0"/);
  assert.match(outer, /data-protocol-trigger=""/);
  assert.match(outer, /style="width:140px"/);
  assert.equal((markup.match(/tabindex=/g) ?? []).length, 1);
  assert.match(
    markup,
    />×4<\/span><span class="[^"]*font-mono[^"]*" data-slot="edge-label-cluster-protocol">/,
  );
  assert.equal((markup.match(/<svg/g) ?? []).length, 1);
  assert.match(markup, /width="12"/);
});

test("framed legacy chips retain the exact existing badge markup and no focus stop", async () => {
  const { Badge } = await import("@elabs-ai/components-ui");
  const { CLUSTER_CLASS } = await load("src/edges/edge-label-size.ts");
  const data = { protocol: "HTTPS 443", secure: "tls" };
  const className = `${CLUSTER_CLASS.pill} border-ring`;
  const prefix = createElement("span", { className: "text-meta" }, "×4");
  const before = renderToStaticMarkup(
    createElement(
      Badge,
      { variant: "outline", className },
      prefix,
      createElement(ProtocolChip, { data }),
    ),
  );
  const after = renderToStaticMarkup(
    createElement(ProtocolChip, { data, badge: { className, prefix } }),
  );
  assert.equal(after, before);
  assert.doesNotMatch(after, /tabindex|role="button"/);
});

test("DG-114: a diagram chip's card names its kind and draws its mark", () => {
  const tree = protocolComponentDetails({
    path: "refs/org-chart.yaml",
    title: "Org chart",
    kind: "tree",
  });
  assert.equal(tree.eyebrow, "Tree");
  assert.equal(tree.icon, "lucide/folder-tree");
  assert.equal(tree.componentPath, "refs/org-chart.yaml");
  const own = protocolComponentDetails({
    path: "refs/gateway.yaml",
    title: "Data gateway",
    kind: "architecture",
    icon: "lucide/server",
  });
  assert.equal(own.icon, "lucide/server");
});

test("DG-114: a diagram chip is focusable and shows its kind's mark", () => {
  const html = renderToStaticMarkup(
    createElement(ProtocolChip, {
      data: {
        protocol: "Org chart",
        protocolRef: "ws/refs/org-chart",
        protocolComponent: {
          path: "refs/org-chart.yaml",
          title: "Org chart",
          kind: "tree",
        },
      },
    }),
  );
  assert.match(html, /tabindex="0"/);
  assert.equal(html.match(/data-slot="arch-mark"/g)?.length, 1);
  assert.match(html, /lucide-folder-tree/);
});
