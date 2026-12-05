// The pack test kit's rendering (docs/organization-pack.md, "The pack test kit", "Rendering",
// DG-529): renderMarkup, mountDom, the kit's providers and the React names, with the one React
// instance a component loaded by a Vite test server shares with them.
//
// Only the kit's public entry is imported from the kit, so a tree without its rendering fails
// these tests by assertion rather than by not loading.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as kit from "../../test-kit/index.mjs";
import { builderTreeFiles } from "./helpers/builder-tree.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  createElement: h,
  useState,
  renderMarkup,
  mountDom,
  kitProviders,
} = kit;
const KIT_URL = pathToFileURL(join(root, "test-kit/index.mjs")).href;
const DOM_ORDER = "ATLAS_PACK_TEST_KIT_DOM_ORDER";

/** The codes of the warnings this process emitted. */
const warnings = [];
process.on("warning", (warning) => warnings.push(warning.code));

// As the docs ask, a DOM is installed before anything here loads the kit's providers (the first
// renderMarkup below), so Radix and React Flow find one and mountDom has no order to warn about.
before(async () => {
  await (await mountDom()).close();
});

/** Runs `source` (an ES module) in a child Node in `cwd`; its last output line is JSON. */
function child(source, { cwd = root, loader = true } = {}) {
  const run = spawnSync(
    process.execPath,
    [
      ...(loader
        ? ["--import", join(root, "scripts/register-css-test-loader.mjs")]
        : []),
      "--input-type=module",
      "--eval",
      source,
    ],
    { cwd, encoding: "utf8", timeout: 60_000 },
  );
  return {
    ...run,
    json: () => JSON.parse(run.stdout.trim().split("\n").at(-1)),
  };
}

/** What `install` changes on the global scope, run in a child process: the changed names. */
const changedGlobals = (install) => `
const descriptor = (key) => Object.getOwnPropertyDescriptor(globalThis, key);
const before = new Map(Object.getOwnPropertyNames(globalThis).map((key) => [key, descriptor(key)]));
${install}
const changed = Object.getOwnPropertyNames(globalThis).filter((key) => {
  const was = before.get(key);
  const now = descriptor(key);
  return !was || was.value !== now.value || was.get !== now.get;
});
console.log(JSON.stringify(changed.sort()));
`;

/** The names a component the kit renders here sees (a probe of hooks and contexts). */
function Kinds({ chrome }) {
  const [kinds, setKinds] = useState(() => Object.keys(chrome.KIND_LABELS));
  return h(
    "ul",
    { onClick: () => setKinds(kinds.slice(1)) },
    kinds.map((kind) => h("li", { key: kind }, chrome.kindLabel(kind))),
  );
}

test("the React names are React's own, and kitProviders is a frozen list of three components", async () => {
  const react = await import("react");
  assert.equal(kit.createElement, react.createElement);
  assert.equal(kit.act, react.act);
  assert.equal(kit.useState, react.useState);
  assert.ok(Array.isArray(kitProviders), "kitProviders is a list");
  assert.ok(Object.isFrozen(kitProviders), "kitProviders is frozen");
  assert.equal(kitProviders.length, 3);
});

test("renderMarkup renders static markup in a list of providers; the kit's providers add none", async () => {
  assert.equal(await renderMarkup(h("p", { id: "a" }, "x")), '<p id="a">x</p>');
  assert.equal(
    await renderMarkup(h("p", null, "x"), { providers: [] }),
    "<p>x</p>",
  );
  // A list of providers replaces the default, outermost first (the default is proven below).
  const Outer = ({ children }) => h("section", null, children);
  const Inner = ({ children }) => h("div", null, children);
  assert.equal(
    await renderMarkup(h("p", null, "x"), { providers: [Outer, Inner] }),
    "<section><div><p>x</p></div></section>",
  );
  await assert.rejects(
    renderMarkup(h("p"), { providers: "none" }),
    (error) =>
      error instanceof kit.PackTestKitError &&
      /providers is a list of components/.test(error.message),
  );
});

test("a 1.0 surface a test server loads renders with the kit's React: renderMarkup and mountDom (kind-chrome)", async () => {
  // In the order the docs give: mountDom before testServer().load and before renderMarkup.
  const server = await kit.testServer();
  let dom;
  try {
    dom = await mountDom();
    const chrome = await server.load("kind-chrome");
    const labels = Object.keys(chrome.KIND_LABELS).map((kind) =>
      chrome.kindLabel(kind),
    );
    assert.ok(labels.length > 1);
    const expected = `<ul>${labels.map((label) => `<li>${label}</li>`).join("")}</ul>`;
    assert.equal(await renderMarkup(h(Kinds, { chrome })), expected);
    const view = await dom.render(h(Kinds, { chrome }));
    assert.equal(view.container.innerHTML, expected);
    assert.equal(view.container.parentNode, dom.document.body);
    // State updates run through the kit's act.
    await dom.act(async () =>
      view.container
        .querySelector("ul")
        .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })),
    );
    assert.equal(
      view.container.querySelectorAll("li").length,
      labels.length - 1,
    );
    await view.rerender(h("p", null, "next"));
    assert.equal(view.container.innerHTML, "<p>next</p>");
    await dom.unmount();
    assert.equal(view.container.isConnected, false);
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(
      warnings.filter((code) => code === DOM_ORDER),
      [],
      "in this order mountDom has nothing to warn about",
    );
  } finally {
    await dom?.close();
    await server.close();
  }
});

test("a component a Vite test server loads finds the kit's React and each kit provider (one instance)", async () => {
  // A test server as testServer() configures it, with one virtual module: a component that
  // uses React's state and the three contexts the kit's providers give. Vite runs its packages
  // as Node's own, so a second instance of any of them would break it.
  const probe = {
    name: "kit-render-probe",
    resolveId: (id) => (id === "virtual:kit-render-probe" ? "\0probe" : null),
    load: (id) =>
      id === "\0probe"
        ? `import { createElement as h, useState } from "react";
import { useTheme } from "@elabs-ai/components-tokens";
import { Tooltip, TooltipTrigger } from "@elabs-ai/components-ui";
import { useStore } from "@xyflow/react";
export { useState };
export function Probe() {
  const [count, setCount] = useState(2);
  const { theme } = useTheme();
  const nodes = useStore((state) => state.nodes.length);
  return h(Tooltip, null, h(TooltipTrigger, { onClick: () => setCount(count + 1) },
    "count " + count + ", theme " + theme + ", nodes " + nodes));
}`
        : null,
  };
  // The helper gives the server its own dependency cache and removes it on close.
  const server = await testViteServer({
    root,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true },
    plugins: [probe],
  });
  let dom;
  try {
    const { Probe, useState: loaded } = await server.ssrLoadModule(
      "virtual:kit-render-probe",
    );
    assert.equal(loaded, useState, "the loaded component's React is the kit's");
    const ui = await import("@elabs-ai/components-ui");
    const flow = await import("@xyflow/react");
    const tokens = await import("@elabs-ai/components-tokens");
    // kitProviders render the providers the kit loads on first use: the packages' own.
    const { loadProviders } = await import(
      pathToFileURL(join(root, "test-kit/render/providers.mjs")).href
    );
    const real = await loadProviders();
    assert.equal(real.TooltipProvider, ui.TooltipProvider);
    assert.equal(real.ReactFlowProvider, flow.ReactFlowProvider);
    assert.equal(real.ThemeProvider, tokens.ThemeProvider);
    assert.match(
      await renderMarkup(h(Probe)),
      /^<button[^>]*>count 2, theme light, nodes 0<\/button>$/,
    );
    // Each provider is needed, so each is the instance the component reads.
    for (const [index, refusal] of [
      [0, /useTheme must be used within a <ThemeProvider>/],
      [1, /`Tooltip` must be used within `TooltipProvider`/],
      [2, /not used ReactFlowProvider as an ancestor/],
    ])
      await assert.rejects(
        renderMarkup(h(Probe), {
          providers: kitProviders.filter((_, i) => i !== index),
        }),
        refusal,
      );
    dom = await mountDom();
    const view = await dom.render(h(Probe));
    const button = view.container.querySelector("button");
    assert.equal(button.textContent, "count 2, theme light, nodes 0");
    await dom.act(async () => button.click());
    assert.equal(button.textContent, "count 3, theme light, nodes 0");
    // The quiet theme provider leaves the page's own theme attributes alone.
    assert.equal(dom.document.documentElement.getAttribute("data-theme"), null);
  } finally {
    await dom?.close();
    await server.close();
  }
});

test("mountDom installs the window as the global scope, one at a time, and close() puts every global back", async () => {
  const descriptor = (key) => Object.getOwnPropertyDescriptor(globalThis, key);
  const before = new Map(
    Object.getOwnPropertyNames(globalThis).map((key) => [key, descriptor(key)]),
  );
  const nodeEvent = globalThis.Event;
  const dom = await mountDom({ url: "https://atlas.test/" });
  let closed = false;
  try {
    assert.equal(globalThis.window, dom.window);
    assert.equal(globalThis.document, dom.document);
    assert.equal(dom.document, dom.window.document);
    assert.equal(dom.act, kit.act);
    assert.equal(globalThis.location.origin, "https://atlas.test");
    for (const name of [
      "HTMLElement",
      "Element",
      "Node",
      "Event",
      "CustomEvent",
      "KeyboardEvent",
      "MouseEvent",
      "FocusEvent",
    ])
      assert.equal(
        globalThis[name],
        dom.window[name],
        `${name} is the window's`,
      );
    assert.notEqual(globalThis.Event, nodeEvent);
    assert.equal(globalThis.IS_REACT_ACT_ENVIRONMENT, true);
    localStorage.setItem("kit", "1");
    assert.equal(localStorage.getItem("kit"), "1");
    assert.equal(matchMedia("(prefers-color-scheme: dark)").matches, false);
    assert.equal(CSS.escape('a"b'), 'a\\"b');
    assert.equal(typeof new ResizeObserver(() => {}).observe, "function");
    assert.equal(typeof requestAnimationFrame, "function");
    assert.equal(getComputedStyle(dom.document.body).display, "block");
    await assert.rejects(
      mountDom(),
      (error) =>
        error instanceof kit.PackTestKitError &&
        /a DOM document is open already/.test(error.message),
    );
    await dom.render(h("p", null, "x"));
    await dom.close();
    closed = true;
    await dom.close(); // a second close does nothing
    await assert.rejects(
      dom.render(h("p")),
      (error) =>
        error instanceof kit.PackTestKitError &&
        /render\(\) after close\(\)/.test(error.message),
    );
    const after = Object.getOwnPropertyNames(globalThis);
    assert.deepEqual(after.sort(), [...before.keys()].sort());
    for (const [key, was] of before) {
      const now = descriptor(key);
      assert.equal(now.value, was.value, `global ${key} is put back`);
      assert.equal(now.get, was.get, `global ${key} is put back`);
    }
    assert.equal(globalThis.Event, nodeEvent);
    // Closed, a new document can open.
    await (await mountDom()).close();
  } finally {
    if (!closed) await dom.close();
  }
});

test("mountDom refuses a bad url or editor; editor: true adds what a document editor needs", async () => {
  for (const options of [{ url: "not a url" }, { url: 1 }, { editor: "yes" }])
    await assert.rejects(
      mountDom(options),
      (error) =>
        error instanceof kit.PackTestKitError &&
        /mountDom: /.test(error.message),
      JSON.stringify(options),
    );
  const dom = await mountDom({ editor: true });
  try {
    const { window, document } = dom;
    assert.ok(document.getElementById("root"), "the editor's #root");
    for (const name of [
      "navigator",
      "Text",
      "DocumentFragment",
      "MutationObserver",
      "DOMParser",
      "Range",
      "Selection",
      "InputEvent",
    ])
      assert.equal(globalThis[name], window[name], `${name} is the window's`);
    let heard = 0;
    window.addEventListener("kit-probe", () => heard++);
    globalThis.dispatchEvent(new window.Event("kit-probe"));
    assert.equal(heard, 1, "global event listeners are the window's");
    assert.deepEqual(document.body.getClientRects(), []);
    assert.equal(document.body.getBoundingClientRect().width, 0);
    assert.equal(document.createRange().getBoundingClientRect().height, 0);
  } finally {
    await dom.close();
  }
});

test("mountDom sets at least every global the core tests' DOM helpers set", () => {
  const helper = (file, call) =>
    `const { ${call} } = await import(${JSON.stringify(pathToFileURL(join(root, file)).href)}); ${call}();`;
  const viaKit = (options) =>
    `const kit = await import(${JSON.stringify(KIT_URL)}); await kit.mountDom(${options});`;
  for (const [file, call, options] of [
    [
      "scripts/tests/helpers/editor-dom.mjs",
      "installEditorDom",
      "{ editor: true }",
    ],
    ["scripts/tests/helpers/story-studio-dom.mjs", "installDom", ""],
  ]) {
    const theirs = child(changedGlobals(helper(file, call)), { loader: false });
    assert.equal(theirs.status, 0, theirs.stderr);
    const ours = child(changedGlobals(viaKit(options)), { loader: false });
    assert.equal(ours.status, 0, ours.stderr);
    const set = new Set(ours.json());
    assert.deepEqual(
      theirs.json().filter((name) => !set.has(name)),
      [],
      `mountDom(${options}) sets every global ${call}() sets`,
    );
  }
});

test("importing the kit loads React only: no UI package, React DOM or jsdom before first use", () => {
  // Radix and React Flow decide at module load whether there is a DOM, so the kit must not load
  // them (or anything that loads them) before mountDom installs its window.
  const run = child(
    `
import { registerHooks } from "node:module";
if (typeof registerHooks !== "function") throw new Error("this test needs module.registerHooks (Node 22.15 or later)");
const resolved = new Set();
registerHooks({ resolve(specifier, context, next) { const result = next(specifier, context); resolved.add(result.url); return result; } });
await import(${JSON.stringify(KIT_URL)});
const packages = [...resolved].map((url) => url.match(/\\/node_modules\\/((?:@[^/]+\\/)?[^/]+)\\//g)?.at(-1)).filter(Boolean);
console.log(JSON.stringify([...new Set(packages)].map((dir) => dir.slice("/node_modules/".length, -1)).sort()));
`,
    { loader: false },
  );
  assert.equal(run.status, 0, run.stderr);
  const packages = run.json();
  assert.ok(packages.includes("react"), "the hook saw the kit's imports");
  assert.deepEqual(
    packages.filter((name) =>
      /^(?:@radix-ui\/|@xyflow\/|@elabs-ai\/components-|react-dom$|jsdom$)/.test(
        name,
      ),
    ),
    [],
  );
});

test("after await mountDom(), the UI package's tabs switch and its tooltip and dialog open (Radix finds the DOM)", () => {
  const run = child(`
const kit = await import(${JSON.stringify(KIT_URL)});
const { createElement: h, useState } = kit;
const dom = await kit.mountDom();
const ui = await import("@elabs-ai/components-ui");
function Tabs() {
  const [value, setValue] = useState("a");
  return h(ui.Tabs, { value, onValueChange: setValue },
    h("button", { id: "tab", onClick: () => setValue("b") }, "switch"),
    h(ui.TabsContent, { value: "a" }, "PANEL-A"),
    h(ui.TabsContent, { value: "b" }, "PANEL-B"));
}
function Tip() {
  const [open, setOpen] = useState(false);
  return h(ui.Tooltip, { open },
    h(ui.TooltipTrigger, { id: "tip", onClick: () => setOpen(true) }, "hover"),
    h(ui.TooltipContent, null, "TIP-TEXT"));
}
function Dialog() {
  const [open, setOpen] = useState(false);
  return h(ui.Dialog, { open, onOpenChange: setOpen },
    h("button", { id: "dialog", onClick: () => setOpen(true) }, "open"),
    h(ui.DialogContent, null, h(ui.DialogTitle, null, "DIALOG-TEXT")));
}
const seen = {};
for (const [name, component, id, text] of [["tabs", Tabs, "#tab", "PANEL-B"], ["tooltip", Tip, "#tip", "TIP-TEXT"], ["dialog", Dialog, "#dialog", "DIALOG-TEXT"]]) {
  const view = await dom.render(h(component));
  const before = dom.document.body.textContent.includes(text);
  await dom.act(async () => view.container.querySelector(id).click());
  seen[name] = { before, after: dom.document.body.textContent.includes(text) };
  await view.unmount();
}
seen.tabsLeftA = !dom.document.body.textContent.includes("PANEL-A");
console.log(JSON.stringify(seen));
await dom.close();
`);
  assert.deepEqual(run.json(), {
    tabs: { before: false, after: true },
    tooltip: { before: false, after: true },
    dialog: { before: false, after: true },
    tabsLeftA: true,
  });
  assert.equal(run.status, 0, run.stderr);
});

test("close() leaves no open handle and no late error: window timers end, and work an unmount queued runs while the window is installed", () => {
  // Ticking starts a window timer that would keep the process alive; close() ends it. Leaving
  // queues a Node timer that dispatches on the document, as Radix's focus scope does when a dialog
  // unmounts; it must run before close() puts the globals back. The dialog is the real case.
  const run = child(`
const kit = await import(${JSON.stringify(KIT_URL)});
const { createElement: h, useState } = kit;
const dom = await kit.mountDom();
const { useEffect } = await import("react");
const ui = await import("@elabs-ai/components-ui");
function Ticking() {
  useEffect(() => { window.setInterval(() => {}, 20); }, []);
  return h("p", null, "ticking");
}
let leftLate = 0;
function Leaving() {
  useEffect(() => () => {
    setTimeout(() => {
      document.addEventListener("kit-left", () => leftLate++);
      document.dispatchEvent(new CustomEvent("kit-left"));
    }, 0);
  }, []);
  return h("p", null, "leaving");
}
const view = await dom.render(h(Ticking));
const markup = view.container.innerHTML;
function Dialog() {
  const [open, setOpen] = useState(false);
  return h(ui.Dialog, { open, onOpenChange: setOpen },
    h("button", { id: "dialog", onClick: () => setOpen(true) }, "open"),
    h(ui.DialogContent, null, h(ui.DialogTitle, null, "DIALOG-TEXT")));
}
const opener = await dom.render(h(Dialog));
await dom.act(async () => opener.container.querySelector("#dialog").click());
const dialog = dom.document.body.textContent.includes("DIALOG-TEXT");
// Rendered last, so its unmount is the last work before close() puts the globals back.
await dom.render(h(Leaving));
await dom.close();
console.log(JSON.stringify({ markup, dialog, leftLate, document: typeof globalThis.document }));
`);
  assert.equal(run.error, undefined, "the process exits before the timeout");
  assert.equal(run.signal, null);
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /TypeError|ReferenceError/);
  assert.deepEqual(run.json(), {
    markup: "<p>ticking</p>",
    dialog: true,
    leftLate: 1,
    document: "undefined",
  });
});

test("close() keeps the window and globals until a cleanup timer due within 1 s has run, then puts them back", () => {
  // A component's cleanup starts a Node timer due after close()'s own settling, which touches
  // the document and the window and starts another; both run before close() resolves. A window
  // interval does not hold close() up, and a timer due after the bound finds the globals gone.
  const run = child(`
const kit = await import(${JSON.stringify(KIT_URL)});
const { createElement: h } = kit;
const { useEffect } = await import("react");
const dom = await kit.mountDom();
const seen = [];
function Leaving() {
  useEffect(() => () => {
    setTimeout(() => {
      seen.push(document.createElement("i").tagName);
      setTimeout(() => seen.push(new URL(window.location.href).host), 30);
    }, 40);
  }, []);
  return h("p", null, "leaving");
}
function Ticking() {
  useEffect(() => { window.setInterval(() => {}, 5); }, []);
  return h("p", null, "ticking");
}
await dom.render(h(Ticking));
await dom.render(h(Leaving));
const far = new Promise((done) => setTimeout(() => done(typeof globalThis.document), 1500));
await dom.close();
const closed = { seen: [...seen], document: typeof globalThis.document };
console.log(JSON.stringify({ ...closed, far: await far }));
`);
  assert.equal(run.error, undefined, "the process exits before the timeout");
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /TypeError|ReferenceError/);
  assert.deepEqual(run.json(), {
    seen: ["I", "localhost"],
    document: "undefined",
    far: "undefined",
  });
});

test("mock timers enabled before mountDom still run a timer started under it", () => {
  // A check that mocks setTimeout first keeps its mock: mountDom does not replace the global.
  const run = child(`
import { mock } from "node:test";
const kit = await import(${JSON.stringify(KIT_URL)});
mock.timers.enable({ apis: ["setTimeout"] });
const mocked = globalThis.setTimeout;
const dom = await kit.mountDom();
let fired = false;
setTimeout(() => { fired = true; }, 50);
mock.timers.tick(60);
const result = { fired, same: globalThis.setTimeout === mocked };
await dom.close();
mock.timers.reset();
console.log(JSON.stringify(result));
`);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.json(), { fired: true, same: true });
});

test("mock timers enabled while a DOM is open stay through close() and reset() puts Node's own timers back", () => {
  const run = child(`
import { mock } from "node:test";
const own = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
const kit = await import(${JSON.stringify(KIT_URL)});
const dom = await kit.mountDom();
mock.timers.enable({ apis: ["setTimeout"] });
const mocked = globalThis.setTimeout;
await dom.close();
const keptThroughClose = globalThis.setTimeout === mocked && mocked !== own.setTimeout;
mock.timers.reset();
console.log(JSON.stringify({
  keptThroughClose,
  setTimeout: globalThis.setTimeout === own.setTimeout,
  clearTimeout: globalThis.clearTimeout === own.clearTimeout,
}));
`);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.json(), {
    keptThroughClose: true,
    setTimeout: true,
    clearTimeout: true,
  });
});

test("mountDom warns once when renderMarkup loaded the kit's providers before it", () => {
  // The providers load Radix without a DOM, so Radix's own check (radixFoundDom() in mountDom)
  // fires here too: the warning would come even if loadedWithoutDom() were wrong, so this test
  // does not isolate the loadedWithoutDom() branch.
  const run = child(`
const warnings = [];
process.on("warning", (warning) => warnings.push(warning.code));
const kit = await import(${JSON.stringify(KIT_URL)});
await kit.renderMarkup(kit.createElement("p", null, "x"));
await (await kit.mountDom()).close();
await (await kit.mountDom()).close();
await new Promise((done) => setImmediate(done));
console.log(JSON.stringify(warnings));
`);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    run.json().filter((code) => code === DOM_ORDER),
    [DOM_ORDER],
  );
});

test("mountDom warns when the UI package loaded before it, and not when it loaded after", () => {
  // Radix decides at load whether there is a DOM; the UI package imported first leaves its layout
  // effects off although the kit's own providers load after mountDom.
  const order = (uiFirst) =>
    child(`
const warnings = [];
process.on("warning", (warning) => warnings.push(warning.code));
const kit = await import(${JSON.stringify(KIT_URL)});
${uiFirst ? 'await import("@elabs-ai/components-ui");' : ""}
const dom = await kit.mountDom();
await import("@elabs-ai/components-ui");
await dom.close();
await new Promise((done) => setImmediate(done));
console.log(JSON.stringify(warnings));
`);
  for (const [uiFirst, expected] of [
    [true, [DOM_ORDER]],
    [false, []],
  ]) {
    const run = order(uiFirst);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(
      run.json().filter((code) => code === DOM_ORDER),
      expected,
      uiFirst ? "the UI package first" : "mountDom first",
    );
  }
});

test("mountDom puts back what it set when installing its window fails partway", async () => {
  const descriptor = (key) => Object.getOwnPropertyDescriptor(globalThis, key);
  // An unreadable CSS global makes installing fail after the window's parts are set.
  const unreadable = {
    get() {
      throw new Error("kit-probe: CSS unreadable");
    },
    configurable: true,
  };
  Object.defineProperty(globalThis, "CSS", unreadable);
  try {
    const names = Object.getOwnPropertyNames(globalThis).sort();
    const before = new Map(names.map((key) => [key, descriptor(key)]));
    await assert.rejects(mountDom(), /kit-probe: CSS unreadable/);
    assert.deepEqual(Object.getOwnPropertyNames(globalThis).sort(), names);
    for (const [key, was] of before)
      assert.deepEqual(descriptor(key), was, `global ${key} is put back`);
  } finally {
    delete globalThis.CSS;
  }
  assert.equal(globalThis.document, undefined);
  // Nothing is left open: a new document opens.
  await (await mountDom()).close();
});

test("rendering works in a builder-shaped tree, with the UI package's own tooltip provider", () => {
  const work = mkdtempSync(join(tmpdir(), "atlas-kit-render-tree-"));
  try {
    // The builder tree (scripts/tests/helpers/builder-tree.mjs: the tracked files the image's
    // `source` and `builder` stages copy), the render modules among them.
    const tree = join(work, "app");
    const files = builderTreeFiles();
    for (const file of [
      "test-kit/index.mjs",
      "test-kit/render.mjs",
      "test-kit/render/dom.mjs",
      "test-kit/render/providers.mjs",
    ])
      assert.ok(files.includes(file), `${file} is in the builder tree`);
    for (const file of files) {
      mkdirSync(dirname(join(tree, file)), { recursive: true });
      cpSync(join(root, file), join(tree, file));
    }
    symlinkSync(join(root, "node_modules"), join(tree, "node_modules"), "dir");
    const run = child(
      `
import { pathToFileURL } from "node:url";
const kit = await import(pathToFileURL(process.cwd() + "/test-kit/index.mjs").href);
const { createElement: h, useState } = kit;
function Count() { const [n] = useState(5); return h("b", null, "n" + n); }
const dom = await kit.mountDom({ editor: true });
const view = await dom.render(h(Count));
const mounted = view.container.innerHTML;
const markup = await kit.renderMarkup(h(Count));
await dom.close();
console.log(JSON.stringify({ markup, mounted, document: typeof globalThis.document }));
`,
      { cwd: tree, loader: false },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.json(), {
      markup: "<b>n5</b>",
      mounted: "<b>n5</b>",
      document: "undefined",
    });
    // The tooltip provider the kit resolves from the tree is the UI package's own (the UI
    // package itself needs the stylesheet loader).
    const provider = child(
      `
import { pathToFileURL } from "node:url";
const { loadProviders } = await import(pathToFileURL(process.cwd() + "/test-kit/render/providers.mjs").href);
const ui = await import("@elabs-ai/components-ui");
const { TooltipProvider } = await loadProviders();
console.log(JSON.stringify({ same: TooltipProvider === ui.TooltipProvider, named: typeof TooltipProvider }));
`,
      { cwd: tree },
    );
    assert.equal(provider.status, 0, provider.stderr);
    assert.deepEqual(provider.json(), { same: true, named: "function" });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
