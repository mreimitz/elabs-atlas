/**
 * DG-228 D4: which slides changed between two template versions (pure). A slide is changed when
 * its markup, its layout's definition, or what draws every slide differs; it is added or removed
 * when it draws under one version only; the rows keep the newer order with a removed slide in its
 * older place. The fingerprints ignore what does not change a slide's look (name, version,
 * description, kinds) and the order of keys.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const diff = (
  await runnerImport(`${root}src/story-player/compare/template-slide-diff.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const slide = (key, over = {}) => ({
  key,
  number: Number(key.slice(1)),
  title: `Title ${key}`,
  markup: `<section>${key}</section>`,
  layout: "plain",
  ...over,
});
const version = (v, slides, shared = "tokens") => ({
  version: v,
  shared,
  slides,
});

test("only the slides whose markup or layout differ are changed", () => {
  const before = version("1.0.0", [slide("s1"), slide("s2"), slide("s3")]);
  const after = version("1.1.0", [
    slide("s1"),
    slide("s2", { markup: "<section>s2 moved</section>" }),
    slide("s3", { layout: "plain, title lower" }),
  ]);
  const rows = diff.templateSlideDiff(before, after);
  assert.deepEqual(
    rows.map((row) => [row.key, row.change]),
    [
      ["s1", "unchanged"],
      ["s2", "changed"],
      ["s3", "changed"],
    ],
  );
  assert.equal(diff.changedCount(rows), 2);
  assert.equal(rows[1].before.markup, "<section>s2</section>");
  assert.equal(rows[1].after.markup, "<section>s2 moved</section>");
});

test("a change to what draws every slide marks every slide changed", () => {
  const slides = [slide("s1"), slide("s2")];
  const rows = diff.templateSlideDiff(
    version("1.0.0", slides, "a"),
    version("1.1.0", slides, "b"),
  );
  assert.deepEqual(
    rows.map((row) => row.change),
    ["changed", "changed"],
  );
  const same = diff.templateSlideDiff(
    version("1.0.0", slides),
    version("1.0.1", slides),
  );
  assert.equal(diff.changedCount(same), 0);
});

test("a slide drawn under one version only is added or removed, in its place", () => {
  const rows = diff.templateSlideDiff(
    version("1.0.0", [slide("s1"), slide("s2"), slide("s3")]),
    version("2.0.0", [slide("s1"), slide("s3"), slide("s4")]),
  );
  assert.deepEqual(
    rows.map((row) => [row.key, row.change]),
    [
      ["s1", "unchanged"],
      ["s2", "removed"],
      ["s3", "unchanged"],
      ["s4", "added"],
    ],
  );
  assert.equal(rows[1].after, null);
  assert.equal(rows[3].before, null);
  // Every older slide is kept, even when the newer version draws none.
  const none = diff.templateSlideDiff(
    version("1.0.0", [slide("s1"), slide("s2")]),
    version("2.0.0", []),
  );
  assert.deepEqual(
    none.map((row) => row.change),
    ["removed", "removed"],
  );
});

test("the fingerprints ignore name, version, description, kinds and key order", () => {
  const manifest = {
    template: "house",
    version: "1.0.0",
    description: "One",
    kinds: [{ id: "pitch" }],
    tokens: { ink: "a", paper: "b" },
    layouts: {
      cover: { regions: { title: { at: { x: 1, y: 2 } } } },
      plain: { regions: {} },
    },
  };
  const next = {
    layouts: {
      plain: { regions: {} },
      cover: { regions: { title: { at: { y: 3, x: 1 } } } },
    },
    tokens: { paper: "b", ink: "a" },
    kinds: [],
    description: "Two",
    version: "1.1.0",
    template: "house",
  };
  assert.equal(diff.sharedFingerprint(manifest), diff.sharedFingerprint(next));
  assert.equal(
    diff.layoutFingerprint(manifest, "plain"),
    diff.layoutFingerprint(next, "plain"),
  );
  assert.notEqual(
    diff.layoutFingerprint(manifest, "cover"),
    diff.layoutFingerprint(next, "cover"),
  );
  assert.notEqual(
    diff.sharedFingerprint(manifest),
    diff.sharedFingerprint({ ...next, tokens: { ink: "c", paper: "b" } }),
  );
  assert.equal(diff.layoutFingerprint(manifest, "missing"), "");
  assert.equal(diff.layoutFingerprint(manifest, "toString"), "");
});
