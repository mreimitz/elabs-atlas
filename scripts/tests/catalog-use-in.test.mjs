// DG-93 D4a — the `usableIn` facet, the `tile` field, the connectivity part
// and its folders, in both catalog readers (server/catalog-fs.mjs and src/catalog/catalog-merge.ts),
// the MCP filter's search core, the entry page snippets and the editor's kind lookup.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";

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
const { module: snippets } = await runnerImport(
  join(root, "src/catalog/entry-snippet.ts"),
  opts,
);
const { module: editor } = await runnerImport(
  join(root, "src/editor/editor-kind.ts"),
  opts,
);
const disk = await import(join(root, "server/catalog-fs.mjs"));
const read = (rel) => readFile(join(root, rel), "utf8");
const iconNames = new Set(api.ICON_NAMES);
const index = JSON.parse(await read("public/icons/index.json"));
// DG-347: the catalog as shipped, the active organization pack layered over catalog/.
const layered = await layeredCatalogTexts();
const connectivity = parse(layered.parts.connectivity);
const hierarchy = parse(layered.hierarchy);
// The base part, as every pack ships it (a pack may add entries, never remove one).
const baseConnectivity = parse(await read("catalog/parts/connectivity.yaml"));

async function readBrowser(extraParts = {}) {
  const { vendors, parts } = layered;
  return browser.mergeCatalog({
    index,
    iconNames,
    vendors,
    parts: { ...parts, ...extraParts },
  });
}

test("the server's kind list is the app's DIAGRAM_KINDS", () => {
  assert.deepEqual(disk.DIAGRAM_KINDS, [...api.DIAGRAM_KINDS]);
});

test("every connectivity part is a service-or-store tile usable in marketecture and architecture", () => {
  for (const [file, parts] of [["connectivity", connectivity]]) {
    for (const [slug, f] of Object.entries(parts)) {
      const at = `${file}/${slug}`;
      assert.deepEqual(f.usableIn, ["marketecture", "architecture"], at);
      assert.ok(f.icon.startsWith("lucide/"), `${at} uses a generic icon`);
      assert.ok(iconNames.has(f.icon), at);
      assert.ok(f.description.length > 0 && f.description.length <= 140, at);
      assert.ok(f.tile.short && f.tile.caption, at);
      assert.ok(
        f.tile.short.length <= 26,
        `${at}: the tile label is short (${f.tile.short.length})`,
      );
      assert.ok(
        f.tile.caption.endsWith("."),
        `${at}: the caption is a sentence`,
      );
    }
  }
});

test("the base connectivity vocabulary: its sources and targets", () => {
  const sources = Object.values(baseConnectivity)
    .filter((f) => f.tags.includes("source"))
    .map((f) => f.tile.short);
  assert.deepEqual(sources, [
    "RDBMS",
    "Data warehouse",
    "Data lake",
    "SAP",
    "SaaS",
    "Apps",
    "Mainframe",
    "Stream",
    "Files",
  ]);
  const targets = Object.values(baseConnectivity)
    .filter((f) => f.tags.includes("target"))
    .map((f) => f.tile.short);
  assert.deepEqual(targets, [
    "Iceberg",
    "Database",
    "Lakehouse",
    "Warehouse",
    "Streaming",
    "Vector",
    "File",
  ]);
  // The shipped part keeps every base entry.
  for (const slug of Object.keys(baseConnectivity))
    assert.ok(connectivity[slug], slug);
});

test("every connectivity part has a folder, and the folders and base roots exist", () => {
  for (const [file, parts] of [["connectivity", connectivity]])
    for (const slug of Object.keys(parts)) {
      const folder = hierarchy.entries[`${file}/${slug}`];
      assert.ok(folder, `${file}/${slug} has a folder`);
      assert.ok(hierarchy.folders[folder], `${folder} is declared`);
    }
  // The base roots stay, in base order; a pack may add its own between them.
  const base = [
    "generic",
    "connectivity",
    "illustration-primitives",
    "vendors",
  ];
  assert.deepEqual(
    hierarchy.roots.map((r) => r.id).filter((id) => base.includes(id)),
    base,
  );
  assert.equal(hierarchy.labels.connectivity, "Connectivity");
  assert.doesNotThrow(() => disk.readAll(iconNames));
});

test("both readers accept the connectivity part without a problem and expose usableIn and tile", async () => {
  const live = await disk.readAll(iconNames);
  assert.deepEqual(live.problems, []);
  const merged = await readBrowser();
  assert.deepEqual(merged.problems, []);
  assert.deepEqual(merged.diagnostics, []);
  for (const result of [live, merged]) {
    const bySlug = new Map(
      result.entries
        .filter((e) => e.vendor === "connectivity")
        .map((e) => [`${e.vendor}/${e.slug}`, e]),
    );
    assert.equal(bySlug.size, Object.keys(connectivity).length);
    for (const [file, parts] of [["connectivity", connectivity]])
      for (const [slug, f] of Object.entries(parts)) {
        const e = bySlug.get(`${file}/${slug}`);
        assert.deepEqual(e.usableIn, ["marketecture", "architecture"]);
        assert.deepEqual(e.tile, f.tile);
        assert.equal(e.label, f.name);
        assert.equal(e.icon, f.icon);
      }
  }
  // Both readers agree on every entry's usableIn and tile.
  const key = (e) => JSON.stringify([e.usableIn ?? null, e.tile ?? null]);
  const diskBy = new Map(
    live.entries.map((e) => [e.legacyName ?? e.name, key(e)]),
  );
  for (const e of merged.entries) {
    // The browser merge has no hierarchy applied: names are legacy `vendor/slug`.
    assert.equal(diskBy.get(e.name), key(e), e.name);
  }
});

test("an entry without usableIn reads exactly as before", async () => {
  const { entries } = await disk.readAll(iconNames);
  const lambda = entries.find(
    (e) => e.legacyName === "aws/lambda" || e.name === "aws/lambda",
  );
  assert.ok(lambda);
  assert.equal("usableIn" in lambda, false);
  assert.equal("tile" in lambda, false);
});

test("an invalid usableIn or tile is a positioned problem; the entry stays and reads as usable everywhere", async () => {
  const text = [
    "bad-kind:",
    "  icon: lucide/box",
    "  kind: service",
    "  usableIn: [architecture, gantt]",
    "bad-shape:",
    "  icon: lucide/box",
    "  kind: service",
    "  usableIn: sequence",
    "empty:",
    "  icon: lucide/box",
    "  kind: service",
    "  usableIn: []",
    "bad-tile:",
    "  icon: lucide/box",
    "  kind: service",
    "  tile: { caption: only a caption }",
    "fine:",
    "  icon: lucide/box",
    "  kind: service",
    "  usableIn: [sequence, sequence]",
    "  tile: { short: Fine }",
    "",
  ].join("\n");
  const merged = await readBrowser({ probe: text });
  const codes = merged.diagnostics.map((d) => `${d.code}:${d.slug}`);
  assert.deepEqual(codes, [
    "catalog-usablein-invalid:bad-kind",
    "catalog-usablein-invalid:bad-shape",
    "catalog-usablein-invalid:empty",
    "catalog-tile-invalid:bad-tile",
  ]);
  assert.ok(
    merged.problems.includes(
      'catalog/parts/probe.yaml: "bad-kind" has an invalid usableIn (["architecture","gantt"]); use a non-empty list of architecture, marketecture, process, sequence, erd, tree, illustration. The entry stays usable in every kind.',
    ),
  );
  const probe = (slug) =>
    merged.entries.find((e) => e.name === `probe/${slug}`);
  for (const slug of ["bad-kind", "bad-shape", "empty", "bad-tile"]) {
    assert.ok(probe(slug), `${slug} is kept`);
    assert.equal("usableIn" in probe(slug), false, slug);
    assert.equal("tile" in probe(slug), false, slug);
  }
  assert.deepEqual(probe("fine").usableIn, ["sequence"]);
  assert.deepEqual(probe("fine").tile, { short: "Fine" });

  // The server reader words the same problems the same way.
  const parsed = parse(text);
  const live = Object.entries(parsed).flatMap(([slug, fields]) =>
    disk.fieldProblems("catalog/parts/probe.yaml", slug, fields),
  );
  const mine = merged.problems.filter((p) =>
    p.startsWith("catalog/parts/probe.yaml"),
  );
  assert.deepEqual(live, mine);
});

test("catalog search filters by kind and keeps entries that name none", async () => {
  const { entries } = await disk.readAll(iconNames);
  const names = (usableIn) =>
    disk
      .search(entries, "", { limit: 10_000, usableIn })
      .map((e) => e.legacyName ?? e.name);
  const all = names(undefined);
  assert.equal(all.length, entries.length);
  const marketecture = names("marketecture");
  assert.ok(marketecture.includes("connectivity/rdbms"));
  assert.ok(
    marketecture.includes("aws/lambda"),
    "no usableIn: usable everywhere",
  );
  assert.ok(!marketecture.includes("generic/tls"), "protocols are not tiles");
  const sequence = names("sequence");
  assert.ok(sequence.includes("generic/tls"));
  assert.ok(!sequence.includes("connectivity/rdbms"));
  const architecture = names("architecture");
  assert.ok(architecture.includes("connectivity/rdbms"));
  assert.ok(architecture.includes("generic/tls"));
  const erd = names("erd");
  assert.equal(
    erd.length,
    entries.filter((e) => !e.usableIn).length,
    "erd places only entries that name no kinds",
  );
});

test("the entry page offers a node and a tile snippet for what the entry can be placed in", async () => {
  const { entries } = await disk.readAll(iconNames);
  const entry = (name) =>
    entries.find((e) => (e.legacyName ?? e.name) === name);
  const rdbms = entry("connectivity/rdbms");
  const forms = snippets.entrySnippets(rdbms);
  assert.deepEqual(
    forms.map((s) => [s.kind, s.form]),
    [
      ["architecture", "node"],
      ["marketecture", "tile"],
    ],
  );
  assert.equal(
    forms[0].text,
    `- id: rdbms\n  ref: catalog/${rdbms.name}\n`,
    "the node form is the existing one",
  );
  assert.equal(
    forms[1].text,
    `- id: rdbms\n  ref: catalog/${rdbms.name}\n  label: RDBMS\n`,
  );
  // An entry that names no kinds keeps exactly today's single architecture snippet.
  const lambda = entry("aws/lambda");
  assert.deepEqual(snippets.entrySnippets(lambda), [
    {
      kind: "architecture",
      form: "node",
      text: snippets.entrySnippet(lambda),
    },
  ]);
  // The MCP catalog_get text (entrySnippet) is unchanged for a part with usableIn.
  assert.equal(api.entrySnippet(rdbms), forms[0].text);
  // A protocol is usable in architecture and sequence: only the node form exists.
  const tls = entry("generic/tls");
  assert.deepEqual(
    snippets.entrySnippets(tls).map((s) => s.kind),
    ["architecture"],
  );
});

test("the editor reads the kind from v2 files only", () => {
  assert.equal(
    editor.editorKind("diagram: '2'\nkind: marketecture\n"),
    "marketecture",
  );
  assert.equal(editor.editorKind("diagram: 2\nkind: sequence\n"), "sequence");
  assert.equal(
    editor.editorKind("diagram: '1'\nkind: sequence\n"),
    "architecture",
  );
  assert.equal(editor.editorKind("title: x\n"), "architecture");
  assert.equal(
    editor.editorKind("diagram: '2'\nkind: gantt\n"),
    "architecture",
  );
  assert.equal(editor.editorKind(": : bad"), "architecture");
});
