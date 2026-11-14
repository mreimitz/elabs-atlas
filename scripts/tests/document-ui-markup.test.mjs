/** DG-140 D3: static markup of the fields panel, the guidance block and the kind illustrations. */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const panel = await load("src/managed/document-fields-panel.tsx");
const block = await load("src/managed/document-guidance-block.tsx");
const art = await load("src/home/document-kind-illustrations.tsx");
const render = (el) => renderToStaticMarkup(el);
const noop = () => {};

test("the panel lists each placeholder as a labelled field with its count", () => {
  const html = render(
    h(panel.DocumentFieldsPanel, {
      text: "{{customer}} {{customer}} {{due-date}}",
      onChange: noop,
    }),
  );
  assert.match(html, /Fields to fill in/);
  const labels = [
    ...html.matchAll(/<label[^>]*for="([^"]+)"[^>]*>(.*?)<\/label>/g),
  ];
  assert.equal(labels.length, 2);
  assert.match(labels[0][2], /Customer/);
  assert.match(labels[0][2], /used 2 times/);
  assert.match(labels[1][2], /Due date/);
  assert.match(labels[1][2], /used once/);
  for (const [, id] of labels) assert.ok(html.includes(`id="${id}"`));
  assert.match(html, /aria-label="Apply Customer"/);
  assert.match(html, /disabled/);
});

test("the panel is empty without placeholders and read-only has no inputs", () => {
  assert.equal(
    render(
      h(panel.DocumentFieldsPanel, {
        text: "# plain `{{x}}`\n\n```\n{{y}}\n```\n".replace("`{{x}}`", ""),
        onChange: noop,
      }),
    ),
    "",
  );
  const html = render(
    h(panel.DocumentFieldsPanel, {
      text: "{{customer}}",
      onChange: noop,
      readOnly: true,
    }),
  );
  assert.match(html, /Customer/);
  assert.doesNotMatch(html, /<input|<button|<label/);
});

test("the guidance block is a labelled note", () => {
  const html = render(h(block.GuidanceBlock, null, h("p", null, "Say it.")));
  assert.match(html, /role="note"/);
  assert.match(html, /aria-label="Guidance"/);
  assert.match(html, /Say it\./);
  assert.match(html, /aria-hidden="true"/);
});

for (const id of [
  "blank",
  "solution-design",
  "reference-architecture",
  "product-description",
  "research",
  "customer-story",
])
  test(`illustration ${id} is decorative and uses tokens only`, () => {
    const html = render(h(art.DocumentKindIllustration, { kind: id }));
    assert.match(html, /^<svg /);
    assert.match(html, /viewBox="0 0 120 80"/);
    assert.match(html, /aria-hidden="true"/);
    assert.match(html, /<(path|rect|circle)/);
    assert.doesNotMatch(html, /#[0-9a-fA-F]{3,8}\b|oklch|rgb\(|hsl\(/);
  });

test("a refused value gives no next text and no focus plan; an accepted one plans focus", () => {
  const refused = panel.fillOutcome("---\na: [\nb: {{x}}\n---\n", "x", "v", 0);
  assert.equal(refused, null);
  assert.match(
    panel.REFUSED_FILL,
    /can't be placed here\. Edit the source instead\./,
  );
  const ok = panel.fillOutcome("# {{x}} {{y}}\n", "x", "v", 0);
  assert.deepEqual(ok, {
    next: "# v {{y}}\n",
    pending: { index: 0, expected: "# v {{y}}\n" },
  });
});

test("focus moves only when the text the fill produced arrives", () => {
  const pending = { index: 2, expected: "NEXT" };
  assert.deepEqual(panel.focusAfterFill(pending, "NEXT", 5), {
    target: "input",
    index: 2,
  });
  assert.deepEqual(panel.focusAfterFill(pending, "NEXT", 2), {
    target: "input",
    index: 1,
  });
  assert.deepEqual(panel.focusAfterFill(pending, "NEXT", 0), {
    target: "heading",
    index: 0,
  });
  assert.equal(
    panel.focusAfterFill(pending, "typed elsewhere", 5).target,
    null,
  );
  assert.equal(panel.focusAfterFill(null, "NEXT", 5).target, null);
});
