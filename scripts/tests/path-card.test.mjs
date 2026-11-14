/**
 * The breadcrumb's folder path card (`src/shell/path-card.tsx`, owner 2026-10-10).
 *
 * A managed document's folders load after its page shows, and the bar can cut its crumbs down
 * later still; either one turns the card on. Turning it on or off must keep the breadcrumb's
 * tree, so the File menu inside it stays open (hosted walk 2026-10-25: the menu opened on the
 * document's name closed itself as the folders arrived, before "Publish…" could be chosen).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

// A browser for React and Radix: jsdom's window, before either loads.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const { PathCard } = (
  await runnerImport(`${root}/src/shell/path-card.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("turning the path card on or off keeps the breadcrumb, and the menu in it, mounted", async () => {
  let mounts = 0;
  function Crumbs(props) {
    useEffect(() => {
      mounts++;
    }, []);
    return h("ol", { ...props, "data-slot": "crumbs" }, h("li", null, "Name"));
  }
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const draw = (shown) =>
    act(() =>
      view.render(
        h(
          PathCard,
          { path: ["Personal", "Diagrams", "Name"], shown },
          h(Crumbs),
        ),
      ),
    );
  // No folders yet, then they arrive; the bar widens again and narrows again.
  for (const shown of [false, true, false, true]) await draw(shown);
  assert.equal(
    mounts,
    1,
    "the breadcrumb was rebuilt as the card turned on or off",
  );
  assert.equal(host.querySelectorAll('[data-slot="crumbs"]').length, 1);
  await act(() => view.unmount());
  host.remove();
});
