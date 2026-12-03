import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  parseTemplate,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  module: { storyPrintSize },
} = await runnerImport(`${root}src/story-player/print/print-size.ts`, {
  root,
  configFile: false,
  logLevel: "error",
});
const { manifest } = parseTemplate(await readFile(sampleDesignFile(), "utf8"));
assert.ok(manifest);

test("Story sheets retain their legacy size unless a design names physical points", () => {
  assert.deepEqual(storyPrintSize(), { width: 960, height: 540 });
  assert.deepEqual(storyPrintSize(manifest), { width: 960, height: 540 });
  const physical = { ...manifest, printSize: { width: 960, height: 540 } };
  assert.deepEqual(validateTemplate(physical), []);
  const css = storyPrintSize(physical);
  assert.deepEqual(css, { width: 1280, height: 720 });
  assert.equal((css.width * 72) / 96, 960);
  assert.equal((css.height * 72) / 96, 540);
});

test("physical Story sheets reject distortion, incomplete, oversized and unsafe dimensions", () => {
  for (const printSize of [
    { width: 960, height: 600 },
    { width: 960 },
    { width: 0, height: 0 },
    { width: 4000, height: 2250 },
    { width: "960pt", height: 540 },
    { width: 960, height: 540, unit: "pt" },
  ])
    assert.ok(
      validateTemplate({ ...manifest, printSize }).length,
      JSON.stringify(printSize),
    );
  assert.ok(
    validateTemplate({
      ...manifest,
      printSize: { width: 960, height: 600 },
    }).some((d) => d.path === "/printSize"),
  );
});

test("PDF bookmark headings are optional without changing the default", () => {
  assert.equal(manifest.printOutline, undefined);
  assert.deepEqual(validateTemplate({ ...manifest, printOutline: false }), []);
  assert.deepEqual(validateTemplate({ ...manifest, printOutline: true }), []);
  assert.ok(validateTemplate({ ...manifest, printOutline: "false" }).length);
});
