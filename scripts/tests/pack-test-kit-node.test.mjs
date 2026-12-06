// The pack test kit's Node façades (test-kit/surfaces/node.mjs, DG-529): each `core(name)`
// façade re-exports core functions and nothing else, so a check reaches the very function the
// server runs. The last test loads every name deliverable 5 publishes (façades, build results,
// validation) in a tree holding only what the builder image carries, with a temporary second
// pack; a name whose core file the builder lacks must refuse naming that file, never pass.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as kit from "../../test-kit/index.mjs";
import { builderTreeFiles } from "./helpers/builder-tree.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const text = (path) => readFileSync(join(root, path), "utf8");

/** The Node façades deliverable 5 publishes. */
const FACADES = [
  "story-authoring",
  "story-render",
  "design-editing",
  "document-model",
  "hosted-catalog",
  "hosted",
];

/** `export { a, b } from "path";` statements of a façade's source, comments removed. */
function reExports(source) {
  const code = source.replace(/^\s*\/\/.*$/gm, "").trim();
  const statement = /export\s*\{([^}]*)\}\s*from\s*"([^"]+)";/g;
  assert.equal(
    code.replace(statement, "").trim(),
    "",
    "a façade holds only re-exports",
  );
  return [...code.matchAll(statement)].map((m) => ({
    names: m[1]
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean),
    from: m[2],
  }));
}

test("every Node façade is published, re-exports core functions only, and gives the very same function", async () => {
  for (const name of FACADES) {
    const path = kit.CORE_MODULES[name];
    assert.equal(path, `test-kit/surfaces/${name}.mjs`, name);
    const facade = await kit.core(name);
    const statements = reExports(text(path));
    const exported = [];
    for (const { names, from } of statements) {
      assert.match(from, /^\.\.\/\.\.\/(server|src)\//, `${name}: ${from}`);
      const source = await import(
        new URL(from, pathToFileURL(join(root, path))).href
      );
      for (const n of names) {
        assert.ok(Object.hasOwn(source, n), `${name}: ${from} exports ${n}`);
        assert.equal(facade[n], source[n], `${name}.${n} is the core's own`);
        exported.push(n);
      }
    }
    assert.deepEqual(Object.keys(facade).sort(), exported.sort(), name);
  }
});

test("the carried names: isPresentationTemplateManifest and colourLiteralIn work through their façades", async () => {
  const { isPresentationTemplateManifest } = await kit.core("story-authoring");
  assert.equal(isPresentationTemplateManifest(null), false);
  const { colourLiteralIn } = await kit.core("story-render");
  assert.equal(typeof colourLiteralIn, "function");
  const { validateWaitingScreen } = await kit.core("story-authoring");
  assert.equal(validateWaitingScreen({ source: 1 }) === null, false);
});

// ---- The builder-shaped tree: scripts/tests/helpers/builder-tree.mjs, as builder-image.test.mjs. ----

/**
 * The names that wait on a core file the builder does not carry yet (deliverable 6 adds it):
 * probe key to repository path. While the path is missing the name must refuse naming it; once
 * the builder carries it, the name must work.
 */
const WAITING = Object.freeze({
  catalogRead: "server/catalog-fs.mjs",
  "schema arch-diagram.v2": "schema/arch-diagram.v2.schema.json",
  "validator arch-diagram.v2": "schema/arch-diagram.v2.schema.json",
});

/** The kittest pack's own vendor catalog text, which no other pack has. */
const KITTEST_VENDOR = "# The kittest pack's own vendor (a test pack).\n{}\n";

const PROBE = `
const kit = await import("@atlas/pack-test-kit");
const out = {};
const probe = async (key, run) => {
  try { out[key] = { ok: await run() }; }
  catch (error) { out[key] = { error: error instanceof kit.PackTestKitError ? error.message : "other: " + String(error) }; }
};
for (const name of ${JSON.stringify(FACADES)})
  await probe("core " + name, async () => Object.keys(await kit.core(name)).sort());
await probe("packIcons", async () => {
  const icons = await kit.packIcons();
  const [first] = Object.keys(icons.index);
  return { size: Object.keys(icons.index).length, file: Boolean(icons.file("/icons/" + first + ".svg")) };
});
await probe("packIcons kittest", async () => Object.keys((await kit.packIcons({ id: "kittest" })).index).length);
for (const name of ["browser", "styles", "server", "curation", "design-files", "base-theme-data"])
  await probe("packModule " + name, async () => Object.keys(await kit.packModule(name)).sort());
await probe("packModule browser kittest", async () => (await kit.packModule("browser", { id: "kittest" })).pack.product.name);
await probe("packModule design-files kittest", async () => (await kit.packModule("design-files", { id: "kittest" })).PACK_DESIGN_PACK_ID);
await probe("catalogTexts", async () => { const texts = await kit.catalogTexts(); return { keys: Object.keys(texts).sort(), vendor: texts.vendors["kittest-vendor"] ?? null }; });
await probe("catalogTexts kittest", async () => { const texts = await kit.catalogTexts({ id: "kittest" }); return { keys: Object.keys(texts).sort(), vendor: texts.vendors["kittest-vendor"] ?? null }; });
await probe("catalogRead", async () => {
  const icons = await kit.packIcons();
  return (await (await kit.catalogRead()).readAll(Object.keys(icons.index))).entries.length > 0;
});
await probe("starterContent", async () => (await kit.starterContent()).paths.length > 0);
await probe("starterContent kittest", async () => (await kit.starterContent({ id: "kittest" })).paths.length);
await probe("releaseIcons", async () => (await kit.releaseIcons()).files.length > 0);
await probe("buildBoundary", async () => (await kit.buildBoundary()).name);
for (const name of ["arch-diagram.v1", "arch-diagram.v2", "story-template.v1", "stage-contract", "managed-api"])
  await probe("schema " + name, async () => typeof (await kit.schema(name)));
await probe("schema arch-diagram.v2 kittest", async () => (await kit.schema("arch-diagram.v2", { id: "kittest" })).title);
await probe("validator arch-diagram.v2", async () => (await kit.validator("arch-diagram.v2"))({}).valid);
await probe("validator stage-contract", async () => (await kit.validator("stage-contract"))({ transition: "fade" }).valid);
await probe("validator managed-api", async () => {
  const [definition] = Object.keys((await kit.schema("managed-api")).components.schemas);
  return typeof (await kit.validator("managed-api", { definition }))({}).valid;
});
await probe("validate waiting-screen", async () => await kit.validate("waiting-screen", { source: "x" }));
await probe("validate template-manifest", async () => (await kit.validate("template-manifest", {})).length > 0);
await probe("validate theme kittest", async () => kit.validate("theme", {}, { id: "kittest" }));
console.log(JSON.stringify({ pack: (await kit.loadPack()).id, out }));
`;

test("every name deliverable 5 publishes works in a builder-shaped tree, or refuses naming the builder file it waits on", async () => {
  const data = await import("../../test-kit/data.mjs");
  const files = builderTreeFiles();
  const work = mkdtempSync(join(tmpdir(), "atlas-kit-node-tree-"));
  try {
    const tree = join(work, "app");
    for (const file of files) {
      mkdirSync(dirname(join(tree, file)), { recursive: true });
      cpSync(join(root, file), join(tree, file));
    }
    data.stageData(join(tree, data.STAGED_DATA));
    symlinkSync(join(root, "node_modules"), join(tree, "node_modules"), "dir");
    // A temporary second pack with its own product name, its own spelled v2 schema and a vendor
    // catalog file of its own (so catalogTexts({ id }) is seen to read the named pack).
    const pack = join(tree, "pack/kittest");
    cpSync(join(root, "pack/neutral"), pack, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(pack, "pack.json"), "utf8"));
    delete manifest.$schema;
    delete manifest.guard;
    manifest.id = "kittest";
    manifest.product.name = "Kit Test Product";
    manifest.catalog = {
      ...manifest.catalog,
      vendors: ["catalog/kittest-vendor.yaml"],
    };
    manifest.dialect.schemas = {
      "arch-diagram.v2.schema.json": "schema/arch-diagram.v2.schema.json",
    };
    writeFileSync(join(pack, "pack.json"), JSON.stringify(manifest));
    mkdirSync(join(pack, "catalog"), { recursive: true });
    writeFileSync(join(pack, "catalog/kittest-vendor.yaml"), KITTEST_VENDOR);
    mkdirSync(join(pack, "schema"));
    writeFileSync(
      join(pack, "schema/arch-diagram.v2.schema.json"),
      JSON.stringify({
        $schema: "https://json-schema.org/draft/2020-12/schema",
        title: "kittest spelled v2",
        type: "object",
      }),
    );
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "./scripts/register-css-test-loader.mjs",
        "--input-type=module",
        "--eval",
        PROBE,
      ],
      {
        cwd: tree,
        env: { ...process.env, ATLAS_PACK: "neutral" },
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    assert.equal(run.status, 0, run.stderr);
    const { pack: active, out } = JSON.parse(
      run.stdout.trim().split("\n").at(-1),
    );
    assert.equal(active, "neutral");
    const carried = new Set(files);
    for (const [key, result] of Object.entries(out)) {
      const waits = WAITING[key];
      if (waits && !carried.has(waits)) {
        assert.ok(result.error, `${key} cannot work without ${waits}`);
        assert.ok(
          result.error.includes(
            `needs ${waits}, which this tree does not carry`,
          ),
          `${key} refuses naming ${waits}: ${result.error}`,
        );
        continue;
      }
      if (key === "starterContent kittest" || key === "validate theme kittest")
        continue;
      assert.ok("ok" in result, `${key} works in the builder: ${result.error}`);
    }
    // The façades export what the source checkout's do.
    for (const name of FACADES)
      assert.deepEqual(
        out[`core ${name}`].ok,
        Object.keys(await kit.core(name)).sort(),
        name,
      );
    // Another pack's id: read where the core takes the pack, refused where it reads it once.
    assert.equal(out["packModule browser kittest"].ok, "Kit Test Product");
    assert.equal(out["packModule design-files kittest"].ok, "kittest");
    assert.equal(
      out["schema arch-diagram.v2 kittest"].ok,
      "kittest spelled v2",
    );
    assert.equal(out["packIcons kittest"].ok, out.packIcons.ok.size);
    // The named pack's catalog, not the active one's.
    assert.equal(out["catalogTexts kittest"].ok.vendor, KITTEST_VENDOR);
    assert.equal(out.catalogTexts.ok.vendor, null);
    assert.deepEqual(
      out["catalogTexts kittest"].ok.keys,
      out.catalogTexts.ok.keys,
    );
    assert.equal(out.packIcons.ok.file, true);
    for (const key of ["starterContent kittest", "validate theme kittest"])
      assert.match(
        out[key].error ?? "",
        /reads the pack this process loaded \("neutral"\).*ATLAS_PACK=kittest/,
        key,
      );
    assert.equal(out.buildBoundary.ok, "atlas-managed-build-boundary");
    assert.equal(out["validator stage-contract"].ok, true);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("core (1.2.0) names the MCP guide modules and the tables-and-keys import, the very modules the server reads", async () => {
  const wanted = {
    "mcp-product-guide": [
      "server/managed/mcp/product-guide.mjs",
      ["PRODUCT_GUIDE"],
    ],
    "mcp-kind-guide": [
      "server/managed/mcp/kind-guide.mjs",
      ["KIND_GUIDES", "HOSTED_KINDS"],
    ],
    "mcp-document-guide": [
      "server/managed/mcp/document-guide.mjs",
      ["DOCUMENT_GUIDE"],
    ],
    "mcp-dialect-guide": [
      "server/managed/mcp/dialect-guide.mjs",
      ["ICON_PACKS", "EXAMPLE_ICONS"],
    ],
    "mcp-authoring-tools": [
      "server/managed/mcp/authoring-tools.mjs",
      ["VENDOR"],
    ],
    "tables-and-keys-erd": [
      "server/tables-and-keys-erd.mjs",
      ["erdFromTablesAndKeys", "MODEL_IMPORT"],
    ],
  };
  for (const [name, [path, exports]] of Object.entries(wanted)) {
    assert.equal(kit.CORE_MODULES[name], path, name);
    const viaKit = await kit.core(name);
    const direct = await import(pathToFileURL(join(root, path)).href);
    assert.deepEqual(
      Object.keys(viaKit).sort(),
      Object.keys(direct).sort(),
      name,
    );
    for (const n of exports) {
      assert.ok(Object.hasOwn(viaKit, n), `${name} exports ${n}`);
      assert.equal(viaKit[n], direct[n], `${name}.${n} is the core's own`);
    }
  }
});
