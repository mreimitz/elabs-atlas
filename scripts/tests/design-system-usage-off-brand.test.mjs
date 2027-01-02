// DG-610: the off-brand assets on the design system's Usage page.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
for (const name of ["Event", "CustomEvent"]) globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const server = await ssrTestServer(root);
after(() => server.close());
const { SystemUsagePage } = await server.ssrLoadModule(
  "/src/design/system-usage-page.tsx",
);
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");

const KINDS = ["story", "document", "diagram", "illustration"];
const assets = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: `id-${i + 1}`,
    kind: KINDS[i % KINDS.length],
    title: `Title ${i + 1}`,
  }));
const usage = (offBrand, total = 20) => ({
  total,
  byVersion: [{ version: "1.0", count: total, current: true }],
  byKind: total ? [{ kind: "diagram", count: total }] : [],
  ...(offBrand ? { offBrand } : {}),
});
const part = (n, complete = true) => ({
  total: n,
  complete,
  assets: assets(n),
});
const page = (value, health = []) =>
  h(
    TooltipProvider,
    null,
    h(SystemUsagePage, {
      system: { id: "sys-1", label: "Corporate", usage: value, health },
    }),
  );
/** The "Who uses it" card of the server render, as a DOM element. */
const card = (value, health) => {
  const box = window.document.createElement("div");
  box.innerHTML = renderToStaticMarkup(page(value, health));
  return box.querySelector('[data-usage-card="who"]');
};
const section = (node) => node.querySelector("[data-usage-off-brand]");
const line = (node) => section(node)?.querySelector("p").textContent;
const titles = (node) =>
  [...node.querySelectorAll("[data-usage-asset]")].map((a) => a.textContent);

test("a complete count says how many and lists them below the kind rows", () => {
  const who = card(usage(part(3)));
  assert.equal(line(who), "3 off brand");
  assert.deepEqual(titles(who), ["Title 1", "Title 2", "Title 3"]);
  assert.equal(
    who.querySelector("[data-usage-kinds]").nextElementSibling,
    section(who),
  );
  assert.equal(who.querySelector("[data-usage-off-brand-all]"), null);
});

test("one asset reads as one", () => {
  assert.equal(line(card(usage(part(1)))), "1 off brand");
});

test("each of the four kinds opens its asset and shows its kind's icon", () => {
  const links = [...card(usage(part(4))).querySelectorAll("a")];
  assert.deepEqual(
    links.map((a) => a.getAttribute("href")),
    ["#m/doc/id-1", "#m/doc/id-2", "#m/doc/id-3", "#m/doc/id-4"],
  );
  const icons = links.map((a) => a.querySelector("svg"));
  assert.ok(icons.every((i) => i?.getAttribute("aria-hidden") === "true"));
  assert.equal(new Set(icons.map((i) => i.innerHTML)).size, 4);
});

test("a count that stopped early says at least", () => {
  const who = card(usage(part(3, false)));
  assert.equal(line(who), "At least 3 off brand");
  assert.equal(titles(who).length, 3);
});

test("none found, a missing field and no count draw no off-brand line", () => {
  // The control: the same page does draw the line when there is something to say.
  assert.ok(section(card(usage(part(1)))));
  for (const value of [
    usage(part(0, false)),
    usage(part(0)),
    usage(undefined),
    null,
  ]) {
    const who = card(value);
    assert.equal(section(who), null);
    assert.doesNotMatch(who.textContent, /off.brand/i);
  }
});

test("the off-brand part never speaks of rights or of further assets", () => {
  for (const complete of [true, false]) {
    const node = section(card(usage(part(12, complete))));
    // What is read or spoken: the text and the accessible names, not the markup.
    const text = [
      node.textContent,
      ...[...node.querySelectorAll("[aria-label], [title]")].map(
        (e) => `${e.getAttribute("aria-label")} ${e.getAttribute("title")}`,
      ),
    ].join(" ");
    assert.match(text, /off brand/);
    assert.doesNotMatch(
      text,
      /permission|rights|access|allowed|hidden|cannot|may not|other assets|more/i,
    );
  }
});

test("a long list shows ten, and Show all shows the rest and keeps the focus", async () => {
  const host = window.document.body.appendChild(
    window.document.createElement("div"),
  );
  const mounted = createRoot(host);
  await act(async () => mounted.render(page(usage(part(12)))));
  assert.equal(titles(host).length, 10);
  const button = host.querySelector("[data-usage-off-brand-all]");
  assert.equal(button.textContent, "Show all");
  assert.equal(button.getAttribute("aria-label"), "Show all off-brand assets");
  await act(async () => button.click());
  assert.equal(titles(host).length, 12);
  assert.equal(host.querySelector("[data-usage-off-brand-all]"), null);
  assert.equal(window.document.activeElement.textContent, "Title 11");
  await act(async () => mounted.unmount());
  host.remove();
});

test("exactly ten need no button", () => {
  const who = card(usage(part(10)));
  assert.equal(titles(who).length, 10);
  assert.equal(who.querySelector("[data-usage-off-brand-all]"), null);
});
