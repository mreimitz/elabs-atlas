// DG-365 root cause: the slot layer's targets (`textSlots`, src/story-editor/slot-layer.tsx) gave
// no target to an empty region, a region holding a directive, or a missing title or subtitle, so
// a new slide's body could not be filled. Every region of the layout now has one. `rendered` is
// what the renderer draws (story-render.mjs skips a region with no content), `regions` the
// layout's regions from the manifest.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { textSlots, manifestRegions } = await server.ssrLoadModule(
  `${root}src/story-editor/slot-layer.tsx`,
);
const base = await readFile(
  join(root, "tests/fixtures/stories-rework/base.md"),
  "utf8",
);

const TITLE_CONTENT = [
  { name: "title", type: "inline" },
  { name: "subtitle", type: "inline" },
  { name: "content", type: "blocks" },
];
const END = [
  { name: "cta", type: "inline" },
  { name: "contact", type: "inline" },
];
const TITLE_CONTENT_IMAGE = [
  ...TITLE_CONTENT,
  { name: "image", type: "image" },
];

const brief = (slots) =>
  slots.map(({ id, slot, kind, empty }) => ({ id, slot, kind, empty }));

test("a new, empty slide: title, subtitle and body each take typed text", () => {
  const source = `${base}\n--- {#s-new layout=title-content}\n`;
  const slots = textSlots(source, "s-new", "content", new Map(), TITLE_CONTENT);
  assert.deepEqual(brief(slots), [
    { id: "title", slot: "title", kind: "text", empty: true },
    { id: "subtitle", slot: "subtitle", kind: "text", empty: true },
    { id: "content", slot: { region: null }, kind: "text", empty: true },
  ]);
});

test("a missing subtitle under a title can be added", () => {
  const rendered = new Map([
    ["title", "inline"],
    ["content", "blocks"],
  ]);
  const slots = textSlots(
    base,
    "s-security",
    "content",
    rendered,
    TITLE_CONTENT,
  );
  assert.deepEqual(brief(slots), [
    { id: "title", slot: "title", kind: "text", empty: false },
    { id: "subtitle", slot: "subtitle", kind: "text", empty: true },
    { id: "content", slot: { region: null }, kind: "text", empty: false },
  ]);
});

test("a region holding a directive has a target that selects it", () => {
  const rendered = new Map([
    ["title", "inline"],
    ["content", "blocks"],
  ]);
  const slots = textSlots(
    base,
    "s-overview",
    "content",
    rendered,
    TITLE_CONTENT,
  );
  assert.deepEqual(brief(slots).at(-1), {
    id: "content",
    slot: { region: null },
    kind: "blocks",
    empty: false,
  });
  assert.equal(slots.length, 3);
});

test("a named region the slide does not open yet is an empty text target", () => {
  const rendered = new Map([["cta", "inline"]]);
  const slots = textSlots(base, "s-next", null, rendered, END);
  assert.deepEqual(brief(slots), [
    { id: "cta", slot: { region: "cta" }, kind: "text", empty: false },
    { id: "contact", slot: { region: "contact" }, kind: "text", empty: true },
  ]);
});

test("an empty picture region asks for a picture", () => {
  const source = `${base}\n--- {#s-pic layout=title-content-image}\n# Pictured\n`;
  const slots = textSlots(
    source,
    "s-pic",
    "content",
    new Map([["title", "inline"]]),
    TITLE_CONTENT_IMAGE,
  );
  assert.deepEqual(brief(slots).at(-1), {
    id: "image",
    slot: { region: "image" },
    kind: "picture",
    empty: true,
  });
});

test("every region of every layout of the corporate design has a target", async () => {
  const { parse } = await import("yaml");
  const manifest = parse(
    await readFile(
      join(root, "tests/fixtures/design/corporate.story-template.yaml"),
      "utf8",
    ),
  );
  for (const [id, layout] of Object.entries(manifest.layouts)) {
    const regions = manifestRegions(manifest, id);
    assert.ok(regions, id);
    const source = `${base}\n--- {#s-empty layout=${id}}\n`;
    const slots = textSlots(
      source,
      "s-empty",
      layout.main ?? null,
      new Map(),
      regions,
    );
    assert.deepEqual(
      slots.map((s) => s.id),
      Object.keys(layout.regions),
      `layout ${id}`,
    );
  }
});
