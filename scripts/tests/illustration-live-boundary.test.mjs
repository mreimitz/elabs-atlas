/**
 * DG-474 milestone 1: the reference engine and three reach the app only through a dynamic import
 * from `src/illustration/live/`, so no entry chunk carries them. Checked here, over every source
 * file of the app, the server and the scripts:
 * - outside `src/illustration/live/`, nothing imports three (statically or dynamically), the
 *   vendored engine or the mount module; the loader (`load.mjs`) is the way in;
 * - inside it, only `mount.mjs` imports the engine, and only through `vendor/index.js`; the
 *   adapter is pure (no engine, no three); the loader reaches the mount module only through
 *   `import()`.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, posix, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const LIVE = "src/illustration/live/";
const VENDOR = `${LIVE}vendor/`;
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** Every specifier a file imports: `[{ spec, dynamic }]`. */
function importsOf(text) {
  const out = [];
  const statics = [
    /(?:^|[\s;}])(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/g,
    /(?:^|[\s;])import\s*["']([^"']+)["']/g,
  ];
  for (const re of statics)
    for (const m of text.matchAll(re)) out.push({ spec: m[1], dynamic: false });
  for (const m of text.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]/g))
    out.push({ spec: m[1], dynamic: true });
  return out;
}

const isThree = (spec) => spec === "three" || spec.startsWith("three/");

function walk(dir) {
  const abs = resolve(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true })
    .map((name) => posix.join(dir, String(name).split(sep).join("/")))
    .filter((file) => SOURCE.test(file) && !file.includes("node_modules/"));
}

const rootFiles = readdirSync(root).filter((f) => SOURCE.test(f));
const files = [
  ...walk("src"),
  ...walk("server"),
  ...walk("scripts"),
  ...rootFiles,
];

/** A relative specifier in `file`, as a path from the repository root. */
const target = (file, spec) =>
  spec.startsWith(".")
    ? relative(root, resolve(root, dirname(file), spec))
        .split(sep)
        .join("/")
    : null;

test("the scanner finds static, side-effect, re-export and dynamic imports", () => {
  const found = importsOf(
    [
      'import * as THREE from "three";',
      "import { a,\n  b } from './vendor/index.js';",
      'import "three/addons/lines/LineMaterial.js";',
      'export { createStage } from "./stage.js";',
      'const m = await import("./mount.mjs");',
      "// a comment that says import nothing",
    ].join("\n"),
  );
  assert.deepEqual(found, [
    { spec: "three", dynamic: false },
    { spec: "./vendor/index.js", dynamic: false },
    { spec: "./stage.js", dynamic: false },
    { spec: "three/addons/lines/LineMaterial.js", dynamic: false },
    { spec: "./mount.mjs", dynamic: true },
  ]);
});

test("the live figure runtime is in place: its loader, mount module, adapter and engine entry", () => {
  for (const file of [
    "load.mjs",
    "mount.mjs",
    "adapter.mjs",
    "vendor/index.js",
    "vendor/index.d.ts",
  ])
    assert.ok(existsSync(resolve(root, LIVE, file)), file);
});

test("outside the live folder nothing imports three, the engine or the mount module", () => {
  assert.ok(files.length > 200, `scanned ${files.length} files`);
  const bad = [];
  for (const file of files) {
    if (file.startsWith(LIVE)) continue;
    const text = readFileSync(resolve(root, file), "utf8");
    for (const { spec, dynamic } of importsOf(text)) {
      const to = target(file, spec);
      if (
        isThree(spec) ||
        (to && (to.startsWith(VENDOR) || to === `${LIVE}mount.mjs`))
      )
        bad.push(`${file}: ${dynamic ? "import()" : "import"} ${spec}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("inside the live folder only the mount module imports the engine, through its one entry", () => {
  const live = files.filter((f) => f.startsWith(LIVE) && !f.startsWith(VENDOR));
  const engine = [];
  for (const file of live) {
    const text = readFileSync(resolve(root, file), "utf8");
    for (const { spec } of importsOf(text)) {
      const to = target(file, spec);
      if (isThree(spec)) engine.push(`${file}: ${spec}`);
      if (to?.startsWith(VENDOR)) {
        // A declaration file may name the entry's types; code goes through the entry itself.
        const types = /\.d\.m?ts$/.test(file);
        assert.equal(
          to,
          `${VENDOR}index.${types ? "d.ts" : "js"}`,
          `${file} imports ${spec}`,
        );
        if (!types) engine.push(`${file}: ${spec}`);
      }
    }
  }
  assert.deepEqual(engine, [`${LIVE}mount.mjs: ./vendor/index.js`]);
});

test("the loader reaches the mount module only through a dynamic import", () => {
  const text = readFileSync(resolve(root, LIVE, "load.mjs"), "utf8");
  assert.deepEqual(importsOf(text), [{ spec: "./mount.mjs", dynamic: true }]);
});

test("the adapter is pure: no engine, no three, no DOM", () => {
  const text = readFileSync(resolve(root, LIVE, "adapter.mjs"), "utf8");
  for (const { spec } of importsOf(text)) {
    assert.ok(!isThree(spec) && !spec.includes("vendor"), spec);
    assert.ok(spec.startsWith("../"), `${spec} is an Atlas module`);
  }
  assert.doesNotMatch(text, /\b(document|window|getComputedStyle)\b/);
});

test("the print sizes module is pure: it imports nothing and touches no DOM", () => {
  // Code and tests outside the live folder take the frame and print sizes from here, never
  // from the mount module, which loads the engine.
  const text = readFileSync(resolve(root, LIVE, "print-scale.mjs"), "utf8");
  assert.deepEqual(importsOf(text), []);
  assert.doesNotMatch(text, /\b(document|window|getComputedStyle)\b/);
});
