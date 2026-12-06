// The pack test kit's published names (docs/organization-pack.md, "The pack test kit", DG-529):
// the contract under KIT_VERSION. Each kit module's names are pinned in its own file under
// helpers/pack-test-kit-exports/ (one per module, plus one per façade list), so a capability
// changes only its own pin, its own module and its own docs subsection. This test reads every
// pin file it finds there.
//
// Only the kit's public entry is imported statically: every other kit module is loaded inside
// the test that needs it, after checking it exists, so a run against a tree without it fails by
// assertion rather than by not loading.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as kit from "../../test-kit/index.mjs";

/** The marker test-kit/errors.mjs puts on a planned stub (a registered symbol, by its key). */
const PLANNED = Symbol.for("atlas.pack-test-kit.planned");

const root = fileURLToPath(new URL("../../", import.meta.url));
const pinsDir = join(root, "scripts/tests/helpers/pack-test-kit-exports");
const pins = await Promise.all(
  readdirSync(pinsDir)
    .filter((file) => file.endsWith(".mjs"))
    .sort()
    .map(async (file) => ({
      file,
      ...(await import(pathToFileURL(join(pinsDir, file)).href)).default,
    })),
);
const modulePins = pins.filter((pin) => pin.module);
const surfacePins = pins.filter((pin) => pin.list);
/** Kit module `path`, after asserting the file exists. */
const load = (path) => {
  assert.ok(existsSync(join(root, path)), `${path} exists`);
  return import(pathToFileURL(join(root, path)).href);
};
const sorted = (names) => [...names].sort();

/** Calls planned stub `fn` and returns what it threw or rejected with (null when it did not). */
async function refusal(fn) {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  return null;
}

test("the kit publishes exactly the names its pins list, each once", () => {
  const all = modulePins.flatMap((pin) => Object.keys(pin.names));
  assert.deepEqual(
    all.filter((name, i) => all.indexOf(name) !== i),
    [],
    "a name is pinned by one module only",
  );
  assert.deepEqual(
    sorted(Object.keys(kit)),
    sorted(all),
    "test-kit/index.mjs exports exactly the pinned names (a change is a KIT_VERSION change)",
  );
  for (const pin of modulePins)
    for (const [name, state] of Object.entries(pin.names))
      assert.ok(
        state === "available" || state === "planned",
        `${pin.file}: ${name} is "available" or "planned"`,
      );
  assert.equal(kit.KIT_VERSION, "1.2.0");
});

test("each capability module exports exactly its pinned names, re-exported unchanged by the index", async () => {
  for (const pin of modulePins) {
    if (pin.module === "test-kit/index.mjs") continue;
    const module = await load(pin.module);
    assert.deepEqual(
      sorted(Object.keys(module)),
      sorted(Object.keys(pin.names)),
      `${pin.module} exports exactly the names of ${pin.file}`,
    );
    for (const name of Object.keys(pin.names))
      assert.equal(
        kit[name],
        module[name],
        `test-kit/index.mjs re-exports ${name} from ${pin.module}`,
      );
  }
  assert.equal(
    kit.PackTestKitError,
    (await load("test-kit/errors.mjs")).PackTestKitError,
  );
});

test("a planned name refuses with PackTestKitError naming it; an available name is no stub", async () => {
  let planned = 0;
  for (const pin of modulePins)
    for (const [name, state] of Object.entries(pin.names)) {
      const value = kit[name];
      if (state === "available") {
        assert.ok(
          !(typeof value === "function" && value[PLANNED]),
          `${name} is available, not a planned stub`,
        );
        continue;
      }
      planned++;
      assert.equal(typeof value, "function", `${name} is a function`);
      assert.equal(value[PLANNED], true, `${name} is marked planned`);
      const error = await refusal(() => value());
      assert.ok(
        error instanceof kit.PackTestKitError,
        `${name}() refuses with PackTestKitError`,
      );
      assert.equal(
        error.message,
        `Pack test kit: ${name}() is planned and not yet available in this kit version`,
      );
      // Arguments change nothing: a stub never half-works.
      const withArgs = await refusal(() => value("x", { id: "neutral" }));
      assert.equal(withArgs?.message, error.message);
    }
  assert.equal(
    planned,
    modulePins.flatMap((pin) =>
      Object.values(pin.names).filter((state) => state === "planned"),
    ).length,
  );
});

test("a stub the kit's planned factory builds refuses with PackTestKitError naming it, whatever its arguments", async () => {
  // Kit 1.1 publishes every name, so no pin is planned any more: these stubs keep the factory
  // that a future planned name would use proven.
  const errors = await load("test-kit/errors.mjs");
  assert.equal(errors.PLANNED, PLANNED);
  assert.equal(errors.PackTestKitError, kit.PackTestKitError);
  for (const [name, stub] of [
    ["probeName", errors.planned("probeName")],
    ["probeNameAsync", errors.plannedAsync("probeNameAsync")],
  ]) {
    assert.equal(typeof stub, "function", `${name} is a function`);
    assert.equal(stub[PLANNED], true, `${name} is marked planned`);
    const error = await refusal(() => stub());
    assert.ok(
      error instanceof kit.PackTestKitError,
      `${name}() refuses with PackTestKitError`,
    );
    assert.equal(
      error.message,
      `Pack test kit: ${name}() is planned and not yet available in this kit version`,
    );
    const withArgs = await refusal(() => stub("x", { id: "neutral" }));
    assert.ok(withArgs instanceof kit.PackTestKitError);
    assert.equal(withArgs.message, error.message);
  }
});

test("the façade lists publish exactly their pinned names, each beyond the 1.0 names", async () => {
  const base = {
    CORE_MODULES: [
      "organization-pack",
      "pack-decorations",
      "pack-starters",
      "catalog-core",
      "corporate-theme",
      "document-designs",
      "drawing-palette",
      "theme-resolution",
      "theme-css",
      "colour-contrast",
      "illustration-palette",
      "illustration-authoring",
      "illustration-samples",
      "story-template",
      "story-source",
      "story-envelope",
      "story-compile",
      "story-preview",
      "story-look",
      "story-import",
      "design-catalog",
      "content-compatibility",
      "starter-seed",
      "mcp-prompts",
      "mcp-product-guide",
      "mcp-kind-guide",
      "mcp-document-guide",
      "mcp-dialect-guide",
      "mcp-authoring-tools",
      "tables-and-keys-erd",
      "content-engine",
      "presentation-fixtures",
      "yaml",
    ],
    SERVER_MODULES: [
      "kind-chrome",
      "release-notes",
      "tree-starters-entry",
      "marketecture-entry",
    ],
  };
  assert.deepEqual(sorted(surfacePins.map((pin) => pin.published)), [
    "CORE_MODULES",
    "SERVER_MODULES",
  ]);
  for (const pin of surfacePins) {
    const list = (await load(pin.list))[pin.export];
    assert.ok(Object.isFrozen(list), `${pin.export} is frozen`);
    assert.deepEqual(
      sorted(Object.keys(list)),
      sorted(Object.keys(pin.surfaces)),
      `${pin.list} lists exactly the façades of ${pin.file}`,
    );
    const published = kit[pin.published];
    assert.ok(Object.isFrozen(published), `${pin.published} is frozen`);
    assert.deepEqual(
      Object.keys(published),
      [...base[pin.published], ...Object.keys(list)],
      `${pin.published} is the 1.0 names, then the façades of ${pin.list}`,
    );
    for (const [name, path] of Object.entries(list)) {
      assert.equal(published[name], path);
      assert.match(
        path,
        /^test-kit\/surfaces\/[a-z0-9-]+\.(?:mjs|ts)$/,
        `${name} is a façade module under test-kit/surfaces/`,
      );
    }
  }
  // Each façade's export list is part of the contract too.
  const nodePin = surfacePins.find((pin) => pin.published === "CORE_MODULES");
  for (const [name, exports] of Object.entries(nodePin.surfaces))
    assert.deepEqual(
      sorted(Object.keys(await kit.core(name))),
      exports,
      `core("${name}") exports exactly its pinned names`,
    );
  const vitePin = surfacePins.find((pin) => pin.published === "SERVER_MODULES");
  if (Object.keys(vitePin.surfaces).length) {
    const server = await kit.testServer();
    try {
      for (const [name, exports] of Object.entries(vitePin.surfaces))
        assert.deepEqual(
          sorted(Object.keys(await server.load(name))),
          exports,
          `testServer().load("${name}") exports exactly its pinned names`,
        );
    } finally {
      await server.close();
    }
  }
});

test("a façade name that repeats a 1.0 name is refused when the kit loads", async () => {
  const { withSurfaces } = await load("test-kit/errors.mjs");
  assert.throws(
    () =>
      withSurfaces(
        { yaml: "yaml" },
        { yaml: "test-kit/surfaces/yaml.mjs" },
        "core module",
      ),
    (error) =>
      error instanceof kit.PackTestKitError &&
      error.message ===
        'Pack test kit: core module "yaml" is published twice (a façade cannot replace a 1.0 name)',
  );
  const merged = withSurfaces({ a: "x" }, { b: "y" }, "server module");
  assert.deepEqual(Object.keys(merged), ["a", "b"]);
  assert.ok(Object.isFrozen(merged));
  // Both published lists are merged this way (the order test above proves the result).
  const coreSource = readFileSync(join(root, "test-kit/core.mjs"), "utf8");
  assert.match(coreSource, /withSurfaces\(\s*\{[\s\S]*?\},\s*NODE_SURFACES,/);
  assert.match(coreSource, /withSurfaces\(\s*\{[\s\S]*?\},\s*VITE_SURFACES,/);
});

/** The rows and text of each `###` subsection of the docs' kit section, by heading. */
function docsSubsections() {
  const docs = readFileSync(join(root, "docs/organization-pack.md"), "utf8");
  const start = docs.indexOf("\n## The pack test kit\n");
  assert.ok(start >= 0, "docs/organization-pack.md has The pack test kit");
  const end = docs.indexOf("\n## ", start + 1);
  const section = docs.slice(start, end === -1 ? undefined : end);
  const parts = new Map();
  for (const part of section.split("\n### ").slice(1)) {
    const [heading, ...lines] = part.split("\n");
    const rows = lines
      .filter((line) => line.startsWith("|") && !/^\|\s*-/.test(line))
      .slice(1)
      .map((line) =>
        line
          .split("|")
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    parts.set(heading.trim(), { text: lines.join("\n"), rows });
  }
  return parts;
}

test("the docs list every published name in its capability's subsection, planned ones marked", () => {
  const parts = docsSubsections();
  for (const pin of [...modulePins, ...surfacePins]) {
    const part = parts.get(pin.docs);
    assert.ok(part, `docs: subsection "${pin.docs}" (${pin.file})`);
    for (const row of part.rows)
      assert.ok(
        row[1] === "available" || row[1] === "planned",
        `docs "${pin.docs}": status of ${row[0]} is available or planned`,
      );
  }
  const states = modulePins.flatMap((pin) =>
    Object.entries(pin.names).map(([name, state]) => ({ pin, name, state })),
  );
  for (const pin of surfacePins)
    for (const name of Object.keys(pin.surfaces))
      states.push({ pin, name, state: "available" });
  for (const { pin, name, state } of states) {
    const part = parts.get(pin.docs);
    const mention = new RegExp(`\`${name}[\`(]`);
    const rows = part.rows.filter((row) => mention.test(row[0]));
    if (state === "planned")
      assert.ok(rows.length > 0, `docs "${pin.docs}": a row for ${name}`);
    else
      assert.ok(
        rows.length > 0 || mention.test(part.text),
        `docs "${pin.docs}": ${name} is described`,
      );
    for (const row of rows)
      assert.equal(row[1], state, `docs "${pin.docs}": ${name} is ${state}`);
  }
});

test("every row of a module's docs table names only names its pins publish", () => {
  const parts = docsSubsections();
  const pinned = new Map();
  for (const pin of modulePins) {
    const names = pinned.get(pin.docs) ?? new Set();
    for (const name of Object.keys(pin.names)) names.add(name);
    pinned.set(pin.docs, names);
  }
  for (const [heading, names] of pinned) {
    const part = parts.get(heading);
    assert.ok(part, `docs: subsection "${heading}"`);
    for (const row of part.rows) {
      // Each code span of the Export cell names an export by its leading identifier.
      const named = [...row[0].matchAll(/`([A-Za-z_$][\w$]*)/g)].map(
        (match) => match[1],
      );
      assert.ok(
        named.length > 0,
        `docs "${heading}": the row "${row[0]}" names an export`,
      );
      for (const name of named)
        assert.ok(
          names.has(name),
          `docs "${heading}": ${name} (row "${row[0]}") is a name its pins publish`,
        );
    }
  }
});
