// DG-568 walk finding (2026-12-06): a masthead's attached picture first renders as a pending
// picture with an empty `src` while the document's references load. The masthead's picture frame
// (`MastheadPicture`) refused on that empty source and unmounted itself, so the picture that
// arrived a moment later was never probed and the masthead stayed typographic. The frame now
// keeps checking until a source arrives.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Image = window.Image;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const { MastheadPicture } = (
  await runnerImport(`${root}src/managed/document-web/masthead.tsx`, {
    server: { fs: { strict: false } },
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

test("a masthead picture whose source is still pending keeps its frame, and is probed once the source arrives", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  // First render: the pending picture, no source yet.
  await act(async () => {
    reactRoot.render(h(MastheadPicture, null, h("img", { src: "", alt: "" })));
  });
  const pending = host.querySelector('[data-part="picture"]');
  assert.ok(pending, "the frame stays while the source is pending");
  assert.equal(pending.getAttribute("data-state"), "checking");
  // The references answer: the picture now has its source.
  await act(async () => {
    reactRoot.render(
      h(
        MastheadPicture,
        null,
        h("img", { src: "http://localhost/content/opening.png", alt: "" }),
      ),
    );
  });
  const arrived = host.querySelector('[data-part="picture"]');
  assert.ok(arrived, "the frame is still there when the source arrives");
  assert.equal(
    arrived.querySelector("img")?.getAttribute("src"),
    "http://localhost/content/opening.png",
    "the arrived picture is inside the frame, waiting for its size",
  );
  await act(async () => reactRoot.unmount());
  host.remove();
});
