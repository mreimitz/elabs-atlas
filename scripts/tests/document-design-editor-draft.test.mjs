/**
 * DG-328 (critic round 2): the document design editor on a draft's page, mounted and re-drawn as
 * its text changes (the same mount, as when the person switches from Source back to the Form).
 * A text that still parses but names no document design (`design: [x]`) is refused in words,
 * though the editor keeps drawing what it read last; with Source already open, that note offers
 * no button to open it. The page itself: the walk's `documentDesignEditorWalk`.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { stringify } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
// Every DOM interface React and Radix reach for, without replacing what Node already has.
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const data = await load("design-data.tsx");
const shared = await load("design-shared.tsx");
const overview = await load("design-overview.tsx");
const source = await load("design-source.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);
const { WHITEPAPER_DOCUMENT_DESIGN } =
  await import("../../src/themes/corporate/document-designs.mjs");
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const value = {
  ...data.FIXTURE_DESIGN_DATA,
  createDraft: undefined,
  conflictBy: undefined,
  documentDesigns: [
    {
      name: "whitepaper",
      label: "Whitepaper",
      version: "1.0.0",
      theme: "corporate",
      isDefault: false,
      versions: [],
      settings: source.documentSettingsOf(WHITEPAPER_DOCUMENT_DESIGN),
      look: source.documentLookOf(WHITEPAPER_DOCUMENT_DESIGN),
    },
  ],
};
const VALID = stringify(WHITEPAPER_DOCUMENT_DESIGN);

/** The editor on a draft's page, as the page draws it, with `draft` over a View-mode draft. */
const screen = (draft) =>
  h(
    data.DesignDataProvider,
    { value },
    h(
      shared.DesignViewProvider,
      {
        value: {
          state: "filled",
          navigate: () => {},
          phone: false,
          canEdit: false,
          embedded: true,
        },
      },
      h(
        TooltipProvider,
        null,
        h(overview.DocumentDesignEditor, {
          name: "Whitepaper (draft)",
          draft: {
            apply: () => {},
            status: "saved",
            editable: false,
            mayEdit: true,
            reveal: () => {},
            inSource: false,
            ...draft,
          },
        }),
      ),
    ),
  );

function mount(draft) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(screen(draft)));
  return {
    host,
    draw: (next) => act(() => reactRoot.render(screen(next))),
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}

test("an open Form whose text comes to name no document design says so", () => {
  const page = mount({ text: VALID });
  try {
    assert.ok(page.host.querySelector('[data-zone-row="cover-art"]'));
    assert.equal(page.host.querySelector("[data-refusal]"), null);
    // Parses as YAML, names no design: the editor keeps what it read last, and refuses.
    page.draw({ text: "design: [x]\n" });
    const note = page.host.querySelector('[data-refusal="invalid"]');
    assert.ok(note, "no refusal note for a draft that names no design");
    assert.ok(page.host.querySelector('[data-zone-row="cover-art"]'));
    // Back to a text that reads: the note goes.
    page.draw({ text: VALID });
    assert.equal(page.host.querySelector("[data-refusal]"), null);
  } finally {
    page.unmount();
  }
});

test("with Source already open, the note offers no button to open it", () => {
  const page = mount({ text: VALID });
  try {
    page.draw({ text: "design: [x]\n" });
    const note = () => page.host.querySelector('[data-refusal="invalid"]');
    assert.ok(note()?.querySelector("[data-open-source]"));
    page.draw({ text: "design: [x]\n", inSource: true });
    assert.ok(note());
    assert.equal(note().querySelector("[data-open-source]"), null);
  } finally {
    page.unmount();
  }
});

test("the sample cover draws a draft's own inverse logo, as the document does (review G3)", async () => {
  // The draft's cover logo zone shows the inverse logo, and the draft sets its own.
  const manifest = JSON.parse(JSON.stringify(WHITEPAPER_DOCUMENT_DESIGN));
  manifest.zones["cover-logo"].content = { logo: "inverse" };
  manifest.overrides = { logos: { inverse: "own-dark" } };
  const page = mount({ text: stringify(manifest) });
  const logo = () =>
    page.host.querySelector(
      '[data-document-page="cover"] [data-document-zone="cover-logo"] img',
    );
  try {
    assert.ok(
      page.host.querySelector('[data-document-zone="cover-logo"]'),
      "the sample cover draws the logo zone",
    );
    assert.equal(logo()?.getAttribute("src"), "/icons/design/own-dark.svg");
    // The print path reads the same logo from the same manifest (zones.ts `coverLogoSetting`).
    const zones = await server.ssrLoadModule(
      "/src/managed/document-export/designs/zones.ts",
    );
    assert.deepEqual(zones.coverLogoSetting(manifest), {
      role: "inverse",
      rect: null,
      override: "own-dark",
    });
    // Once the text no longer sets it, the sample cover no longer draws it.
    delete manifest.overrides;
    page.draw({ text: stringify(manifest) });
    assert.notEqual(logo()?.getAttribute("src"), "/icons/design/own-dark.svg");
  } finally {
    page.unmount();
  }
});

/** The read view of a published document design, as a reader sees it (no draft). */
function readView(name, designs) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() =>
    reactRoot.render(
      h(
        data.DesignDataProvider,
        { value: { ...value, documentDesigns: designs } },
        h(
          shared.DesignViewProvider,
          {
            value: {
              state: "filled",
              navigate: () => {},
              phone: false,
              canEdit: false,
              embedded: false,
            },
          },
          h(TooltipProvider, null, h(overview.DocumentDesignEditor, { name })),
        ),
      ),
    ),
  );
  return {
    host,
    unmount() {
      act(() => reactRoot.unmount());
      host.remove();
    },
  };
}

test("the read view states whether the design draws a contents page (DG-328)", () => {
  const whitepaper = value.documentDesigns[0];
  const withContents = {
    ...whitepaper,
    name: "with-contents",
    look: { ...whitepaper.look, contents: true },
  };
  const designs = [whitepaper, withContents];
  for (const [name, expected] of [
    ["whitepaper", "Off"],
    ["with-contents", "On"],
  ]) {
    const page = readView(name, designs);
    try {
      const fact = page.host.querySelector('[data-fact="contents"]');
      assert.ok(fact, `${name}: no contents page fact`);
      const spans = [...fact.querySelectorAll("span")].map(
        (s) => s.textContent,
      );
      assert.deepEqual(spans, [
        "Contents pageSet in Source",
        "Contents page",
        "Set in Source",
        expected,
      ]);
    } finally {
      page.unmount();
    }
  }
});

test("a draft states the contents page of its text too (DG-328)", () => {
  const manifest = JSON.parse(JSON.stringify(WHITEPAPER_DOCUMENT_DESIGN));
  manifest.contents = true;
  const page = mount({ text: stringify(manifest) });
  try {
    const fact = page.host.querySelector('[data-fact="contents"]');
    assert.ok(fact);
    assert.match(fact.textContent, /Contents page\s*Set in Source\s*On/);
  } finally {
    page.unmount();
  }
});
