/**
 * DG-372 (RS-33 contract 3 section 1): in the Web presentation Markdown `#` is drawn as h2, `##`
 * as h3 and `###` as h4 (the Web layout extension's `headingBase`); the Pages view and the PDF,
 * which draw without it, keep h3, h4 and h5. Heading ids are the same in both. An in-page
 * `#anchor` link finds a Web chapter (an h2); in the Pages view it searches h3 to h6 as before.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const TEXT = [
  "Opening text.",
  "",
  "# A chapter",
  "",
  "Text.",
  "",
  "# A second chapter",
  "",
  "Text.",
  "",
  "## A section",
  "",
  "### A subsection",
  "",
  "See [the chapter](#a-chapter).",
  "",
].join("\n");

async function drawn(web) {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { webLayoutExtension } = await load(
    "src/managed/document-web/web-layout-extension.tsx",
  );
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text: TEXT,
      variant: "document",
      extensions: web ? [webLayoutExtension(TEXT)] : [],
    }),
  );
  return new JSDOM(`<!doctype html><body>${markup}</body>`).window.document;
}

const levels = (document) =>
  ["A chapter", "A section", "A subsection"].map((text) => {
    const node = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].find(
      (item) => item.textContent === text,
    );
    assert.ok(node, `${text} is drawn`);
    return [node.tagName.toLowerCase(), node.id];
  });

test("Web draws # as h2, ## as h3, ### as h4; Pages keeps h3, h4, h5 with the same ids", async () => {
  const web = levels(await drawn(true));
  const pages = levels(await drawn(false));
  assert.deepEqual(
    web.map(([tag]) => tag),
    ["h2", "h3", "h4"],
  );
  assert.deepEqual(
    pages.map(([tag]) => tag),
    ["h3", "h4", "h5"],
  );
  assert.deepEqual(
    web.map(([, id]) => id),
    pages.map(([, id]) => id),
    "ids are unchanged",
  );
});

test("an in-page anchor finds a Web chapter (h2); Pages searches h3 to h6 as before", async () => {
  const { anchorHeading } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const web = await drawn(true);
  const scope = web.querySelector('[data-slot="documentation-prose"]');
  assert.equal(anchorHeading(scope, "a-chapter", 2)?.tagName, "H2");
  assert.equal(anchorHeading(scope, "a-subsection", 2)?.tagName, "H4");
  const pages = await drawn(false);
  const pageScope = pages.querySelector('[data-slot="documentation-prose"]');
  assert.equal(anchorHeading(pageScope, "a-chapter")?.tagName, "H3");
  // An h2 is not a body heading of the Pages view: it is not searched there.
  const other = new JSDOM(
    "<!doctype html><div><h2>A chapter</h2></div>",
  ).window.document.querySelector("div");
  assert.equal(anchorHeading(other, "a-chapter"), undefined);
  assert.equal(anchorHeading(other, "a-chapter", 2)?.tagName, "H2");
});
