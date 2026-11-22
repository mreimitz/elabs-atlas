/**
 * DG-379 (RS-33 contract 3 §4, decision D9): "changed since your last visit" in the Web reader.
 * The line under the masthead ("N sections changed since you read this on (date)", its link to
 * the first change, the date written like the masthead's other dates), the outline's dots
 * against `tests/fixtures/document-reader/outline/outline.expected.json` (`changed`), the page's
 * read of the server's answer (the version shown as the page loaded it; nothing on a failure)
 * and the client and guard of `getDocumentChangedSinceVisit`. Nothing to show draws no element.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = `${root}tests/fixtures/document-reader/outline/`;
const TEXT = readFileSync(`${fixtures}outline.md`, "utf8");
const EXPECTED = JSON.parse(
  readFileSync(`${fixtures}outline.expected.json`, "utf8"),
);

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of [
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "CustomEvent",
  "KeyboardEvent",
  "MutationObserver",
  "getComputedStyle",
])
  globalThis[name] = window[name];
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const { createElement: h, act } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { createRoot } = await import("react-dom/client");
const {
  since,
  deriveWebMenu,
  outlineOf,
  outlineState,
  stopsOf,
  railFoot,
  OutlineRail,
  TrustStrip,
  DocumentationMarkdown,
  readerWebLayoutExtension,
  bodyExtensionsOf,
  guards,
  createManagedClient,
  WebSectionMenu,
} = await load("scripts/tests/helpers/since-visit-entry.ts");
const {
  SINCE_VISIT_LABELS,
  SinceVisitContext,
  SinceVisitNotice,
  changedChapters,
  sinceVisitLine,
  sinceVisitOf,
  sinceVisitShown,
  useChangedSinceVisit,
} = since;

const DOC = "11111111-1111-4111-8111-111111111111";
const REV = "22222222-2222-4222-8222-222222222222";
const OLD = "33333333-3333-4333-8333-333333333333";
const PUB = "44444444-4444-4444-8444-444444444444";
const ENDED = "2026-11-03T09:15:00.000Z";
const href = (id) => `#section-${id}`;
const answer = (changed, previous = { revisionId: OLD, endedAt: ENDED }) => ({
  documentId: DOC,
  revisionId: REV,
  previous,
  changed,
});
const menuOf = (text) => deriveWebMenu(text, () => null, "");
const ids = (menu, groups) =>
  menu.groups
    .map((group, index) => (groups.has(index) ? group.id : null))
    .filter((id) => id !== null);
const fixed = (value) => ({ ...value, locale: "en-GB", timeZone: "UTC" });

// ── The dots ─────────────────────────────────────────────────────────────────────────────

test("the dots are outline.expected.json's `changed`: one per chapter however many of its sections changed", () => {
  const menu = menuOf(TEXT);
  const dots = changedChapters(menu, TEXT, EXPECTED.changed.input);
  assert.deepEqual(ids(menu, dots), EXPECTED.changed.dots);
  assert.equal(dots.size, EXPECTED.changed.dots.length);
  assert.equal(changedChapters(menu, TEXT, []).size, 0, "nothing changed");
});

test("a changed heading the outline does not list marks the chapter it stands in, as the reading position does", () => {
  const menu = menuOf(TEXT);
  const unlisted = EXPECTED.states.find(
    (state) => state.name === "reading a heading the outline does not list",
  );
  assert.ok(unlisted, "the fixture's state");
  assert.deepEqual(ids(menu, changedChapters(menu, TEXT, [unlisted.current])), [
    unlisted.open,
  ]);
  // Every heading the outline does not list belongs to a chapter.
  for (const { id } of EXPECTED.notListed)
    assert.equal(changedChapters(menu, TEXT, [id]).size, 1, id);
  // A heading before the first chapter, and an id the text does not hold, mark none.
  const before = `---\ntitle: T\n---\n\n#### Before {#before}\n\nWords.\n\n${TEXT.split("---\n")[2]}`;
  assert.equal(changedChapters(menuOf(before), before, ["before"]).size, 0);
  assert.equal(
    changedChapters(menuOf(before), before, ["before", "detail"]).size,
    1,
    "the text's own chapters still mark",
  );
  assert.equal(changedChapters(menu, TEXT, ["nowhere"]).size, 0);
});

test("the rail draws one dot per changed chapter with its words, and none without a change", () => {
  const menu = menuOf(TEXT);
  const dots = changedChapters(menu, TEXT, EXPECTED.changed.input);
  const outline = outlineOf(menu).map((chapter) =>
    dots.has(chapter.group) ? { ...chapter, changed: true } : chapter,
  );
  const rail = (chapters) =>
    new JSDOM(
      `<!doctype html><body>${renderToStaticMarkup(
        h(OutlineRail, {
          outline: chapters,
          state: outlineState(stopsOf(menu), -1),
          progress: 0,
          foot: railFoot(1000, 0).text,
          figures: [],
          onGo: () => {},
          onFigure: () => {},
          onEdit: null,
          picking: () => false,
        }),
      )}</body>`,
    ).window.document;
  const drawn = rail(outline);
  const stops = stopsOf(menu);
  const marked = [...drawn.querySelectorAll("[data-changed]")].map((dot) => {
    const stop = dot.closest('[data-slot="web-outline-entry"]').dataset.stop;
    return menu.groups[stops[Number(stop)].group].id;
  });
  assert.deepEqual(marked, EXPECTED.changed.dots);
  for (const dot of drawn.querySelectorAll("[data-changed]")) {
    assert.equal(
      dot.closest('[data-slot="web-outline-entry"]').dataset.kind,
      "chapter",
    );
    // Not colour alone: the dot's words are in the entry's accessible name.
    assert.equal(dot.textContent, SINCE_VISIT_LABELS.dot);
    assert.equal(
      dot.querySelector('[aria-hidden="true"]').textContent,
      "",
      "the shape itself is hidden",
    );
  }
  assert.equal(
    rail(outlineOf(menu)).querySelectorAll("[data-changed]").length,
    0,
  );
});

test("below 1040 px the Contents sheet marks the same chapters, and none without a change", async () => {
  const sheet = async (value) => {
    const pane = document.createElement("section");
    pane.setAttribute("data-slot", "markdown-preview");
    pane.setAttribute("data-presentation", "web");
    document.body.replaceChildren(pane);
    const app = createRoot(pane);
    await act(async () =>
      app.render(
        h(
          SinceVisitContext.Provider,
          { value },
          h(WebSectionMenu, { text: TEXT, references: null, name: "" }),
        ),
      ),
    );
    const open = pane.querySelector('[data-slot="web-section-menu-open"]');
    await act(async () => {
      open.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const chapters = [
      ...document.querySelectorAll(
        '[data-slot="web-section-menu-tree-chapter"]',
      ),
    ];
    const marked = chapters
      .map((row, index) => (row.querySelector("[data-changed]") ? index : -1))
      .filter((index) => index >= 0);
    const rail = [...pane.querySelectorAll("[data-changed]")].filter((dot) =>
      dot.closest('[data-slot="web-outline-rail"]'),
    ).length;
    await act(async () => app.unmount());
    return { chapters: chapters.length, marked, rail };
  };
  const menu = menuOf(TEXT);
  const changed = sinceVisitOf(answer(EXPECTED.changed.input), href);
  const shown = await sheet(changed);
  assert.equal(shown.chapters, menu.groups.length, "the sheet is open");
  assert.deepEqual(
    shown.marked.map((index) => menu.groups[index].id),
    EXPECTED.changed.dots,
  );
  assert.equal(shown.rail, EXPECTED.changed.dots.length, "and the rail");
  const none = await sheet(null);
  assert.equal(none.chapters, menu.groups.length);
  assert.deepEqual(none.marked, []);
  assert.equal(none.rail, 0);
});

// ── The line ─────────────────────────────────────────────────────────────────────────────

test("the line: singular and plural, the date written like the masthead's updated date", () => {
  const one = sinceVisitLine(fixed(sinceVisitOf(answer(["anatomy"]), href)));
  const two = sinceVisitLine(
    fixed(sinceVisitOf(answer(["introducing", "anatomy"]), href)),
  );
  assert.equal(one.count, "1 section changed");
  assert.equal(two.count, "2 sections changed");
  // The masthead's own date of the same moment, as its trust strip writes it.
  const strip = new JSDOM(
    renderToStaticMarkup(
      h(TrustStrip, {
        facts: fixed({ updatedAt: ENDED }),
        frontMatter: null,
        words: 10,
      }),
    ),
  ).window.document;
  const updated = strip.querySelector('[data-field="updated"]').textContent;
  const date = updated.replace(/^Updated /, "");
  assert.notEqual(date, updated, "the strip writes Updated (date)");
  assert.equal(one.since, `since you read this on ${date}`);
  assert.equal(two.since, one.since);
});

test("nothing is shown without a previous view or without a changed section", () => {
  assert.equal(sinceVisitOf(answer([], null), href), null);
  assert.equal(sinceVisitOf(answer(["anatomy"], null), href), null);
  assert.equal(sinceVisitOf(answer([]), href), null);
  assert.equal(sinceVisitOf(null, href), null);
  assert.equal(sinceVisitLine(null), null);
  assert.deepEqual(sinceVisitOf(answer(["introducing", "anatomy"]), href), {
    changed: ["introducing", "anatomy"],
    endedAt: ENDED,
    href: href("introducing"),
  });
});

/** The fixture drawn as the Web view draws it, with the page's answer `value`. */
const drawnMasthead = (value) =>
  new JSDOM(
    `<!doctype html><body>${renderToStaticMarkup(
      h(
        SinceVisitContext.Provider,
        { value },
        h(DocumentationMarkdown, {
          text: TEXT,
          variant: "document",
          extensions: [
            ...bodyExtensionsOf(TEXT, null, { images: null }),
            readerWebLayoutExtension(TEXT, { name: "" }, null),
          ],
        }),
      ),
    )}</body>`,
  ).window.document;

test("the masthead draws the line under its trust strip, with a link to the first change in document order", () => {
  const value = fixed(sinceVisitOf(answer(["introducing", "anatomy"]), href));
  const page = drawnMasthead(value);
  const masthead = page.querySelector(
    '[data-slot="atlas-web-hero"][data-variant="masthead"]',
  );
  assert.ok(masthead, "the masthead");
  const line = masthead.querySelector('[data-part="since"]');
  assert.ok(line, "the line");
  const strip = masthead.querySelector('[data-part="strip"]');
  assert.equal(
    strip.nextElementSibling,
    line,
    "right under the trust strip, inside the masthead",
  );
  const { count, since: when } = sinceVisitLine(value);
  assert.equal(line.querySelector("strong").textContent, count);
  assert.ok(line.textContent.includes(when));
  const link = line.querySelector("a");
  assert.equal(link.getAttribute("href"), href("introducing"));
  assert.equal(link.textContent, SINCE_VISIT_LABELS.first);
  assert.equal(page.querySelectorAll('[data-part="since"]').length, 1);
});

test("nothing to show draws no line and keeps no room for it", () => {
  for (const value of [null, sinceVisitOf(answer([], null), href)]) {
    const page = drawnMasthead(value);
    assert.ok(page.querySelector('[data-variant="masthead"]'));
    assert.equal(page.querySelectorAll('[data-part="since"]').length, 0);
  }
  assert.equal(renderToStaticMarkup(h(SinceVisitNotice)), "");
});

// ── The page's read ──────────────────────────────────────────────────────────────────────

/** The hook mounted with `props`; `seen()` is its latest value. */
async function mountRead(props) {
  const box = document.createElement("div");
  document.body.replaceChildren(box);
  let value;
  function Probe(p) {
    value = useChangedSinceVisit(p.documentId, p.shown, p.read, href);
    return null;
  }
  const app = createRoot(box);
  await act(async () => app.render(h(Probe, props)));
  return {
    seen: () => value,
    rerender: (next) => act(async () => app.render(h(Probe, next))),
    unmount: () => act(async () => app.unmount()),
  };
}
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

test("the page asks once per version shown, as it loaded it, and reads the answer", async () => {
  const calls = [];
  const read = async (documentId, shown) => {
    calls.push([documentId, shown]);
    return answer("publicationId" in shown ? ["anatomy"] : []);
  };
  const shown = { publicationId: PUB };
  const run = await mountRead({ documentId: DOC, shown, read });
  await flush();
  assert.deepEqual(run.seen(), {
    changed: ["anatomy"],
    endedAt: ENDED,
    href: href("anatomy"),
  });
  await run.rerender({ documentId: DOC, shown: { ...shown }, read });
  await flush();
  assert.equal(calls.length, 1, "the same version is not asked again");
  await run.rerender({ documentId: DOC, shown: { revisionId: REV }, read });
  await flush();
  assert.deepEqual(calls, [
    [DOC, { publicationId: PUB }],
    [DOC, { revisionId: REV }],
  ]);
  assert.equal(run.seen(), null, "the head's answer says nothing");
  await run.unmount();
});

test("a failed read, no document and no version shown all show nothing", async () => {
  const failing = await mountRead({
    documentId: DOC,
    shown: { revisionId: REV },
    read: async () => {
      throw new Error("offline");
    },
  });
  await flush();
  assert.equal(failing.seen(), null);
  await failing.unmount();
  let asked = 0;
  const read = async () => {
    asked++;
    return answer(["anatomy"]);
  };
  for (const props of [
    { documentId: null, shown: { revisionId: REV }, read },
    { documentId: DOC, shown: null, read },
  ]) {
    const run = await mountRead(props);
    await flush();
    assert.equal(run.seen(), null);
    await run.unmount();
  }
  assert.equal(asked, 0);
});

// DG-379 review: only the Web reader of a document asks (owner rule: Web presentation only).
const PUB2 = "55555555-5555-4555-8555-555555555555";
const REV2 = "66666666-6666-4666-8666-666666666666";
const webDoc = {
  view: "web",
  kind: "doc",
  parts: false,
  editing: false,
  publicationId: PUB,
  revisionId: REV,
};

test("only the Web reader of a document asks: not Pages, Source or the editor, a project's or product's page, a bundle", () => {
  for (const [what, change] of [
    ["the Pages view", { view: "paged" }],
    ["the Source view or the editor", { editing: true }],
    ["a project's page", { kind: "project" }],
    ["a product's page", { kind: "product" }],
    ["a picture", { kind: "image" }],
    ["a story template", { kind: "story-template" }],
    ["a story", { kind: "story" }],
    ["a research bundle", { parts: true }],
    ["no document yet", { kind: undefined }],
  ])
    assert.equal(sinceVisitShown({ ...webDoc, ...change }), null, what);
  assert.deepEqual(sinceVisitShown(webDoc), { publicationId: PUB });
  assert.deepEqual(sinceVisitShown({ ...webDoc, publicationId: null }), {
    revisionId: REV,
  });
});

test("a page that is not the Web reader makes no call; the Web view of a document makes exactly one", async () => {
  const calls = [];
  const read = async (documentId, shown) => {
    calls.push([documentId, shown]);
    return answer(["anatomy"]);
  };
  const props = (change) => ({
    documentId: DOC,
    shown: sinceVisitShown({ ...webDoc, ...change }),
    read,
  });
  const run = await mountRead(props({ view: "paged" }));
  for (const change of [
    { editing: true },
    { kind: "project" },
    { kind: "product" },
    { parts: true },
  ]) {
    await run.rerender(props(change));
    await flush();
  }
  assert.equal(
    calls.length,
    0,
    "Pages, Source, project and product ask nothing",
  );
  assert.equal(run.seen(), null);
  await run.rerender(props({}));
  await flush();
  assert.deepEqual(calls, [[DOC, { publicationId: PUB }]]);
  assert.deepEqual(run.seen()?.changed, ["anatomy"]);
  // To Pages and back: nothing drawn there, nothing asked again.
  await run.rerender(props({ view: "paged" }));
  await flush();
  assert.equal(run.seen(), null);
  await run.rerender(props({}));
  await flush();
  assert.equal(calls.length, 1, "the Web view of a document asks exactly once");
  assert.deepEqual(run.seen()?.changed, ["anatomy"]);
  await run.unmount();
});

test("a newer head of the same draft keeps the answer until its own comes; another publication drops it at once", async () => {
  const pending = [];
  const read = (documentId, shown) =>
    new Promise((resolve) => pending.push({ shown, resolve }));
  const settle = async (changed) => {
    pending.shift().resolve(answer(changed));
    await flush();
  };
  // The draft, autosaved: REV, then REV2.
  const draft = await mountRead({
    documentId: DOC,
    shown: { revisionId: REV },
    read,
  });
  await settle(["anatomy"]);
  assert.deepEqual(draft.seen()?.changed, ["anatomy"]);
  await draft.rerender({ documentId: DOC, shown: { revisionId: REV2 }, read });
  await flush();
  assert.deepEqual(
    draft.seen()?.changed,
    ["anatomy"],
    "an autosave does not make the line blink",
  );
  await settle(["catalog"]);
  assert.deepEqual(draft.seen()?.changed, ["catalog"]);
  await draft.unmount();
  pending.length = 0;
  // A reader's publication, then a newer one.
  const reader = await mountRead({
    documentId: DOC,
    shown: { publicationId: PUB },
    read,
  });
  await settle(["anatomy"]);
  assert.deepEqual(reader.seen()?.changed, ["anatomy"]);
  await reader.rerender({
    documentId: DOC,
    shown: { publicationId: PUB2 },
    read,
  });
  await flush();
  assert.equal(
    reader.seen(),
    null,
    "the old publication's sections are not marked on the new one",
  );
  await settle(["catalog"]);
  assert.deepEqual(reader.seen()?.changed, ["catalog"]);
  await reader.unmount();
});

// ── The client and its guard ─────────────────────────────────────────────────────────────

const respond = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("getDocumentChangedSinceVisit names the version shown and parses the answer", async () => {
  const calls = [];
  const client = createManagedClient(async (input) => {
    calls.push(String(input));
    return respond(200, answer(["introducing", "anatomy"]));
  });
  const read = await client.getDocumentChangedSinceVisit(DOC, {
    publicationId: PUB,
  });
  assert.deepEqual(read.changed, ["introducing", "anatomy"]);
  assert.equal(read.previous.endedAt, ENDED);
  await client.getDocumentChangedSinceVisit(DOC, { revisionId: REV });
  assert.deepEqual(calls, [
    `/api/v1/documents/${DOC}/changed-since-visit?publicationId=${PUB}`,
    `/api/v1/documents/${DOC}/changed-since-visit?revisionId=${REV}`,
  ]);
});

test("the guard takes the contract's shape and nothing else", () => {
  const good = answer(["introducing"]);
  assert.deepEqual(guards.parseDocumentChangedSinceVisit(good), good);
  assert.deepEqual(
    guards.parseDocumentChangedSinceVisit(answer([], null)),
    answer([], null),
  );
  for (const bad of [
    { ...good, extra: 1 },
    { ...good, changed: ["Not An Id"] },
    { ...good, changed: ["a", "a"] },
    { ...good, previous: { revisionId: OLD } },
    { ...good, previous: { revisionId: OLD, endedAt: ENDED, own: true } },
    { documentId: DOC, revisionId: REV, previous: null },
  ])
    assert.throws(() => guards.parseDocumentChangedSinceVisit(bad));
});
