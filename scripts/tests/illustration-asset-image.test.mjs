/**
 * DG-170: a contract SVG linked plainly from a document's text (`![alt](asset:<uuid>)`, no
 * `::image` framing) is drawn inline in the preview, exactly as a framed one is; a picture that is
 * not a contract drawing stays one `<img>`. Rendered under jsdom with the content route stubbed.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ASSET = "0b9c6f1e-4d2a-4c5b-9e3f-1a2b3c4d5e6f";
const CONTRACT = readFileSync(
  `${root}.claude/skills/atlas-illustration/fixtures/layer-pile.svg`,
  "utf8",
);
const PLAIN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>`;

let window;
let React;
let client;
let M;
const realFetch = globalThis.fetch;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  client = await import("react-dom/client");
  // One module graph for the preview and the asset image extension.
  M = (
    await runnerImport("virtual:illustration-asset-image-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:illustration-asset-image-test"
              ? "\0illustration-asset-image-test"
              : null,
          load: (id) =>
            id === "\0illustration-asset-image-test"
              ? `export { DocumentationMarkdown } from "${root}src/documentation/documentation-markdown.tsx";\n` +
                `export { assetImagesExtension } from "${root}src/managed/document-asset-images-extension.tsx";\n` +
                `export { InlineIllustration } from "${root}src/illustration/inline/inline-illustration.tsx";\n` +
                `export { IllustrationStoryContext } from "${root}src/illustration/runtime/story-context.ts";`
              : null,
        },
      ],
    })
  ).module;
});
after(() => {
  globalThis.fetch = realFetch;
  window.close();
});

/** Renders `text` in the document preview with the content route answering `body` as `type`. */
async function render(text, body, type) {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return new Response(body, {
      status: 200,
      headers: { "content-type": type },
    });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(M.DocumentationMarkdown, {
        text,
        extensions: [M.assetImagesExtension({ kind: "document" })],
      }),
    );
  });
  for (let i = 0; i < 5; i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  return {
    host,
    asked,
    unmount: () => React.act(async () => reactRoot.unmount()),
  };
}

test("a plainly linked contract SVG asset draws inline with its parts, not as an img", async () => {
  // A distinct id per test: the fetched text is cached per URL.
  const id = ASSET;
  const view = await render(
    `![Layer pile](asset:${id})`,
    CONTRACT,
    "image/svg+xml",
  );
  try {
    assert.deepEqual(view.asked, [`/api/v1/assets/${id}/content`]);
    const svg = view.host.querySelector("svg[data-atlas-illustration]");
    assert.ok(svg, view.host.innerHTML.slice(0, 300));
    assert.equal(
      svg.querySelectorAll('[data-part^="layer-"][data-role="slab"]').length,
      5,
    );
    assert.equal(view.host.querySelectorAll("img").length, 0);
  } finally {
    await view.unmount();
  }
});

test("a plainly linked asset that is not a contract drawing stays one visible img", async () => {
  const id = ASSET.replace(/f$/, "0");
  const view = await render(`![Shot](asset:${id})`, PLAIN, "image/svg+xml");
  try {
    const imgs = view.host.querySelectorAll("img");
    assert.equal(imgs.length, 1);
    assert.equal(imgs[0].getAttribute("src"), `/api/v1/assets/${id}/content`);
    assert.equal(imgs[0].getAttribute("alt"), "Shot");
    assert.equal(imgs[0].getAttribute("loading"), "lazy");
    assert.equal(imgs[0].hasAttribute("data-illustration-pending"), false);
    assert.notEqual(imgs[0].style.visibility, "hidden");
    assert.equal(view.host.querySelector("svg[data-atlas-illustration]"), null);
  } finally {
    await view.unmount();
  }
});

test("story focus survives rebuilding inline artwork with the same SVG root", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  const parsed = new window.DOMParser().parseFromString(
    CONTRACT,
    "image/svg+xml",
  );
  const partId = parsed
    .querySelector('[data-role="slab"]')
    .getAttribute("data-part");
  const held = new Map([["figure", [partId]]]);
  const render = async (svg) =>
    React.act(async () => {
      reactRoot.render(
        React.createElement(
          M.IllustrationStoryContext.Provider,
          { value: held },
          React.createElement(M.InlineIllustration, {
            svg,
            elementId: "figure",
            title: "Layers",
          }),
        ),
      );
    });
  try {
    await render(CONTRACT);
    const svg = host.querySelector("svg[data-atlas-illustration]");
    const oldPart = svg.querySelector(`[data-part="${partId}"]`);
    assert.ok(oldPart.hasAttribute("data-held"));
    await render(CONTRACT.replace("</svg>", "<!-- resolved artwork --></svg>"));
    const nextPart = svg.querySelector(`[data-part="${partId}"]`);
    assert.notEqual(nextPart, oldPart);
    assert.equal(host.querySelector("svg[data-atlas-illustration]"), svg);
    assert.ok(
      nextPart.hasAttribute("data-held"),
      "the current story target is reapplied",
    );
  } finally {
    await React.act(async () => reactRoot.unmount());
    host.remove();
  }
});
