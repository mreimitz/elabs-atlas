/**
 * DG-596 (M5): the drawn side of values and calculations: the safe renderer every document view
 * uses (preview, reading page, paged view, PDF print, a story's excerpt) and the visual editor,
 * which reads and writes them exactly as typed.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const OFFER = [
  'Net :value[1000]{name="Net"}, VAT :value[19 %]{name="VAT"}.',
  "",
  "Gross :calc[{Net} * (1 + {VAT})]{format=currency:CHF}.",
  "",
  "Broken :calc[{Nope} + 1]{format=number}.",
  "",
  "Code `:calc[1 + 1]` stays.",
].join("\n");

let window;
let entry;

before(async () => {
  window = installEditorDom();
  entry = await load("scripts/tests/helpers/document-highlight-entry.ts");
});
after(() => window?.close());

test("every document view draws the result, errors as words, code untouched", () => {
  const views = [
    ["body", entry.bodyExtensionsOf(OFFER, null, { images: null })],
    ["revision", entry.DOCUMENT_BODY_EXTENSIONS],
  ];
  for (const [name, extensions] of views) {
    const html = renderToStaticMarkup(
      h(entry.DocumentationMarkdown, { text: OFFER, extensions }),
    );
    assert.match(html, /data-kind="calc"[^>]*>CHF 1,190</, name);
    assert.match(html, /data-kind="value"[^>]*>1,000</, name);
    assert.match(html, /data-state="error"[^>]*>Nothing here is called/, name);
    assert.ok(html.includes(":calc[1 + 1]"), `${name}: code is untouched`);
    assert.ok(!html.includes(":value["), `${name}: no raw directive is shown`);
  }
});

test("a text without the extension shows the directive's label as before", () => {
  const html = renderToStaticMarkup(
    h(entry.DocumentationMarkdown, { text: ":calc[1 + 1]" }),
  );
  assert.ok(!html.includes('data-slot="document-formula"'));
});

test("the visual editor reads the directives, draws results, and saves them byte for byte", async () => {
  const el = document.getElementById("root");
  el.innerHTML = "";
  const stored = `${OFFER}\n`;
  const handle = await entry.engine.createAtlasEditor({
    root: el,
    defaultValue: stored,
  });
  const atoms = el.querySelectorAll("[data-atlas-formula]");
  assert.equal(atoms.length, 4);
  assert.equal(atoms[2].getAttribute("data-atlas-formula"), "calc");
  // Prose colons and code stay as they were.
  assert.ok(el.textContent.includes(":calc[1 + 1]"));
  const saved = entry.writeBack.mergeWriteBack(stored, handle.markdown(), {
    blocksOf: entry.blocks.blocksOf,
    normalize: handle.normalize,
  });
  assert.equal(saved, stored);
  entry.formulaNode.refreshFormulas(handle.view());
  const texts = [...el.querySelectorAll("[data-atlas-formula]")].map(
    (node) => node.textContent,
  );
  assert.equal(texts[2], "CHF 1,190");
  assert.equal(texts[1], "19%");
});

for (const [name, body] of [
  [
    "CRLF line endings",
    'Net :value[1000]{name="Net"}\r\n\r\nGross :calc[{Net} * 2]{format=number}\r\n',
  ],
  [
    "emphasis inside a label",
    'Net :value[1000]{name="Net"}\n\nGross :calc[{Net} *2* + 3 * 4]{format=number}\n',
  ],
  [
    "a quoted attribute",
    'Net :value[1000]{name="Net total" format="number"}\n\nGross :calc[{Net total} * 2]{format="currency:CHF" decimals="0"}\n',
  ],
]) {
  test(`the visual editor writes untouched directives back byte for byte: ${name}`, async () => {
    const el = document.getElementById("root");
    el.innerHTML = "";
    const handle = await entry.engine.createAtlasEditor({
      root: el,
      defaultValue: body,
    });
    assert.ok(el.querySelectorAll("[data-atlas-formula]").length >= 2);
    const saved = entry.writeBack.mergeWriteBack(body, handle.markdown(), {
      blocksOf: entry.blocks.blocksOf,
      normalize: handle.normalize,
    });
    assert.equal(saved, body);
  });
}
