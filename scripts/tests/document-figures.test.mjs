/**
 * DG-138 step 2: document figures. The renderer core (key, bounded cache, one layout at a time,
 * lazy start) runs with injected load and draw; the figure components render statically through
 * the document preview's Markdown extension, with a fake renderer installed in the same module
 * graph (`helpers/document-figures-entry.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-figures-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const A = uuid(101);
const C = uuid(103);
const D = uuid(104);
const refA = `ws/${A}`;
const part = { documentId: A, revisionId: C, publicationId: D };
const request = (extra = {}) => ({ part, lens: "technical", ...extra });
const CLEAN = {
  background: false,
  dots: false,
  titleCard: false,
  legend: false,
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 1));
async function until(condition) {
  for (let i = 0; i < 500 && !condition(); i++) await settle();
  assert.ok(condition(), "condition never held");
}

/** Injected work that records what ran; `hold` makes every draw wait for its release. */
function fakeDeps({ hold = false, limit } = {}) {
  const log = {
    loads: 0,
    draws: [],
    revoked: [],
    urls: 0,
    active: 0,
    maxActive: 0,
    release: [],
  };
  const deps = {
    load: async (p) => {
      log.loads += 1;
      return { yaml: `title: ${p.revisionId}`, files: {}, catalog: {} };
    },
    draw: async (_source, req, signal) => {
      log.active += 1;
      log.maxActive = Math.max(log.maxActive, log.active);
      log.draws.push({ req, signal });
      try {
        if (hold)
          await new Promise((resolve, reject) => {
            signal.addEventListener("abort", () =>
              reject(new DOMException("cancelled", "AbortError")),
            );
            log.release.push(resolve);
          });
        else await settle();
        return { svg: "<svg data-secret='inline'/>", width: 400, height: 200 };
      } finally {
        log.active -= 1;
      }
    },
    theme: () => "light",
    createUrl: () => `blob:fake-${++log.urls}`,
    revokeUrl: (url) => log.revoked.push(url),
    ...(limit ? { limit } : {}),
  };
  return { deps, log };
}

test("key: publication or revision, lens, step, audience and theme each make a different figure", () => {
  const base = M.figureKey(request(), "light");
  assert.equal(base, `p:${D}|technical||internal|light|light`);
  assert.equal(
    M.figureKey(
      { ...request(), part: { ...part, publicationId: null } },
      "light",
    ),
    `r:${C}|technical||internal|light|light`,
  );
  const others = [
    M.figureKey(request(), "dark"),
    M.figureKey(request({ lens: "visual" }), "light"),
    M.figureKey(request({ step: "st-abc" }), "light"),
    M.figureKey(request({ audience: "customer" }), "light"),
    M.figureKey(request({ theme: "dark" }), "light"),
  ];
  assert.equal(new Set([base, ...others]).size, 5);
  // Step 5: the visual lens is its own figure of the same part.
  assert.equal(others[1], `p:${D}|visual||internal|light|light`);
  // A request's own theme wins over the page's.
  assert.equal(others[4], others[0]);
  assert.equal(M.FIGURE_CACHE_LIMIT, 48);
});

test("cache: a cached request renders nothing and returns the same figure", async () => {
  const { deps, log } = fakeDeps();
  const renderer = M.createFigureRenderer(deps);
  const first = await renderer.render(request());
  const again = await renderer.render(request());
  assert.deepEqual(first, { url: "blob:fake-1", width: 400, height: 200 });
  assert.equal(again, first);
  assert.equal(renderer.peek(request()), first);
  assert.equal(log.loads, 1);
  assert.equal(log.draws.length, 1);
  // A different theme is a different figure.
  await renderer.render(request({ theme: "dark" }));
  assert.equal(log.draws.length, 2);
});

test("cache: bounded, least recently used evicted and its object URL revoked", async () => {
  const { deps, log } = fakeDeps({ limit: 2 });
  const renderer = M.createFigureRenderer(deps);
  const at = (n) =>
    request({
      part: { documentId: A, revisionId: uuid(200 + n), publicationId: null },
    });
  const one = await renderer.render(at(1));
  const two = await renderer.render(at(2));
  renderer.peek(at(1)); // 1 is now the most recently used
  await renderer.render(at(3));
  assert.equal(renderer.size(), 2);
  assert.deepEqual(log.revoked, [two.url]);
  assert.equal(renderer.peek(at(2)), undefined);
  assert.equal(renderer.peek(at(1)), one);
  renderer.clear();
  assert.equal(renderer.size(), 0);
  assert.deepEqual(log.revoked.sort(), [
    "blob:fake-1",
    "blob:fake-2",
    "blob:fake-3",
  ]);
});

test("cache: a figure still shown keeps its object URL when evicted, until its last holder releases it (GitHub #20)", async () => {
  const { deps, log } = fakeDeps({ limit: 1 });
  const renderer = M.createFigureRenderer(deps);
  const at = (n) =>
    request({
      part: { documentId: A, revisionId: uuid(300 + n), publicationId: null },
    });
  const one = await renderer.render(at(1));
  const releaseEditor = renderer.hold(one);
  const releaseDialog = renderer.hold(one);
  const two = await renderer.render(at(2));
  // Evicted from memory, but two pictures still show it: the URL stays readable.
  assert.equal(renderer.peek(at(1)), undefined);
  assert.deepEqual(log.revoked, []);
  releaseEditor();
  releaseEditor(); // a second release of the same hold counts once
  assert.deepEqual(log.revoked, []);
  releaseDialog();
  assert.deepEqual(log.revoked, [one.url]);
  // A held figure the cache still keeps is revoked by the cache as before, once released.
  const releaseTwo = renderer.hold(two);
  renderer.clear();
  assert.deepEqual(log.revoked, [one.url]);
  releaseTwo();
  assert.deepEqual(log.revoked, [one.url, two.url]);
});

test("queue: one off-screen layout at a time; one render per key in flight", async () => {
  const { deps, log } = fakeDeps();
  const renderer = M.createFigureRenderer(deps);
  const at = (n) =>
    request({
      part: { documentId: A, revisionId: uuid(300 + n), publicationId: null },
    });
  const figures = await Promise.all([
    renderer.render(at(1)),
    renderer.render(at(2)),
    renderer.render(at(3)),
    renderer.render(at(1)),
  ]);
  assert.equal(log.draws.length, 3);
  assert.equal(log.maxActive, 1);
  assert.equal(figures[3], figures[0]);

  const queue = M.createSerialQueue();
  const order = [];
  const task = (name) => async () => {
    order.push(`start ${name}`);
    assert.equal(queue.busy(), true);
    await settle();
    order.push(`end ${name}`);
  };
  const never = new AbortController();
  const skipped = new AbortController();
  const runs = [
    queue.run(task("a"), never.signal),
    queue.run(task("b"), skipped.signal),
    queue.run(task("c"), never.signal),
  ];
  assert.equal(queue.waiting(), 2);
  skipped.abort();
  await Promise.allSettled(runs);
  assert.deepEqual(order, ["start a", "end a", "start c", "end c"]);
  await assert.rejects(runs[1], { name: "AbortError" });
});

test("cancel: a render stops only when every requester left; a later requester starts afresh", async () => {
  const { deps, log } = fakeDeps({ hold: true });
  const renderer = M.createFigureRenderer(deps);
  const first = new AbortController();
  const second = new AbortController();
  const a = renderer.render(request(), first.signal);
  const b = renderer.render(request(), second.signal);
  await until(() => log.draws.length === 1);
  first.abort();
  await assert.rejects(a, { name: "AbortError" });
  assert.equal(log.draws[0].signal.aborted, false);
  second.abort();
  await assert.rejects(b, { name: "AbortError" });
  assert.equal(log.draws[0].signal.aborted, true);
  // Asked again before the cancelled render has wound down: a new render, not the dying one.
  const c = renderer.render(request());
  await until(() => log.draws.length === 2);
  log.release[1]();
  assert.deepEqual(await c, { url: "blob:fake-1", width: 400, height: 200 });
  // Step 4: the part the first render fetched stays in memory, so the new render reuses it.
  assert.equal(log.loads, 1);
});

/** Waits up to `ms` for `condition`; returns whether it held. */
async function within(ms, condition) {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await settle();
  return condition();
}

const revisionPart = (n) => ({
  documentId: A,
  revisionId: uuid(n),
  publicationId: null,
});

test("fail fast: an empty diagram is refused before anything is mounted and frees the queue at once", async () => {
  const mounted = [];
  const hadDocument = "document" in globalThis;
  const savedDocument = globalThis.document;
  globalThis.document = {
    createElement: (tag) => {
      mounted.push(tag);
      throw new Error("an off-screen stage was mounted");
    },
  };
  try {
    const started = [];
    const { deps } = fakeDeps();
    const renderer = M.createFigureRenderer({
      ...deps,
      load: async (p) => ({
        yaml:
          p.revisionId === uuid(320)
            ? "diagram: 1\ntitle: Empty\n"
            : "diagram: 1\ntitle: Next\n",
        files: {},
        catalog: {},
      }),
      draw: async (source, req, signal) => {
        if (source.yaml === "diagram: 1\ntitle: Empty\n")
          return M.drawFigure(source, req, signal);
        started.push(Date.now());
        return { svg: "<svg/>", width: 1, height: 1 };
      },
    });
    const begun = Date.now();
    const empty = renderer.render(request({ part: revisionPart(320) }));
    const next = renderer.render(request({ part: revisionPart(321) }));
    await assert.rejects(empty, (error) => {
      assert.ok(error instanceof M.FigureDrawError, String(error));
      assert.match(error.message, /nothing to draw/);
      return true;
    });
    await next;
    assert.deepEqual(mounted, []);
    assert.equal(started.length, 1);
    assert.ok(
      started[0] - begun < 1000,
      `the next draw began after ${started[0] - begun} ms`,
    );
  } finally {
    if (hadDocument) globalThis.document = savedDocument;
    else delete globalThis.document;
  }
});

test("fail fast: a layout the canvas reports as failed frees the queue at once", async () => {
  // The off-screen canvas after a failed layout: `data-status="error"`, never ready, no node.
  const failedCanvas = {
    querySelector: (selector) =>
      selector.includes('[data-status="error"]') ? {} : null,
  };
  const started = [];
  const { deps } = fakeDeps();
  const renderer = M.createFigureRenderer({
    ...deps,
    draw: async (_source, req, signal) => {
      if (req.part.revisionId === uuid(330))
        return M.laidOut(failedCanvas, signal);
      started.push(Date.now());
      return { svg: "<svg/>", width: 1, height: 1 };
    },
  });
  const stop = new AbortController();
  const begun = Date.now();
  const failed = renderer.render(
    request({ part: revisionPart(330) }),
    stop.signal,
  );
  failed.catch(() => {});
  const next = renderer.render(request({ part: revisionPart(331) }));
  const nextBegan = await within(1500, () => started.length === 1);
  // Without the fail-fast check the failed layout would hold the queue for 20 s; release it.
  stop.abort();
  await next;
  assert.ok(nextBegan, "the next draw did not begin within 1500 ms");
  assert.ok(
    started[0] - begun < 1000,
    `the next draw began after ${started[0] - begun} ms`,
  );
  await assert.rejects(failed, (error) => {
    assert.ok(error instanceof M.FigureDrawError, String(error));
    assert.match(error.message, /could not be laid out/);
    return true;
  });
});

test("unsupported: a visual story step rejects with a typed error and draws nothing", async () => {
  const { deps, log } = fakeDeps();
  const renderer = M.createFigureRenderer(deps);
  // Step 4: a step is drawn; a step the story lacks is refused when the part is drawn.
  assert.equal(M.unsupportedFigure(request({ step: "st-abc" })), null);
  assert.equal(M.unsupportedFigure(request({ step: 2 })), null);
  // Step 5: the visual lens is drawn; a kind without one is refused when the part is drawn.
  assert.equal(M.unsupportedFigure(request({ lens: "visual" })), null);
  for (const [extra, reason] of [
    [{ lens: "visual", step: "st-abc" }, "lens"],
    [{ lens: "visual", step: 1 }, "lens"],
  ]) {
    await assert.rejects(
      renderer.render(request(extra)),
      (error) =>
        error instanceof M.FigureUnsupportedError && error.reason === reason,
    );
    assert.equal(M.unsupportedFigure(request(extra)), reason);
  }
  assert.equal(M.unsupportedFigure(request({ audience: "internal" })), null);
  // Step 6: a customer figure is drawn without its internal elements (customer-omission.test.mjs).
  assert.equal(M.unsupportedFigure(request({ audience: "customer" })), null);
  assert.equal(log.loads, 0);
  assert.equal(log.draws.length, 0);
});

class MockObserver {
  static made = [];
  constructor(callback, options) {
    this.callback = callback;
    this.options = options;
    this.observed = [];
    this.disconnected = 0;
    MockObserver.made.push(this);
  }
  observe(target) {
    this.observed.push(target);
  }
  disconnect() {
    this.disconnected += 1;
  }
}

test("lazy: rendering starts once, only when the figure comes near its scroll area", () => {
  const target = { id: "figure" };
  const scroller = { id: "scroller" };
  let near = 0;
  M.observeNear(target, () => (near += 1), {
    root: scroller,
    Observer: MockObserver,
  });
  const observer = MockObserver.made.at(-1);
  assert.deepEqual(observer.observed, [target]);
  assert.equal(observer.options.root, scroller);
  assert.equal(observer.options.rootMargin, M.FIGURE_NEAR_MARGIN);
  assert.equal(M.FIGURE_NEAR_MARGIN, "600px");
  observer.callback([{ isIntersecting: false }]);
  assert.equal(near, 0);
  observer.callback([{ isIntersecting: true }]);
  assert.equal(near, 1);
  assert.equal(observer.disconnected, 1);
  observer.callback([{ isIntersecting: true }]);
  assert.equal(near, 1);

  // Stopped before it came near (the figure left the page): it never starts.
  let late = 0;
  const stop = M.observeNear(target, () => (late += 1), {
    Observer: MockObserver,
  });
  stop();
  MockObserver.made.at(-1).callback([{ isIntersecting: true }]);
  assert.equal(late, 0);

  // Without IntersectionObserver (as in Node) it starts at once.
  let now = 0;
  M.observeNear(target, () => (now += 1));
  assert.equal(now, 1);
});

const target = (extra = {}) => ({
  documentId: A,
  kind: "diagram",
  title: "Order flow",
  revisionId: C,
  publicationId: D,
  ...extra,
});
const refs = (embeds) => ({
  view: "live",
  documentId: uuid(1),
  revisionId: uuid(2),
  publicationId: null,
  changedSinceApproval: 0,
  embeds,
});
const embed = (status, more = {}) => ({
  directive: 0,
  name: "diagram",
  reference: refA,
  status,
  ...more,
});
const draw = (text, embeds) =>
  renderToStaticMarkup(
    h(M.DocumentationMarkdown, {
      text,
      extensions: [M.documentEmbedsExtension(text, refs(embeds))],
    }),
  );
async function installed() {
  const { deps, log } = fakeDeps();
  const renderer = M.createFigureRenderer(deps);
  M.replaceFigureRenderer(renderer);
  // DG-177: a document's figure is drawn with the clean look unless the directive writes one.
  await renderer.render(request({ look: CLEAN }));
  return { renderer, log };
}

test("model: a published, draft or withdrawn entry carries the part and the figure attributes", () => {
  const text = `::diagram{ref=${refA} lens=visual caption="Orders &amp; &quot;pay&quot;" height=300}`;
  const [entry] = M.documentEmbeds(
    text,
    refs([embed("draft", { target: target() })]),
  );
  assert.deepEqual(entry.part, part);
  assert.deepEqual(entry.attributes, {
    lens: "visual",
    caption: 'Orders & "pay"',
    height: 300,
  });
  // A story's step and an element's node come from the directive's own fragment.
  const [story] = M.documentEmbeds(`::story{ref=${refA} step=st-abc}`, {
    ...refs([embed("published", { name: "story", target: target() })]),
  });
  assert.deepEqual(story.attributes, { step: "st-abc" });
  const [element] = M.documentEmbeds(`::element{ref=${refA} node=api.web}`, {
    ...refs([embed("published", { name: "element", target: target() })]),
  });
  assert.deepEqual(element.attributes, { node: "api.web" });
  for (const bad of [
    `::diagram{ref=${refA} lens=fancy caption="  " height=0}`,
    `::diagram{ref=${refA} height=10001}`,
    `::diagram{ref=${refA} height=12px}`,
  ]) {
    const [plain] = M.documentEmbeds(
      bad,
      refs([embed("published", { target: target() })]),
    );
    assert.deepEqual(plain.attributes, {});
  }
  for (const status of ["restricted", "cycle", "too-deep", "over-budget"]) {
    const [bare] = M.documentEmbeds(
      text,
      refs([embed(status, { target: target() })]),
    );
    assert.deepEqual(Object.keys(bare).sort(), [
      "directive",
      "offset",
      "state",
    ]);
  }
  const [unresolved] = M.documentEmbeds(text, null);
  assert.deepEqual(Object.keys(unresolved).sort(), [
    "directive",
    "offset",
    "state",
  ]);
});

test("figure: an <img> of the object URL with the caption as text alternative, never inline SVG", async () => {
  const { log } = await installed();
  const titled = draw(`::diagram{ref=${refA}}`, [
    embed("published", { target: target() }),
  ]);
  assert.match(titled, /<figure[^>]*>/);
  // The drawn figure keeps the placeholder's named group: one embed, one group, same name.
  assert.match(
    titled,
    /<div role="group" aria-label="Diagram\. Order flow\. Published" data-slot="document-embed" data-state="published"[^>]*><figure/,
  );
  assert.equal(titled.split('data-slot="document-embed"').length - 1, 1);
  assert.match(titled, /<img[^>]*src="blob:fake-1"/);
  assert.match(titled, /<img[^>]*alt="Order flow"/);
  // DG-177: no caption unless the author writes one; the diagram's name is in the details card.
  assert.doesNotMatch(titled, /<figcaption/);
  assert.match(
    titled,
    /data-slot="reference-details"[^>]*><span[^>]*>Order flow<\/span>/,
  );
  assert.doesNotMatch(titled, /<svg|data-secret/);
  assert.match(titled, /<img[^>]*width="400"[^>]*height="200"/);
  // Owner request 2026-10-19: details="false" turns the details card off.
  const quiet = draw(`::diagram{ref=${refA} details="false"}`, [
    embed("published", { target: target() }),
  ]);
  assert.match(quiet, /<img[^>]*src="blob:fake-/);
  assert.doesNotMatch(quiet, /reference-details|Open in Atlas/);

  const captioned = draw(
    `::diagram{ref=${refA} caption="Checkout and pay" height=180}`,
    [embed("published", { target: target() })],
  );
  assert.match(captioned, /<img[^>]*alt="Checkout and pay"/);
  assert.match(captioned, /<figcaption[^>]*>.*Checkout and pay/s);
  assert.match(captioned, /<img[^>]*style="max-height:180px"/);
  // The link opens the hosted document; its name is described by the caption.
  assert.match(
    captioned,
    new RegExp(`<a[^>]*href="#m/doc/${A}"[^>]*>Open in Atlas</a>`),
  );
  assert.match(captioned, /<a[^>]*aria-describedby="[^"]+"/);
  // Rendering read the cache only.
  assert.equal(log.loads, 1);
  assert.equal(log.draws.length, 1);
  M.replaceFigureRenderer(null);
});

test("figure: a draft or withdrawn part keeps its status wording", async () => {
  await installed();
  const L = M.DOCUMENT_EMBED_LABELS;
  const drafted = draw(`::diagram{ref=${refA}}`, [
    embed("draft", { target: target() }),
  ]);
  assert.match(drafted, /<img/);
  assert.ok(drafted.includes(L.draft));
  const withdrawn = draw(`::diagram{ref=${refA}}`, [
    embed("withdrawn", { target: target({ changedSinceApproval: true }) }),
  ]);
  assert.match(withdrawn, /<img/);
  assert.ok(withdrawn.includes(L.withdrawn));
  assert.ok(withdrawn.includes(L.changedSinceApproval));
  const published = draw(`::diagram{ref=${refA}}`, [
    embed("published", { target: target() }),
  ]);
  assert.ok(!published.includes(L.draft) && !published.includes(L.withdrawn));
  M.replaceFigureRenderer(null);
});

test("figure: before it is drawn the placeholder holds a reserved box and starts nothing", () => {
  const { deps, log } = fakeDeps();
  M.replaceFigureRenderer(M.createFigureRenderer(deps));
  const waiting = draw(`::diagram{ref=${refA}}`, [
    embed("published", { target: target() }),
  ]);
  assert.match(waiting, /data-figure="waiting"/);
  assert.match(waiting, /min-height:240px/);
  assert.match(waiting, /aria-label="Diagram\. Order flow\. Published"/);
  assert.doesNotMatch(waiting, /<a|href=|src=|<img/);
  const short = draw(`::diagram{ref=${refA} height=90}`, [
    embed("published", { target: target() }),
  ]);
  assert.match(short, /min-height:90px/);
  assert.equal(log.loads, 0);
  M.replaceFigureRenderer(null);
});

test("figure: a lens=visual embed draws the visual request in the same group; its link keeps the lens", async () => {
  const { renderer, log } = await installed();
  const text = `::diagram{ref=${refA} lens=visual height=180}`;
  // Not drawn yet: the placeholder, as for the technical lens (the visual request is not cached).
  const waiting = draw(text, [embed("published", { target: target() })]);
  assert.match(waiting, /data-figure="waiting"/);
  assert.doesNotMatch(waiting, /<img/);
  await renderer.render(request({ lens: "visual", look: CLEAN }));
  assert.deepEqual(
    log.draws.map(({ req }) => req.lens),
    ["technical", "visual"],
  );
  const visual = draw(text, [embed("published", { target: target() })]);
  assert.match(visual, /data-figure="ready"/);
  assert.match(
    visual,
    /<div role="group" aria-label="Diagram\. Order flow\. Published" data-slot="document-embed" data-state="published"[^>]*><figure/,
  );
  // The visual figure's own object URL, not the technical one's.
  assert.match(visual, /<img[^>]*src="blob:fake-2"/);
  assert.match(visual, /<img[^>]*alt="Order flow"/);
  assert.match(visual, /<img[^>]*style="max-height:180px"/);
  assert.match(
    visual,
    new RegExp(
      `<a[^>]*href="#m/doc/${A}&amp;lens=visual"[^>]*>Open in Atlas</a>`,
    ),
  );
  const [entry] = M.documentEmbeds(
    text,
    refs([embed("published", { target: target() })]),
  );
  assert.equal(M.figureHref(entry), `#m/doc/${A}&lens=visual`);
  M.replaceFigureRenderer(null);
});

test("figure: a kind without a visual lens keeps the placeholder with a short note", () => {
  const visual = M.documentEmbeds(
    `::diagram{ref=${refA} lens=visual}`,
    refs([embed("published", { target: target() })]),
  )[0];
  const technical = M.documentEmbeds(
    `::diagram{ref=${refA}}`,
    refs([embed("published", { target: target() })]),
  )[0];
  const lens = { status: "unsupported", reason: "lens" };
  assert.equal(M.figureNote(visual, lens), M.FIGURE_LABELS.noVisualLens);
  assert.equal(
    M.FIGURE_LABELS.noVisualLens,
    "This kind of diagram has no visual lens.",
  );
  assert.equal(
    M.figureNote(visual, { status: "failed", message: "x" }),
    M.FIGURE_LABELS.couldNotDraw,
  );
  assert.equal(M.figureNote(technical, lens), null);
  // A step asked for with the visual lens has its own note.
  const stepped = {
    ...visual,
    attributes: { lens: "visual", step: "st-abc" },
  };
  assert.equal(M.figureNote(stepped, lens), M.FIGURE_LABELS.stepIsTechnical);
  assert.equal(
    M.FIGURE_LABELS.stepIsTechnical,
    "A story step is drawn in the technical lens only.",
  );
  assert.equal(
    M.figureNote(visual, { status: "unsupported", reason: "audience" }),
    null,
  );
  for (const status of ["waiting", "loading"])
    assert.equal(M.figureNote(visual, { status }), null);
});

test("figure: restricted and other bare states render the unchanged placeholder, nothing of the part", async () => {
  await installed();
  for (const status of ["restricted", "cycle", "too-deep", "over-budget"]) {
    const html = draw(`::diagram{ref=${refA} caption="Secret caption"}`, [
      embed(status, { target: target({ title: "Secret title" }) }),
    ]);
    assert.match(html, new RegExp(`data-state="${status}"`));
    assert.doesNotMatch(html, /<img|<figure|href=|src=|Secret|data-figure/);
    for (const id of [A, C, D]) assert.ok(!html.includes(id));
    // Exactly the DG-137 placeholder of the model entry.
    const [entry] = M.documentEmbeds(
      `::diagram{ref=${refA}}`,
      refs([embed(status, { target: target() })]),
    );
    assert.ok(
      html.includes(renderToStaticMarkup(h(M.EmbedPlaceholder, { entry }))),
    );
  }
  M.replaceFigureRenderer(null);
});

test("dispatcher: only a diagram or a story in a drawable state becomes a figure", () => {
  const entry = (directive, state, extra = {}) => ({
    offset: 0,
    directive,
    state,
    ...extra,
  });
  const withPart = {
    target: { title: "T", kind: "diagram", changedSinceApproval: false },
    part,
    attributes: {},
  };
  const figure = renderToStaticMarkup(
    h(M.DocumentEmbed, { entry: entry("diagram", "published", withPart) }),
  );
  assert.match(figure, /data-slot="document-figure"/);
  // Step 4: a story is its own figure (story-figures.test.mjs), its placeholder until read.
  const story = renderToStaticMarkup(
    h(M.DocumentEmbed, { entry: entry("story", "published", withPart) }),
  );
  assert.match(story, /data-slot="story-figure"/);
  assert.ok(
    story.includes(
      renderToStaticMarkup(
        h(M.EmbedPlaceholder, { entry: entry("story", "published", withPart) }),
      ),
    ),
  );
  for (const [directive, state, extra] of [
    ["story", "restricted", {}],
    ["element", "draft", withPart],
    ["include", "withdrawn", withPart],
    ["diagram", "restricted", {}],
    ["diagram", "unresolved", {}],
    ["catalog", "catalog", { reference: "catalog/aws/lambda" }],
  ]) {
    const e = entry(directive, state, extra);
    assert.equal(
      renderToStaticMarkup(h(M.DocumentEmbed, { entry: e })),
      renderToStaticMarkup(h(M.EmbedPlaceholder, { entry: e })),
    );
  }
});

test("marker: a changed part's figure, placeholder and status marks carry Updated; a first visit or another part's change marks nothing", async () => {
  await installed();
  const text = `::diagram{ref=${refA}}`;
  const embeds = [embed("published", { target: target() })];
  const [entry] = M.documentEmbeds(text, refs(embeds));
  const change = (documentId) => ({
    documentId,
    kind: "diagram",
    title: "Order flow",
    from: {
      status: "published",
      revisionId: uuid(105),
      publicationId: uuid(106),
      publicationNumber: 1,
    },
    to: {
      status: "published",
      revisionId: C,
      publicationId: D,
      publicationNumber: 2,
    },
    compare: false,
  });
  const updated = (html) => html.split("Updated").length - 1;
  // The page's answer for the document the embed stands in, as the document page shows it.
  const showing = async (answer) => {
    const visits = M.resetSharedReaderVisits(() => ({
      visitDocument: async () => answer,
    }));
    visits.show({ documentId: uuid(1), revisionId: uuid(2) });
    await settle();
    return {
      figure: draw(text, embeds),
      placeholder: renderToStaticMarkup(h(M.EmbedPlaceholder, { entry })),
      marks: renderToStaticMarkup(h(M.StatusMarks, { entry })),
    };
  };
  try {
    const changed = await showing({ first: false, changes: [change(A)] });
    assert.match(changed.figure, /<img/, "the drawn figure");
    const marks = changed.figure.slice(
      changed.figure.indexOf('data-slot="document-figure-marks"'),
      changed.figure.indexOf('data-slot="reference-details"'),
    );
    assert.equal(
      updated(marks),
      1,
      "the marker sits in the figure's marks, under the drawing",
    );
    assert.equal(updated(changed.figure), 1);
    assert.equal(updated(changed.placeholder), 1, "the placeholder's badges");
    assert.equal(
      updated(changed.marks),
      1,
      "a story's, an include's and an element card's status marks",
    );
    for (const [why, answer] of [
      ["a first visit", { first: true, changes: [] }],
      ["another part changed", { first: false, changes: [change(uuid(199))] }],
      ["nothing changed", { first: false, changes: [] }],
    ]) {
      const shown = await showing(answer);
      assert.match(shown.figure, /<img/, why);
      assert.equal(updated(shown.figure), 0, why);
      assert.equal(updated(shown.placeholder), 0, why);
      assert.equal(updated(shown.marks), 0, why);
    }
  } finally {
    M.resetSharedReaderVisits();
    M.replaceFigureRenderer(null);
  }
});

test("DG-436: a changed part's Web figure carries Updated once, in its marks between caption and provenance; an unchanged one marks nothing", async () => {
  const { renderer } = await installed();
  // DG-468 (owner decision 2026-11-29, "One frame everywhere"): a Web figure stands in the
  // document's card frame, so it asks for its picture without the diagram's ground panel.
  await renderer.render(request({ look: CLEAN, ground: false }));
  const text = `::diagram{ref=${refA}}`;
  const [entry] = M.documentEmbeds(
    text,
    refs([embed("published", { target: target() })]),
  );
  const change = {
    documentId: A,
    kind: "diagram",
    title: "Order flow",
    from: {
      status: "published",
      revisionId: uuid(105),
      publicationId: uuid(106),
      publicationNumber: 1,
    },
    to: {
      status: "published",
      revisionId: C,
      publicationId: D,
      publicationNumber: 2,
    },
    compare: false,
  };
  const updated = (html) => html.split("Updated").length - 1;
  // The figure as the Web presentation draws it: in a Web block (DG-374's frame).
  const web = async (answer) => {
    const visits = M.resetSharedReaderVisits(() => ({
      visitDocument: async () => answer,
    }));
    visits.show({ documentId: uuid(1), revisionId: uuid(2) });
    await settle();
    return renderToStaticMarkup(
      h(
        M.WebBlockContext.Provider,
        { value: { block: "diagram#0", role: "diagram" } },
        h(M.DiagramFigure, { entry }),
      ),
    );
  };
  try {
    const changed = await web({ first: false, changes: [change] });
    assert.match(changed, /data-slot="web-figure-frame"/, "the Web frame");
    assert.match(changed, /<img/, "the drawn figure");
    const caption = changed.indexOf('data-slot="web-figure-caption"');
    const marks = changed.indexOf('data-slot="document-figure-marks"');
    const provenance = changed.indexOf('data-slot="web-figure-provenance"');
    assert.ok(
      caption >= 0 && caption < marks && marks < provenance,
      "the marks stand between the caption and the provenance line",
    );
    assert.equal(updated(changed.slice(marks, provenance)), 1);
    assert.equal(updated(changed), 1);
    assert.ok(
      changed.lastIndexOf("</figure>") > marks,
      "the marker is inside the figure",
    );
    for (const [why, answer] of [
      ["a first visit", { first: true, changes: [] }],
      ["nothing changed", { first: false, changes: [] }],
    ]) {
      const shown = await web(answer);
      assert.match(shown, /<img/, why);
      assert.equal(updated(shown), 0, why);
    }
  } finally {
    M.resetSharedReaderVisits();
    M.replaceFigureRenderer(null);
  }
});

test("DG-177: a reference shows its own title, description and footer, and only what it writes", async () => {
  await installed();
  const plain = draw(`::diagram{ref=${refA}}`, [
    embed("published", { target: target() }),
  ]);
  assert.doesNotMatch(plain, /data-slot="reference-heading"|<figcaption/);
  const texted = draw(
    `::diagram{ref=${refA} title="Order path" description="From cart to payment." caption="Source: shop team"}`,
    [embed("published", { target: target() })],
  );
  assert.match(
    texted,
    /data-slot="reference-title"[^>]*>Order path<\/span><span[^>]*data-slot="reference-description"[^>]*>From cart to payment\.<\/span>/,
  );
  // The heading stands above the drawing, the footer below it.
  assert.ok(
    texted.indexOf("reference-heading") < texted.indexOf("<img") &&
      texted.indexOf("<img") < texted.indexOf("<figcaption"),
  );
  assert.match(texted, /<figcaption[^>]*>Source: shop team<\/figcaption>/);
  // With no caption the text alternative is the reference's title.
  const titled = draw(`::diagram{ref=${refA} title="Order path"}`, [
    embed("published", { target: target() }),
  ]);
  assert.match(titled, /<img[^>]*alt="Order path"/);
  M.replaceFigureRenderer(null);
});

test("DG-177: the look a reference writes is its own figure; written none, the clean drawing", async () => {
  const { renderer, log } = await installed();
  assert.deepEqual(log.draws.at(-1).req.look, CLEAN);
  const text = `::diagram{ref=${refA} background=color dots=true titlecard=true legend=true}`;
  assert.match(
    draw(text, [embed("published", { target: target() })]),
    /data-figure="waiting"/,
    "a different look is not the clean figure's cache entry",
  );
  const full = { background: true, dots: true, titleCard: true, legend: true };
  await renderer.render(request({ look: full }));
  assert.match(
    draw(text, [embed("published", { target: target() })]),
    /data-figure="ready"/,
  );
  assert.deepEqual(log.draws.at(-1).req.look, full);
  assert.equal(
    M.figureKey(request({ look: CLEAN }), "light"),
    `p:${D}|technical||internal|light|light|-`,
  );
  assert.equal(
    M.figureKey(request({ look: full }), "light"),
    `p:${D}|technical||internal|light|light|bdtl`,
  );
  M.replaceFigureRenderer(null);
});

test("the picker's caption hint says what an empty caption draws: no caption, on screen and on paper", async () => {
  await installed();
  const onPaper = (element) =>
    h(
      M.FigureDisplayContext.Provider,
      { value: { ...M.READING_DISPLAY, paper: true } },
      element,
    );
  const drawn = (text, paper) => {
    const element = h(M.DocumentationMarkdown, {
      text,
      extensions: [
        M.documentEmbedsExtension(
          text,
          refs([embed("published", { target: target() })]),
        ),
      ],
    });
    return renderToStaticMarkup(paper ? onPaper(element) : element);
  };
  for (const paper of [false, true])
    for (const text of [
      `::diagram{ref=${refA}}`,
      `::diagram{ref=${refA} caption=""}`,
    ]) {
      const html = drawn(text, paper);
      assert.match(html, /<img[^>]*src="blob:fake-/, text);
      // No footer at all: neither the diagram's title nor anything else stands under it.
      assert.doesNotMatch(html, /<figcaption|reference-footer/, text);
    }
  assert.equal(
    M.PREVIEW_LABELS.captionHint,
    "Shown under the figure; nothing is shown when empty.",
  );
  M.replaceFigureRenderer(null);
});
