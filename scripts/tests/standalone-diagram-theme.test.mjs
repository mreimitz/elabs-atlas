/**
 * DG-324 (owner decision H12, RS-27 concept §3.2): which theme a diagram or illustration draws
 * with outside a story. A figure printed in a document (the Pages view and the PDF) takes the
 * document design's theme; a standalone one takes its own `theme:`, else the tenant default, by
 * the shared resolver over the published themes only, and the canvas draws under it. Under the
 * corporate default nothing is added, so the default's pixels stay what they were.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/standalone-diagram-theme.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import YAML from "yaml";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import {
  createDesignIndex,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";
import { brandProperty } from "../../src/spec/theme-css.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "standalone-theme-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0standalone-theme-css" : null),
  load: (id) => (id === "\0standalone-theme-css" ? "export default '';" : null),
};
const load = async (file, plugins = [noCss]) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins,
    })
  ).module;

const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { resolveContentTheme, contentThemeKey } =
  await import("../../src/themes/content-root.mjs");

const EVENT = YAML.parse(
  readFileSync(`${root}tests/fixtures/design/event.theme.yaml`, "utf8"),
);
const ACCENT = { light: "#7B2D8E", dark: "#B784C6" };
const ACCENT_PROPERTY = brandProperty("brand", "accent");
const RECORDS = [
  {
    publicationId: "pub-corporate",
    createdAt: "2026-11-08T00:00:00Z",
    manifest: CORPORATE_THEME,
  },
  {
    publicationId: "pub-event",
    createdAt: "2026-11-08T00:00:01Z",
    manifest: EVENT,
  },
];
const eventEffective = resolveTheme(
  { kind: "diagram", data: { theme: "event" } },
  createDesignIndex({ themes: RECORDS }),
).effective;
const accentOf = (theme, scheme = "light") =>
  resolveContentTheme(theme)[scheme][ACCENT_PROPERTY];

// ── Print: a figure in a document takes the document design's theme ──────────

test("a figure printed in a document of an event design is drawn under event; under the default it carries no theme", async () => {
  const M = await load("scripts/tests/helpers/document-print-entry.ts", []);
  const PART = uuid(2401);
  const PART_REV = uuid(2402);
  const DIAGRAM = [
    'diagram: "1"',
    "title: Shop",
    "nodes:",
    "  - { id: api, title: Orders API, type: service }",
    "",
  ].join("\n");
  const text = [
    "---",
    "kind: solution-design",
    "title: Themed document",
    "---",
    "# Overview",
    "",
    `::diagram{ref=ws/${PART}}`,
    "",
  ].join("\n");
  const parts = new Map([
    [
      PART_REV,
      M.partContentOf({ yaml: DIAGRAM, files: new Map(), catalog: new Map() }),
    ],
  ]);
  const draw = (design) => {
    const requests = [];
    M.replacePartReader({
      peek: (p) => parts.get(p.revisionId),
      read: () => new Promise(() => undefined),
    });
    M.replaceFigureRenderer({
      render: () => new Promise(() => undefined),
      peek: (request) => {
        requests.push(request);
        return { url: "blob:figure", width: 320, height: 180 };
      },
      story: () => new Promise(() => undefined),
      peekStory: () => null,
      themeOf: () => "light",
      clear: () => undefined,
      size: () => 0,
    });
    try {
      const parsed = M.parseDocumentBody(text, M.documentBodyStart(text));
      const at = parsed.directives.findIndex((d) => d.name === "diagram");
      const html = renderToStaticMarkup(
        h(M.PrintView, {
          text,
          references: {
            view: "live",
            documentId: uuid(2403),
            revisionId: uuid(2404),
            publicationId: null,
            changedSinceApproval: 0,
            embeds: [
              {
                directive: at,
                name: "diagram",
                reference: `ws/${PART}`,
                status: "published",
                target: {
                  documentId: PART,
                  kind: "diagram",
                  title: "Shop",
                  revisionId: PART_REV,
                  publicationId: null,
                },
              },
            ],
          },
          images: { kind: "document" },
          cover: M.coverFields({
            frontMatter: null,
            name: "n",
            exportDate: new Date("2026-12-06T09:00:00Z"),
          }),
          audience: "internal",
          contents: [],
          ...(design ? { design } : {}),
        }),
      );
      return { html, requests };
    } finally {
      M.replacePartReader(null);
      M.replaceFigureRenderer(null);
    }
  };
  const design = {
    id: "plain",
    name: "event-paper",
    Cover: () => null,
    variables: {},
    contents: false,
    theme: eventEffective,
  };
  const themed = draw(design);
  assert.ok(themed.requests.length > 0, "the figure is asked for");
  for (const request of themed.requests) {
    assert.ok(request.contentTheme, "the figure request carries a theme");
    assert.equal(accentOf(request.contentTheme), ACCENT.light);
  }
  // The print root still carries the theme's properties itself, and no element was added.
  const tag = themed.html.match(
    /<div[^>]*data-slot="document-print"[^>]*>/,
  )?.[0];
  assert.match(tag ?? "", /data-atlas-theme="event"/);
  assert.equal(themed.html.includes('data-slot="content-theme"'), false);

  const plain = draw(null);
  assert.ok(plain.requests.length > 0);
  for (const request of plain.requests)
    assert.equal(request.contentTheme, undefined, "the default adds no theme");
});

// ── Standalone: its own theme:, else the tenant default, else base ───────────

/** A Design area holding `themes` (manifests), the default being `defaultName`. */
function fakeClient(themes, { defaultName = null, area = true } = {}) {
  const calls = { area: 0 };
  const docs = themes.map((manifest, index) => ({
    id: `doc-${manifest.theme}`,
    publicationId: `pub-${manifest.theme}`,
    createdAt: `2026-11-08T00:00:0${index}Z`,
    manifest,
  }));
  const fail = (status) =>
    Object.assign(new Error(`status ${status}`), {
      name: "ManagedApiError",
      status,
      code: status === 404 ? "not-found" : "forbidden",
    });
  return {
    calls,
    async getDesignArea() {
      calls.area += 1;
      if (area === "forbidden") throw fail(403);
      return {
        value: {
          children: { items: [{ id: "folder-themes", slot: "design-themes" }] },
          defaults: defaultName ? { theme: `doc-${defaultName}` } : {},
        },
      };
    },
    async listLibrary() {
      return { items: docs.map((doc) => ({ id: doc.id, kind: "theme" })) };
    },
    async getPublishedDocument(id) {
      const doc = docs.find((one) => one.id === id);
      return {
        document: { id },
        publication: { id: doc.publicationId, createdAt: doc.createdAt },
        snapshot: { root: { yaml: YAML.stringify(doc.manifest) } },
      };
    },
    async listPublications() {
      return { items: [] };
    },
    async getPublicationSnapshot() {
      throw new Error("not asked");
    },
  };
}

const standalone = await load(
  "scripts/tests/helpers/standalone-theme-entry.ts",
);
/** The shared loader from the same graph (the runner is closed once the import returns). */
const resolver = standalone.loadDiagramTheme;

test("a standalone diagram naming a published theme draws under it, in both schemes", async () => {
  const client = fakeClient([CORPORATE_THEME, EVENT], {
    defaultName: CORPORATE_THEME.theme,
  });
  const theme = await standalone.loadStandaloneTheme(client, "event", resolver);
  assert.equal(accentOf(theme, "light"), ACCENT.light);
  assert.equal(accentOf(theme, "dark"), ACCENT.dark);
  assert.equal(
    accentOf(theme),
    accentOf(eventEffective),
    "the same values a story under event paints",
  );
  // Kept: a second read asks the server nothing.
  await standalone.loadStandaloneTheme(client, "event", resolver);
  assert.equal(client.calls.area, 1);
});

test("without a name it takes the tenant default; a default of corporate, or a name that is no theme, adds nothing", async () => {
  const eventDefault = fakeClient([CORPORATE_THEME, EVENT], {
    defaultName: "event",
  });
  assert.equal(
    accentOf(
      await standalone.loadStandaloneTheme(eventDefault, null, resolver),
    ),
    ACCENT.light,
  );
  const corporateDefault = fakeClient([CORPORATE_THEME, EVENT], {
    defaultName: CORPORATE_THEME.theme,
  });
  assert.equal(
    contentThemeKey(
      await standalone.loadStandaloneTheme(corporateDefault, "", resolver),
    ),
    "",
  );
  // A vendor's brand family under `theme:` is no published theme: base, the corporate default.
  assert.equal(
    contentThemeKey(
      await standalone.loadStandaloneTheme(
        corporateDefault,
        "vendor-family",
        resolver,
      ),
    ),
    "",
  );
});

test("a reader the Design area refuses draws the default, and a document not hosted reads nothing", async () => {
  const refused = fakeClient([CORPORATE_THEME, EVENT], { area: "forbidden" });
  assert.equal(
    await standalone.loadStandaloneTheme(refused, "event", resolver),
    null,
  );
  // A failed read is not kept.
  await standalone.loadStandaloneTheme(refused, "event", resolver);
  assert.equal(refused.calls.area, 2);
  // Nightly 2026-12-18: a second caller while the read is still under way shares it, and the
  // refusal draws the default for that caller too (it rejected, unhandled, after the page left).
  const shared = fakeClient([CORPORATE_THEME, EVENT], { area: "forbidden" });
  assert.deepEqual(
    await Promise.all([
      standalone.loadStandaloneTheme(shared, "event", resolver),
      standalone.loadStandaloneTheme(shared, "event", resolver),
    ]),
    [null, null],
  );
  assert.equal(shared.calls.area, 1);
  let asked = false;
  const none = await standalone.standaloneThemeFor(
    "share/link",
    "event",
    () => {
      asked = true;
      return fakeClient([EVENT]);
    },
  );
  assert.equal(none, null);
  assert.equal(asked, false);
  const hosted = await standalone.standaloneThemeFor(
    `atlas:managed:${uuid(2405)}`,
    "event",
    () => fakeClient([CORPORATE_THEME, EVENT]),
    resolver,
  );
  assert.equal(accentOf(hosted), ACCENT.light);
});

test("the canvas scope paints a hosted diagram's own theme and adds nothing under the default", async (t) => {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const store = standalone;
  const diagrams = standalone;
  standalone.replaceStandaloneThemeResolver(resolver);
  t.after(() => standalone.replaceStandaloneThemeResolver(null));
  const scoped = async (text, client) => {
    store.configureManaged({ client });
    diagrams.diagramActions.load(text, `atlas:managed:${uuid(2406)}`);
    const host = document.createElement("div");
    document.body.append(host);
    const app = createRoot(host);
    await act(async () => {
      app.render(
        h(
          standalone.StandaloneThemeScope,
          null,
          h("p", { "data-slot": "drawn" }, "drawn"),
        ),
      );
    });
    // The read settles in a few microtasks.
    for (let i = 0; i < 20; i += 1)
      await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    const scope = host.querySelector('[data-slot="content-theme"]');
    const out = {
      name: scope?.getAttribute("data-atlas-theme") ?? null,
      accent: scope?.style.getPropertyValue(ACCENT_PROPERTY) ?? null,
      drawn: Boolean(host.querySelector('[data-slot="drawn"]')),
    };
    await act(async () => app.unmount());
    host.remove();
    return out;
  };
  const named = await scoped(
    'diagram: "1"\ntheme: event\ntitle: Alone\nnodes:\n  - { id: a, type: service }\n',
    fakeClient([CORPORATE_THEME, EVENT], {
      defaultName: CORPORATE_THEME.theme,
    }),
  );
  assert.equal(named.name, "event");
  assert.equal(named.accent.toUpperCase(), ACCENT.light);
  assert.ok(named.drawn);
  const plain = await scoped(
    'diagram: "1"\ntitle: Alone\nnodes:\n  - { id: a, type: service }\n',
    fakeClient([CORPORATE_THEME, EVENT], {
      defaultName: CORPORATE_THEME.theme,
    }),
  );
  assert.equal(plain.name, null, "the corporate default adds no element");
  assert.ok(plain.drawn);
});

test("a hosted diagram's canvas waits for its theme and never draws the default look first", async (t) => {
  // DG-550: the walk saw a themed diagram's first paint in the default look (its pills drawn).
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  standalone.replaceStandaloneThemeResolver((...args) =>
    gate.then(() => resolver(...args)),
  );
  t.after(() => standalone.replaceStandaloneThemeResolver(null));
  standalone.configureManaged({
    client: fakeClient([CORPORATE_THEME, EVENT], {
      defaultName: CORPORATE_THEME.theme,
    }),
  });
  standalone.diagramActions.load(
    'diagram: "1"\ntheme: event\ntitle: Waits\nnodes:\n  - { id: a, type: service }\n',
    `atlas:managed:${uuid(2407)}`,
  );
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  t.after(async () => {
    await act(async () => app.unmount());
    host.remove();
  });
  await act(async () => {
    app.render(
      h(
        standalone.StandaloneThemeScope,
        null,
        h("p", { "data-slot": "drawn" }, "drawn"),
      ),
    );
  });
  for (let i = 0; i < 5; i += 1)
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.equal(host.querySelector('[data-slot="drawn"]'), null);
  assert.ok(host.querySelector('[data-slot="standalone-theme-pending"]'));
  open();
  for (let i = 0; i < 20; i += 1)
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.ok(host.querySelector('[data-slot="drawn"]'));
  const scope = host.querySelector('[data-slot="content-theme"]');
  assert.equal(scope?.getAttribute("data-atlas-theme"), "event");
});

// ── DG-608 (reviewer N5): a theme draft's Published samples ───────────────────

test("a theme draft's Published samples read the version they are labelled with, an older one included", async () => {
  // Event is published at 1.1.0 now, in another accent; 1.0.0 is the publication before it.
  const NEWER_ACCENT = { light: "#1F6F43", dark: "#6CC28F" };
  const newer = {
    ...EVENT,
    version: "1.1.0",
    brand: { ...EVENT.brand, accent: NEWER_ACCENT },
  };
  const client = fakeClient([CORPORATE_THEME, newer], {
    defaultName: CORPORATE_THEME.theme,
  });
  const asked = [];
  client.listPublications = async (documentId) => {
    asked.push(documentId);
    return {
      items: [
        { id: "pub-event" },
        { id: "pub-event-1.0.0", createdAt: "2026-11-01T00:00:00Z" },
      ],
    };
  };
  client.getPublicationSnapshot = async (id) => {
    assert.equal(id, "pub-event-1.0.0");
    return {
      publication: { id, createdAt: "2026-11-01T00:00:00Z" },
      snapshot: { root: { yaml: YAML.stringify(EVENT) } },
    };
  };
  const read = standalone.loadThemeVersion;
  const older = await standalone.loadPublishedThemeVersion(
    client,
    "event",
    "1.0.0",
    read,
  );
  assert.equal(accentOf(older, "light"), ACCENT.light);
  assert.equal(accentOf(older, "dark"), ACCENT.dark);
  assert.deepEqual(asked, ["doc-event"]);
  const current = await standalone.loadPublishedThemeVersion(
    client,
    "event",
    "1.1.0",
    read,
  );
  assert.equal(accentOf(current, "light"), NEWER_ACCENT.light);
  assert.deepEqual(
    asked,
    ["doc-event"],
    "the current version reads no history",
  );
  // Kept per version: asking again reads nothing.
  await standalone.loadPublishedThemeVersion(client, "event", "1.0.0", read);
  assert.equal(client.calls.area, 2);

  // A read that fails draws no Published picture, and is not kept (N4).
  const refused = fakeClient([CORPORATE_THEME, EVENT], { area: "forbidden" });
  assert.equal(
    await standalone.loadPublishedThemeVersion(refused, "event", "1.0.0", read),
    null,
  );

  // The samples panel reads that version, never the theme published now.
  const panel = readFileSync(
    `${root}src/reviews/theme-samples-panel.tsx`,
    "utf8",
  );
  assert.match(
    panel,
    /loadPublishedThemeVersion\(\s*managedClient\(\),\s*themeName,\s*publishedVersion,?\s*\)/,
  );
  assert.doesNotMatch(panel, /loadStandaloneTheme\(/);
});
