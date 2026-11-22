/**
 * DG-377 (RS-33 contract 4 sections 1 and 4): the archetypes as the page wires them. The live
 * preview in the Web presentation carries the chosen archetype on its container (the `reader`
 * key, the directory blocks of the text and of the texts its includes draw, the kind), draws the
 * hub blocks of the page and of each included text, applies M1 to an include right under a
 * heading and M2 in a hub, and leaves a dropped heading out of the outline while its id stays in
 * the page. Every other view (the live preview outside the Web presentation, the Pages view's
 * contents) draws as before. Static rendering with a fake part reader in the same module graph
 * (`helpers/web-archetypes-wiring-entry.ts`): no browser, no server. Rendered pixels are the
 * browser walk's.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const SHIM = "/@web-archetypes-wiring-react-shim";
const plugins = [
  {
    name: "web-archetypes-wiring-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const M = (
  await runnerImport(
    `${root}scripts/tests/helpers/web-archetypes-wiring-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      plugins,
    },
  )
).module;
M.setManagedRoutes(true);
const PATH = M.managedPath(uuid(3771));
const fixture = (name) =>
  readFileSync(
    `${root}tests/fixtures/document-reader/archetypes/${name}`,
    "utf8",
  );
const expected = JSON.parse(fixture("include-headings.expected.json"));
const HUB_FIXTURE = fixture("include-headings.md");
const HOST = uuid(3772);
const HOST_REV = uuid(3773);
const ws = (n) =>
  `ws/00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

/** The fixture's two included documents, resolved and published, each with a part to read. */
const INCLUDES = Object.entries(expected.includes).map(
  ([ref, { title, text }], i) => ({
    ref,
    title,
    text,
    documentId: ref.slice("ws/".length),
    revisionId: uuid(3780 + i),
    publicationId: uuid(3790 + i),
  }),
);

/** The resolver's answer for every `ws/` include of `text`. */
function references(text) {
  const parsed = M.parseDocumentBody(text, M.documentBodyStart(text));
  const embeds = [];
  parsed.directives.forEach((directive, index) => {
    const ref = directive.attributes.ref;
    const include = INCLUDES.find((one) => one.ref === ref);
    if (directive.name !== "include" || !include) return;
    embeds.push({
      directive: index,
      name: directive.name,
      reference: ref,
      status: "published",
      target: {
        documentId: include.documentId,
        kind: "doc",
        title: include.title,
        revisionId: include.revisionId,
        publicationId: include.publicationId,
      },
      embeds: [],
    });
  });
  return {
    view: "live",
    documentId: HOST,
    revisionId: HOST_REV,
    publicationId: null,
    changedSinceApproval: 0,
    embeds,
  };
}

const key = (p) =>
  p.publicationId ? `p:${p.publicationId}` : `r:${p.revisionId}`;
const PARTS = new Map(
  INCLUDES.map((one) => [
    `p:${one.publicationId}`,
    M.partContentOf({ yaml: one.text, files: new Map(), catalog: new Map() }),
  ]),
);
/** Every included part in memory; a read never settles. */
const reader = {
  peek: (p) => PARTS.get(key(p)),
  read: () => new Promise(() => undefined),
};
const renderer = {
  render: () => new Promise(() => undefined),
  peek: () => null,
  story: () => new Promise(() => undefined),
  peekStory: () => null,
  themeOf: () => "light",
  clear: () => undefined,
  size: () => 0,
};

/** The live preview of `text` (Web presentation unless `web` is false), parsed. */
function preview(text, { web = true, resolved = true } = {}) {
  M.markdownTextActions.load(text, PATH);
  M.replacePartReader(reader);
  M.replaceFigureRenderer(renderer);
  let html;
  try {
    const live = h(
      M.PreviewReferencesContext.Provider,
      {
        value: {
          references: resolved ? references(text) : null,
          header: null,
          scope: null,
        },
      },
      h(M.LivePreview),
    );
    html = renderToStaticMarkup(
      h(
        M.ThemeProvider,
        { themes: M.appThemes, defaultTheme: M.LIGHT_THEME, storageKey: "t" },
        web
          ? h(M.WebPresentationContext.Provider, { value: true }, live)
          : live,
      ),
    );
  } finally {
    M.replacePartReader(null);
    M.replaceFigureRenderer(null);
  }
  return new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
}

const pane = (doc) =>
  doc.querySelector('section[data-slot="markdown-preview"]');
/** The headings the page's text draws, in order (not the masthead's, not the outline's). */
const drawnHeadings = (doc) =>
  Array.from(
    pane(doc).querySelectorAll(
      '[data-slot="documentation-prose"] :is(h1, h2, h3, h4, h5, h6)',
    ),
  )
    .filter((el) => !el.closest('[data-slot="atlas-web-hero"]'))
    .map((el) => ({
      text: el.textContent.trim(),
      element: el.tagName.toLowerCase(),
    }));
const railTitles = (doc) =>
  Array.from(
    doc.querySelectorAll('[data-slot="web-outline-rail"] [data-part="title"]'),
  ).map((el) => el.textContent.trim());

const directoryList = (from) =>
  [
    `- [Intro](${ws(from)}) - what it is`,
    `- [Guide](${ws(from + 1)}) - how to start`,
  ].join("\n");

test("the Web container carries the archetype the page is drawn as; no other view carries one", () => {
  // The front matter's reader names it.
  assert.equal(
    pane(preview(HUB_FIXTURE)).getAttribute("data-archetype"),
    "hub",
  );
  // By kind: a solution design is a reference, a document without a kind an article.
  const reference =
    "---\nkind: solution-design\ntitle: Payments\n---\n# Context {#context}\n\nWords.\n";
  assert.equal(
    pane(preview(reference)).getAttribute("data-archetype"),
    "reference",
  );
  const article = "# Context {#context}\n\nWords.\n";
  assert.equal(
    pane(preview(article)).getAttribute("data-archetype"),
    "article",
  );
  // Three directory blocks make a hub, the included texts' counted: one here and one in each of
  // the two includes the fixture's resolver reads.
  const counted = HUB_FIXTURE.replace("reader: hub\n", "")
    .replace("kind: research\n", "")
    .replace(
      "# Chapters {#chapters}\n",
      `# Chapters {#chapters}\n\n${directoryList(20)}\n`,
    );
  assert.equal(pane(preview(counted)).getAttribute("data-archetype"), "hub");
  assert.equal(
    pane(preview(counted, { resolved: false })).getAttribute("data-archetype"),
    "article",
    "an include not read counts nothing",
  );
  // Outside the Web presentation: no archetype, no hub blocks, the page as before.
  for (const text of [HUB_FIXTURE, reference, article]) {
    const plain = pane(preview(text, { web: false }));
    assert.equal(plain.hasAttribute("data-archetype"), false);
    assert.equal(plain.hasAttribute("data-presentation"), false);
    assert.equal(plain.querySelector('[data-slot="atlas-directory"]'), null);
    assert.equal(
      plain.querySelector('[data-slot="atlas-dropped-heading"]'),
      null,
    );
  }
});

test("include heading rules M1 and M2 as the page draws include-headings.md", () => {
  const doc = preview(HUB_FIXTURE);
  assert.deepEqual(drawnHeadings(doc), expected.drawn);
  // Each included document's directory is drawn as directory rows, its label heading as an anchor.
  const passages = pane(doc).querySelectorAll('[data-slot="document-include"]');
  assert.equal(passages.length, 2);
  for (const passage of passages) {
    assert.ok(
      passage.querySelector('[data-slot="atlas-directory"]'),
      "rows in the include",
    );
    const dropped = passage.querySelector(
      '[data-slot="atlas-dropped-heading"]',
    );
    assert.equal(dropped?.getAttribute("data-words"), "Files");
  }
  // Outside a hub M2 does not apply, M1 does: a reference draws the included labels.
  const reference = HUB_FIXTURE.replace("reader: hub\n", "reader: reference\n");
  const asReference = preview(reference);
  assert.equal(pane(asReference).getAttribute("data-archetype"), "reference");
  assert.deepEqual(
    drawnHeadings(asReference).map((d) => d.text),
    expected.today.filter((words) => words !== "Architecture index"),
  );
  // Every other view draws every heading, as today.
  assert.deepEqual(
    drawnHeadings(preview(HUB_FIXTURE, { web: false })).map((d) => d.text),
    expected.today,
  );
});

test("a heading the hub drops keeps its id in the page and leaves the outline and the menu", () => {
  const text = [
    "---",
    "title: Start",
    "reader: hub",
    "---",
    "# Start {#start}",
    "",
    "Words.",
    "",
    "# Files {#files}",
    "",
    directoryList(30),
    "",
    "# Guides {#guides}",
    "",
    "More words.",
    "",
  ].join("\n");
  const doc = preview(text, { resolved: false });
  const anchor = doc.getElementById("files");
  assert.ok(anchor, "the dropped heading's id is in the page");
  assert.equal(anchor.getAttribute("data-slot"), "atlas-dropped-heading");
  assert.ok(!drawnHeadings(doc).some((d) => d.text === "Files"));
  assert.deepEqual(railTitles(doc), ["Start", "Guides"]);
  // The menu model the rail and the Contents sheet share.
  const menu = M.deriveWebMenu(text, () => null, "", "hub");
  const titles = M.outlineOf(menu).flatMap((c) => [
    c.title,
    ...c.sections.map((s) => s.title),
  ]);
  assert.deepEqual(titles, ["Start", "Guides"]);
  assert.ok(menu.hiddenIds.includes("files"));
  // Without the archetype (the Pages view's contents) and in a reference it stays.
  for (const archetype of [null, "reference"]) {
    const kept = M.outlineOf(M.deriveWebMenu(text, () => null, "", archetype));
    assert.deepEqual(
      kept.flatMap((c) => [c.title, ...c.sections.map((s) => s.title)]),
      ["Start", "Files", "Guides"],
      String(archetype),
    );
  }
  // An included document's dropped label leaves its include's sections too.
  const fixtureDoc = preview(HUB_FIXTURE);
  assert.ok(
    !railTitles(fixtureDoc).includes("Files"),
    railTitles(fixtureDoc).join(", "),
  );
  const resolve = ({ offset }) => {
    const ref = HUB_FIXTURE.slice(offset).match(/ref=(ws\/[^}\s]+)/)[1];
    const one = INCLUDES.find((i) => i.ref === ref);
    return { title: one.title, text: one.text };
  };
  const sections = (archetype) =>
    M.deriveWebMenu(HUB_FIXTURE, resolve, "", archetype)
      .groups.filter((g) => g.include !== undefined)
      .map((g) => g.sections.map((s) => s.title));
  assert.deepEqual(sections("hub"), [[], []]);
  assert.deepEqual(sections(null), [["Files"], ["Files"]]);
});

/** The fixture's includes as the menu reads them, by the ref of the directive at `offset`. */
const resolveIncludes =
  (text) =>
  ({ offset }) => {
    const ref = text.slice(offset).match(/ref=(ws\/[^}\s]+)/)[1];
    const one = INCLUDES.find((i) => i.ref === ref);
    return { title: one.title, text: one.text };
  };
const flatTitles = (outline) =>
  outline.flatMap((c) => [c.title, ...c.sections.map((s) => s.title)]);

test("an include right under a heading is one chapter, named by that heading (M1)", () => {
  const reference = HUB_FIXTURE.replace("reader: hub\n", "reader: reference\n");
  const today = M.deriveWebMenu(
    HUB_FIXTURE,
    resolveIncludes(HUB_FIXTURE),
    "",
    null,
  );
  const todayInclude = today.groups.find((g) => g.include === 0);
  for (const [archetype, text, listed] of [
    ["hub", HUB_FIXTURE, ["Architecture", "Authentication", "Auth index"]],
    [
      "reference",
      reference,
      ["Architecture", "Files", "Authentication", "Auth index", "Files"],
    ],
  ]) {
    // The rail as the page draws it (statically: before the includes' texts are read).
    const rail = railTitles(preview(text));
    assert.ok(!rail.includes("Architecture index"), rail.join(", "));
    assert.equal(rail.filter((t) => t === "Architecture").length, 1);
    const menu = M.deriveWebMenu(text, resolveIncludes(text), "", archetype);
    const outline = M.outlineOf(menu);
    assert.deepEqual(flatTitles(outline), listed, archetype);
    const named = outline.filter((c) => c.title === "Architecture");
    assert.equal(named.length, 1, archetype);
    assert.equal(named[0].id, "architecture");
    assert.equal(named[0].include, 0);
    assert.equal(named[0].host, true);
    const group = menu.groups[named[0].group];
    assert.equal(group.host.offset, text.indexOf("## Architecture"));
    assert.equal(group.host.id, "architecture");
    assert.equal(
      group.offset,
      text.indexOf("::include"),
      "the include keeps its directive",
    );
    // Its sections are the included document's, with the targets they had.
    assert.deepEqual(
      group.sections,
      archetype === "hub" ? [] : todayInclude.sections,
      archetype,
    );
    // The chapter's stop goes to the host heading the page draws.
    const box = pane(preview(text));
    const stops = M.stopsOf(menu);
    const target = M.targetOf(box, menu, stops[outline[0].stop]);
    assert.equal(target?.textContent.trim(), "Architecture", archetype);
    assert.match(target.tagName, /^H[1-6]$/);
    // The include with a paragraph before it keeps its own title.
    assert.ok(outline.some((c) => c.title === "Auth index" && !c.host));
  }
  // Without an archetype (the Pages view's contents) the menu is as before.
  assert.deepEqual(flatTitles(M.outlineOf(today)), [
    "Architecture",
    "Architecture index",
    "Files",
    "Authentication",
    "Auth index",
    "Files",
  ]);
  assert.ok(today.groups.every((g) => g.host === undefined));
  assert.equal(todayInclude.title, "Architecture index");
  assert.equal(todayInclude.id, null);
});

test("an include under a heading with heading=true keeps its own chapter", () => {
  const text = HUB_FIXTURE.replace(
    "::include{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a}",
    "::include{ref=ws/0f3c1a2b-0000-4000-8000-00000000000a heading=true}",
  );
  assert.notEqual(text, HUB_FIXTURE);
  assert.ok(
    drawnHeadings(preview(text)).some((d) => d.text === "Architecture index"),
  );
  const menu = M.deriveWebMenu(text, resolveIncludes(text), "", "hub");
  assert.deepEqual(flatTitles(M.outlineOf(menu)), [
    "Architecture",
    "Architecture index",
    "Authentication",
    "Auth index",
  ]);
  assert.ok(menu.groups.every((g) => g.host === undefined));
});

/**
 * DG-377 M1: an included document whose body opens with its title (DG-185's opener), read like
 * the fixture's, beside a second one whose opener has other words.
 */
const SOURCE_T = {
  ref: "ws/00000000-0000-4000-8000-000000003777",
  title: "Source T",
  text: "# Source T {#source-t}\n\nIntro words.\n\n## First\n\nA.\n\n## Second\n\nB.\n",
};
const SOURCE_U = {
  ref: "ws/00000000-0000-4000-8000-000000003778",
  title: "Source U",
  text: "# Another opener\n\nIntro words.\n\n## First\n\nA.\n",
};
for (const [i, one] of [SOURCE_T, SOURCE_U].entries()) {
  const include = {
    ...one,
    documentId: one.ref.slice("ws/".length),
    revisionId: uuid(3800 + i),
    publicationId: uuid(3810 + i),
  };
  INCLUDES.push(include);
  PARTS.set(
    `p:${include.publicationId}`,
    M.partContentOf({ yaml: one.text, files: new Map(), catalog: new Map() }),
  );
}
/** A reference document of `body` lines. */
const hostOf = (...body) =>
  ["---", "title: Host", "reader: reference", "---", ...body, ""].join("\n");
const drawnText = (text, options) =>
  drawnHeadings(preview(text, options)).map((d) => `${d.element} ${d.text}`);
/** The Web outline of `text` as chapter and section words, and the words each stop lands on. */
function webOutline(text) {
  const menu = M.deriveWebMenu(text, resolveIncludes(text), "", "reference");
  const outline = M.outlineOf(menu);
  const box = pane(preview(text));
  const stops = M.stopsOf(menu);
  const landed = outline.flatMap((c) =>
    [c, ...c.sections].map(
      (one) =>
        M.targetOf(box, menu, stops[one.stop])?.textContent.trim() ?? null,
    ),
  );
  return {
    listed: outline.map((c) => [c.title, c.sections.map((one) => one.title)]),
    landed,
  };
}

test("M1 in the Web view: an opener that is the included document's title is not drawn, one of other words stays; the body stands one level under the host heading", () => {
  for (const attributes of ["", ' title="Renamed"']) {
    const text = hostOf(
      "# Host {#host}",
      "",
      "## Whole {#whole}",
      "",
      `::include{ref=${SOURCE_T.ref}${attributes}}`,
    );
    // The title is the masthead's h1 (DG-375), "## Whole" an h3, and the "##" sections, at
    // under + 1 ("###"), h4.
    assert.deepEqual(
      drawnText(text),
      ["h3 Whole", "h4 First", "h4 Second"],
      attributes,
    );
    // The outline lists only what is drawn, and each entry lands on it.
    assert.deepEqual(
      webOutline(text),
      {
        listed: [["Whole", ["First", "Second"]]],
        landed: ["Whole", "First", "Second"],
      },
      attributes,
    );
    // The Pages view draws it as before: the title (or the opener in its place), sections below.
    assert.deepEqual(
      drawnText(text, { web: false }),
      attributes
        ? [
            "h3 Host",
            "h4 Whole",
            "h5 Renamed",
            "h6 Source T",
            "h6 First",
            "h6 Second",
          ]
        : ["h3 Host", "h4 Whole", "h5 Source T", "h6 First", "h6 Second"],
      attributes,
    );
  }
  // An opener of other words stays, an ordinary chapter one level under the host heading.
  const other = hostOf(
    "# Host {#host}",
    "",
    "## Whole {#whole}",
    "",
    `::include{ref=${SOURCE_U.ref}}`,
  );
  assert.deepEqual(drawnText(other), [
    "h3 Whole",
    "h4 Another opener",
    "h5 First",
  ]);
});

test("M1 in the Web view: heading=true keeps the title; heading=false away from a heading draws as before; heading=false under one reads as M1", () => {
  const placed = (attributes, between = []) =>
    hostOf(
      "# Host {#host}",
      "",
      "## Whole {#whole}",
      "",
      ...between,
      `::include{ref=${SOURCE_T.ref}${attributes}}`,
    );
  // heading=true: DG-185's title (the opener in its place), the sections one level under it.
  assert.deepEqual(drawnText(placed(" heading=true")), [
    "h3 Whole",
    "h4 Source T",
    "h5 First",
    "h5 Second",
  ]);
  // heading=false with a paragraph between (no M1): no title, the opener an ordinary heading.
  assert.deepEqual(drawnText(placed(" heading=false", ["Words.", ""])), [
    "h3 Whole",
    "h4 Source T",
    "h5 First",
    "h5 Second",
  ]);
  // heading=false right under the heading: what M1 gives there, the host heading names it.
  assert.deepEqual(drawnText(placed(" heading=false")), [
    "h3 Whole",
    "h4 First",
    "h4 Second",
  ]);
  assert.deepEqual(webOutline(placed(" heading=false")), {
    listed: [["Whole", ["First", "Second"]]],
    landed: ["Whole", "First", "Second"],
  });
  // The Pages view: as before for each.
  for (const [attributes, between, drawn] of [
    [" heading=true", [], ["h5 Source T", "h6 First", "h6 Second"]],
    [" heading=false", [], ["h5 Source T", "h6 First", "h6 Second"]],
    [
      " heading=false",
      ["Words.", ""],
      ["h5 Source T", "h6 First", "h6 Second"],
    ],
  ])
    assert.deepEqual(
      drawnText(placed(attributes, between), { web: false }),
      ["h3 Host", "h4 Whole", ...drawn],
      attributes,
    );
});

const ARCH = "ws/0f3c1a2b-0000-4000-8000-00000000000a";
const AUTH = "ws/9ab1aaaa-0000-4000-8000-00000000000b";
/** A minimal document beside the fixture, reading its includes, with `reader`. */
const doc = (reader, ...body) =>
  ["---", "title: Doc", `reader: ${reader}`, "---", ...body, ""].join("\n");
const outlineFor = (text, archetype) =>
  M.outlineOf(M.deriveWebMenu(text, resolveIncludes(text), "", archetype));

test("an include right under a section heading leaves that section in its place (M1)", () => {
  for (const archetype of ["reference", "hub"]) {
    const text = doc(
      archetype,
      "# Doc {#doc}",
      "",
      "## Overview {#overview}",
      "",
      "Words.",
      "",
      "### Details {#details}",
      `::include{ref=${ARCH}}`,
      "",
      "### After {#after}",
      "",
      "More words.",
    );
    const drawn = drawnHeadings(preview(text)).map((d) => d.text);
    assert.ok(!drawn.includes("Architecture index"), drawn.join(", "));
    const menu = M.deriveWebMenu(text, resolveIncludes(text), "", archetype);
    const outline = M.outlineOf(menu);
    // The include's own chapter is drawn two levels under the chapter: deeper than the menu lists.
    assert.deepEqual(
      outline.map((c) => [c.title, c.sections.map((s) => s.title)]),
      [["Overview", ["Details", "After"]]],
      archetype,
    );
    const [overview] = outline;
    assert.equal(overview.id, "overview");
    assert.equal(overview.include, undefined, "Edit this section edits it");
    const details = menu.groups[0].sections[0];
    assert.equal(details.id, "details");
    assert.equal(details.offset, text.indexOf("### Details"));
    const target = M.targetOf(
      pane(preview(text)),
      menu,
      M.stopsOf(menu)[overview.sections[0].stop],
    );
    assert.equal(target?.textContent.trim(), "Details");
  }
  // Without an archetype the include keeps its title chapter, as before.
  const text = doc(
    "reference",
    "# Doc {#doc}",
    "",
    "## Overview {#overview}",
    "",
    "### Details {#details}",
    `::include{ref=${ARCH}}`,
  );
  assert.deepEqual(flatTitles(outlineFor(text, null)), [
    "Overview",
    "Details",
    "Architecture index",
    "Files",
  ]);
});

test("an include whose title the Web page does not draw lists no title in the outline", () => {
  const cases = [
    {
      why: "right under the document's title: its chapters are chapters",
      body: [
        "# Doc {#doc}",
        `::include{ref=${ARCH}}`,
        "",
        "## Later {#later}",
        "",
        "Words.",
      ],
      listed: ["Files", "Later"],
      found: "Files",
    },
    {
      why: "right under a heading too deep for the menu",
      body: [
        "# Doc {#doc}",
        "",
        "## Overview {#overview}",
        "",
        "Words.",
        "",
        "#### Deep {#deep}",
        `::include{ref=${ARCH}}`,
      ],
      listed: ["Overview"],
    },
    {
      why: "under a hidden heading",
      body: [
        "# Doc {#doc}",
        "",
        "## Overview {#overview}",
        "",
        "Words.",
        "",
        "## Hidden {#hidden}",
        "::menu{hide=true}",
        "",
        `::include{ref=${ARCH} heading=false}`,
      ],
      listed: ["Overview"],
    },
    {
      why: "a written heading=false right under a chapter heading: named by it",
      body: [
        "# Doc {#doc}",
        "",
        "## Architecture {#architecture}",
        `::include{ref=${ARCH} heading=false}`,
      ],
      listed: ["Architecture", "Files"],
    },
    {
      why: "a written heading=false after a paragraph: its chapters are the chapter's sections",
      body: [
        "# Doc {#doc}",
        "",
        "## Authentication {#authentication}",
        "",
        "How callers prove who they are.",
        "",
        `::include{ref=${AUTH} heading=false}`,
      ],
      listed: ["Authentication", "Files"],
      found: "Files",
    },
  ];
  for (const { why, body, listed, found } of cases) {
    const text = doc("reference", ...body);
    const drawn = drawnHeadings(preview(text)).map((d) => d.text);
    for (const title of ["Architecture index", "Auth index"])
      assert.ok(!drawn.includes(title), `${why}: drawn ${drawn.join(", ")}`);
    const menu = M.deriveWebMenu(text, resolveIncludes(text), "", "reference");
    const titles = flatTitles(M.outlineOf(menu));
    assert.deepEqual(titles, listed, why);
    if (found) {
      // The included heading's stop goes to that heading, inside its include.
      const stops = M.stopsOf(menu);
      const at = stops.findIndex((s) => s.entry.title === found);
      const target = M.targetOf(pane(preview(text)), menu, stops[at]);
      assert.match(target?.tagName ?? "", /^H[1-6]$/, why);
      assert.equal(target.textContent.trim(), found, why);
      assert.ok(target.closest('[data-slot="document-include"]'), why);
    }
    // Without an archetype (the Pages view's contents) the title chapter stays.
    const today = flatTitles(outlineFor(text, null));
    assert.ok(
      today.includes("Architecture index") || today.includes("Auth index"),
      `${why}: ${today.join(", ")}`,
    );
  }
});

test("a ::menu line between a heading and an include draws nothing, so M1 still applies", () => {
  for (const archetype of ["reference", "hub", "article"]) {
    const text = doc(
      archetype,
      "# Doc {#doc}",
      "",
      "## Architecture {#architecture}",
      '::menu{title="Arch"}',
      "",
      `::include{ref=${ARCH}}`,
    );
    const drawn = drawnHeadings(preview(text)).map((d) => d.text);
    assert.ok(drawn.includes("Architecture"), drawn.join(", "));
    assert.ok(!drawn.includes("Architecture index"), drawn.join(", "));
    const menu = M.deriveWebMenu(text, resolveIncludes(text), "", archetype);
    const outline = M.outlineOf(menu);
    assert.deepEqual(
      outline.map((c) => c.title),
      ["Arch"],
      archetype,
    );
    assert.equal(outline[0].host, true, archetype);
    assert.equal(menu.groups[0].host.offset, text.indexOf("## Architecture"));
  }
});

test("a host section after an untitled include is listed under the include's last chapter", () => {
  const text = doc(
    "reference",
    "# Doc {#doc}",
    `::include{ref=${ARCH}}`,
    "",
    "### Later {#later}",
    "",
    "Words.",
  );
  const drawn = drawnHeadings(preview(text)).map((d) => d.text);
  assert.ok(!drawn.includes("Architecture index"), drawn.join(", "));
  assert.ok(drawn.includes("Later"), drawn.join(", "));
  const menu = M.deriveWebMenu(text, resolveIncludes(text), "", "reference");
  const outline = M.outlineOf(menu);
  assert.deepEqual(
    outline.map((c) => [c.title, c.sections.map((s) => s.title)]),
    [["Files", ["Later"]]],
  );
  const later = menu.groups[0].sections[0];
  assert.equal(later.id, "later");
  assert.equal(later.offset, text.indexOf("### Later"));
  // Its stop goes to the host's own heading, not into the include.
  const target = M.targetOf(
    pane(preview(text)),
    menu,
    M.stopsOf(menu)[outline[0].sections[0].stop],
  );
  assert.match(target?.tagName ?? "", /^H[1-6]$/);
  assert.equal(target.textContent.trim(), "Later");
  assert.equal(target.closest('[data-slot="document-include"]'), null);
});

test("an untitled include's chapters are never sections of an earlier include's chapter", () => {
  const text = doc(
    "reference",
    "# Doc {#doc}",
    "",
    "## Overview {#overview}",
    "",
    "Words.",
    "",
    `::include{ref=${ARCH}}`,
    "",
    `::include{ref=${AUTH} heading=false}`,
  );
  const drawn = drawnHeadings(preview(text)).map((d) => d.text);
  assert.ok(drawn.includes("Architecture index"), drawn.join(", "));
  assert.ok(!drawn.includes("Auth index"), drawn.join(", "));
  const menu = M.deriveWebMenu(text, resolveIncludes(text), "", "reference");
  const auth = text.indexOf(`::include{ref=${AUTH}`);
  // The second include's chapters are drawn under Overview, after the first include: Overview's
  // group is not the last listed, so they are no section of the first include's chapter.
  const titled = menu.groups.find((g) => g.include === 0);
  assert.equal(titled.title, "Architecture index");
  assert.ok(
    titled.sections.every((s) => s.within !== auth),
    JSON.stringify(titled.sections),
  );
  assert.deepEqual(
    M.outlineOf(menu).map((c) => [c.title, c.sections.map((s) => s.title)]),
    [
      ["Overview", []],
      ["Architecture index", ["Files"]],
    ],
  );
});

test("a heading the hub drops still ends a hidden heading's scope: only its own entry leaves", () => {
  const text = doc(
    "hub",
    "# Doc {#doc}",
    "",
    "## Overview {#overview}",
    "",
    "Words.",
    "",
    "## Secret {#secret}",
    "::menu{hide=true}",
    "",
    "Hidden words.",
    "",
    ":::band",
    "## Files {#files}",
    "",
    directoryList(40),
    ":::",
    "",
    "### Details {#details}",
    "",
    "More words.",
  );
  const ids = (archetype) =>
    M.outlineOf(M.deriveWebMenu(text, () => null, "", archetype)).flatMap(
      (c) => [c.id, ...c.sections.map((s) => s.id)],
    );
  const hub = M.deriveWebMenu(text, () => null, "", "hub");
  assert.ok(hub.hiddenIds.includes("files"), hub.hiddenIds.join(", "));
  assert.ok(hub.hiddenIds.includes("secret"), hub.hiddenIds.join(", "));
  assert.deepEqual(ids("reference"), ["overview", "files", "details"]);
  // The hub leaves out the label it does not draw, and nothing else.
  assert.deepEqual(
    ids("hub"),
    ids("reference").filter((id) => id !== "files"),
  );
  assert.ok(!hub.hiddenIds.includes("details"), hub.hiddenIds.join(", "));
});

test("the app stylesheet loads the archetype styles after the bands'", () => {
  const app = readFileSync(`${root}src/index.css`, "utf8");
  const bands = app.indexOf('@import "./managed/document-web/web-bands.css";');
  const own = app.indexOf(
    '@import "./managed/document-web/web-archetypes.css";',
  );
  assert.ok(
    bands !== -1 && own > bands,
    "web-archetypes.css is imported after web-bands.css",
  );
});
