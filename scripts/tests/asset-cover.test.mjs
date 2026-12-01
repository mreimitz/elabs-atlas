/**
 * DG-490: the one cover of an asset.
 *
 * - The drawing a kind gets (`coverKind`): diagram, document, story, image, else the placeholder.
 * - A document's cover parts from its title, kind and design: the kind label and the (three-line)
 *   title on the design's cover band, the lines of text under it, the design's own palette; the
 *   markup reads the design's properties and carries no colour literal.
 * - A story's first slide is the first slide of its main route; a story without one has none.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const model = await server.ssrLoadModule("/src/home/asset-cover-model.ts");
const page = await server.ssrLoadModule("/src/home/document-cover.tsx");

const STORY = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);

test("a kind's cover is chosen by what it is", () => {
  for (const [kind, cover] of [
    ["diagram", "diagram"],
    ["component", "diagram"],
    ["doc", "document"],
    ["story", "story"],
    ["image", "image"],
    ["product", "placeholder"],
    ["project", "placeholder"],
    ["theme", "placeholder"],
    ["story-template", "placeholder"],
  ])
    assert.equal(model.coverKind(kind), cover, kind);
});

test("the design and kind come from the document's own front matter", () => {
  assert.deepEqual(model.documentCoverInfo("# Just text"), {
    design: "plain",
    kindLabel: null,
  });
  assert.deepEqual(
    model.documentCoverInfo("---\ndesign: whitepaper\n---\n# T"),
    { design: "whitepaper", kindLabel: null },
  );
  const kinded = model.documentCoverInfo(
    "---\nkind: solution-design\n---\n# T",
  );
  assert.equal(kinded.design, "plain");
  assert.equal(kinded.kindLabel, "Solution design");
  // A kind whose export style is customer-brochure takes the whitepaper design without a design: line.
  assert.deepEqual(
    model.documentCoverInfo("---\nkind: product-description\n---\n# T"),
    { design: "whitepaper", kindLabel: "Product description" },
  );
  assert.deepEqual(model.documentCoverInfo("---\n: [broken\n---\n"), {
    design: "plain",
    kindLabel: null,
  });
});

test("the cover's parts: label, title cut to three lines, text lines, the design's palette", () => {
  const plain = model.documentCoverParts({
    title: "Payments",
    text: "One\nTwo\nThree\nFour\nFive",
  });
  assert.equal(plain.label, "Document");
  assert.equal(plain.title, "Payments");
  assert.equal(plain.titleLines, 3);
  assert.deepEqual(plain.lines, ["One", "Two", "Three", "Four"]);
  assert.deepEqual({ ...plain.palette }, {});
  assert.equal(plain.band.brand, false);

  const white = model.documentCoverParts({
    title: "Platform",
    info: { design: "whitepaper", kindLabel: "Brochure" },
  });
  assert.equal(white.label, "Brochure");
  assert.equal(white.band.brand, true);
  assert.equal(white.band.style.backgroundColor, "var(--wp-navy)");
  assert.equal(white.palette["--wp-navy"], "var(--atlas-brand-navy)");
  assert.equal(white.bodyInk, "var(--wp-body)");
});

test("the page shows the title as real text, three lines at most, in the design's properties", () => {
  const parts = model.documentCoverParts({
    title: "A very long title ".repeat(12),
    info: { design: "whitepaper", kindLabel: null },
    text: "First line",
  });
  const html = renderToStaticMarkup(
    h(page.DocumentCoverPage, { parts, compact: false }),
  );
  assert.match(html, /data-slot="document-cover-title"[^>]*>A very long title/);
  assert.match(html, /-webkit-line-clamp:3/);
  assert.match(html, /--wp-navy:var\(--atlas-brand-navy\)/);
  assert.match(html, /background-color:var\(--wp-navy\)/);
  assert.match(html, />Document</);
  assert.match(html, />First line</);
  assert.doesNotMatch(html, /#[0-9a-f]{3,8}\b|rgb\(|oklch\(/i);
});

test("a story's cover is the first slide of its main route; none without a slide", () => {
  const first = model.storyFirstSlide(STORY);
  assert.ok(first, "the sample story has a first slide");
  assert.match(first.sceneId, /^[a-z][a-z0-9-]*$/);
  assert.ok(first.preview.kind);
  assert.equal(model.storyFirstSlide("# A note, not a story\n"), null);
  assert.equal(model.storyFirstSlide(""), null);
});

test("the cover's text lines drop authoring markers and a first line that repeats the title", () => {
  const parts = model.documentCoverParts({
    title: "Cover check document",
    text: "# Cover check document {#s-lyi}\nHow the covers read. {#s-abc}\n## Next part {.wide}\nPlain",
  });
  assert.deepEqual(parts.lines, ["How the covers read.", "Next part", "Plain"]);
  const kept = model.documentCoverParts({
    title: "Other",
    text: "Cover check document {#s-lyi}",
  });
  assert.deepEqual(kept.lines, ["Cover check document"]);
});

test("storySlide: a named slide is drawn like the cover; an unknown or non-slide scene is null", () => {
  const first = model.storyFirstSlide(STORY);
  assert.ok(first);
  const again = model.storySlide(STORY, first.sceneId);
  assert.deepEqual(again, first);
  assert.equal(model.storySlide(STORY, "no-such-scene"), null);
  assert.equal(
    model.storySlide(STORY, "sc-arch"),
    null,
    "a diagram scene is not a slide",
  );
  assert.equal(model.storySlide("# A note, not a story\n", "s1"), null);
});
