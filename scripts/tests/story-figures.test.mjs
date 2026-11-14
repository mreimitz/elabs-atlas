/**
 * DG-138 step 4: story step and whole-story figures. The crop is the story camera's frame
 * (`story/step-frame.ts`) on given geometry; the dimmed set is the walk-through's own rule on a
 * compiled diagram; the story embeds render statically with a fake renderer installed in the
 * same module graph (`helpers/story-figures-entry.ts`).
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
  await runnerImport(`${root}/scripts/tests/helpers/story-figures-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const A = uuid(201);
const C = uuid(203);
const D = uuid(204);
const refA = `ws/${A}`;
const part = { documentId: A, revisionId: C, publicationId: D };

const yaml = `diagram: "1"
title: Shop
zones:
  - id: site
    title: Site
    children:
      - id: app
        title: App
      - id: db
        title: Database
nodes:
  - id: user
    title: User
  - id: cdn
    title: CDN
flows:
  - user -> app: request
  - app -> db: query
  - user -> cdn: assets
story:
  steps:
    - title: Request
      id: st-req
      targets: [user -> app]
      text: "Plain <b>bold</b> <script>alert(1)</script> <img src=x onerror=alert(2)> **strong**"
      callouts:
        - { at: app, text: "Checks the session" }
    - title: Query
      targets: [app -> db]
    - title: Assets
      id: st-cdn
      targets: [cdn]
`;
const source = { yaml, files: {}, catalog: {} };
const compiled = M.compileText(yaml, { files: {}, catalog: {} });

test("fixture: the diagram compiles with a three-step story", () => {
  assert.ok(compiled.ok, JSON.stringify(compiled.issues ?? []));
  assert.equal(compiled.view.story.steps.length, 3);
});

// ── The step and the chapter's model ────────────────────────────────────────

test("model: the chapter is every step in story order, numbered as the page's &step=n", () => {
  const story = M.figureStory(compiled);
  assert.equal(story.title, "Shop");
  assert.deepEqual(
    story.steps.map(({ number, id, title }) => ({ number, id, title })),
    [
      { number: 1, id: "st-req", title: "Request" },
      { number: 2, id: undefined, title: "Query" },
      { number: 3, id: "st-cdn", title: "Assets" },
    ],
  );
  assert.equal(story.steps.length, 3);
  assert.deepEqual(story.steps[0].callouts, [
    { at: "app", text: "Checks the session" },
  ]);
  assert.match(story.steps[0].text, /<script>/, "the text is kept as written");
  assert.deepEqual(M.storyOfSource(source), story);
});

test("model: a step is found by its id or its 1-based position; anything else is missing", () => {
  const steps = compiled.view.story.steps;
  assert.equal(M.figureStoryStep(compiled, "st-req"), steps[0]);
  assert.equal(M.figureStoryStep(compiled, "st-cdn"), steps[2]);
  assert.equal(M.figureStoryStep(compiled, 2), steps[1]);
  for (const missing of ["st-zzz", "story:0", "", 0, 4, 1.5, -1])
    assert.equal(M.figureStoryStep(compiled, missing), undefined, missing);
  // A diagram without a story has no steps at all.
  const bare = M.compileText('diagram: "1"\nnodes: [{id: a}]\n', {
    files: {},
    catalog: {},
  });
  assert.deepEqual(M.figureStory(bare).steps, []);
  assert.equal(M.figureStoryStep(bare, 1), undefined);
});

// ── The dimmed set ──────────────────────────────────────────────────────────

test("dimmed: exactly the nodes and flows the step does not target, as the page dims them", () => {
  const { nodes, edges } = compiled.graph;
  for (const step of compiled.view.story.steps) {
    const lit = M.litStoryNodes(step.nodeIds, nodes);
    const dimmed = M.storyDimmedNodes(nodes, lit)
      .filter((node) => node.domAttributes?.[M.DIMMED] === "true")
      .map((node) => node.id)
      .sort();
    const expected = nodes
      .filter((node) => !M.isZoneNode(node) && !step.nodeIds.includes(node.id))
      .map((node) => node.id)
      .sort();
    assert.deepEqual(dimmed, expected, step.title);
    // A zone frames the lit nodes: never dimmed.
    assert.ok(!dimmed.includes("site"));
    const highlighted = new Set(step.edgeIds);
    assert.deepEqual(
      edges.filter((edge) => !M.isHighlighted(edge.id, highlighted)).length,
      edges.length - step.edgeIds.length,
      step.title,
    );
  }
  const first = compiled.view.story.steps[0];
  assert.deepEqual([...first.nodeIds].sort(), ["app", "user"]);
  // Without a step nothing is dimmed and the nodes come back unchanged.
  assert.equal(M.storyDimmedNodes(nodes, null), nodes);
});

// ── The crop ────────────────────────────────────────────────────────────────

const boxes = {
  a: { x: 0, y: 100, width: 100, height: 50 },
  b: { x: 300, y: 120, width: 100, height: 50 },
  zone: { x: 10, y: 20, width: 200, height: 100 },
  tenant: { x: 500, y: 0, width: 80, height: 40 },
};
const geometry = (nodes, flows = {}) => ({
  nodes,
  edges: Object.keys(flows).map((id) => ({ id, data: {} })),
  box: (id) => {
    const node = nodes.find((n) => n.id === id);
    return node && !node.hidden ? boxes[id] : undefined;
  },
  flowBox: (id) => flows[id],
});
const node = (id, extra = {}) => ({
  id,
  position: { x: 0, y: 0 },
  data: {},
  ...extra,
});
const step = (nodeIds, edgeIds = [], callouts = []) => ({
  nodeIds,
  edgeIds,
  callouts,
});

test("crop: the union of the visible targets with their marker rise and the step's flow paths", () => {
  const rise = M.STORY_MARK_RISE;
  assert.equal(rise, 36);
  const frame = M.storyStepFrame(
    step(["a", "b"], ["e1"]),
    geometry([node("a"), node("b"), node("c")], {
      e1: { x: 100, y: 110, width: 200, height: 20 },
    }),
  );
  assert.deepEqual(frame, {
    x: 0,
    y: 100 - rise,
    width: 400,
    height: 170 - 64,
  });
  // A flow path reaching past the cards widens the frame; nothing else does.
  const wide = M.storyStepFrame(
    step(["a"], ["e1"]),
    geometry([node("a"), node("b")], {
      e1: { x: -50, y: 300, width: 80, height: 10 },
    }),
  );
  assert.deepEqual(wide, { x: -50, y: 64, width: 150, height: 246 });
});

test("crop: a hidden target frames its visible owner with the camera's folded context", () => {
  const context = Math.max(200, 100) * M.STORY_COLLAPSED_CONTEXT;
  assert.equal(context, 150);
  const zoneRect = { x: 10, y: 20 - 36, width: 200, height: 100 + 36 };
  const expected = {
    x: zoneRect.x - context,
    y: zoneRect.y - context,
    width: zoneRect.width + 2 * context,
    height: zoneRect.height + 2 * context,
  };
  // A node folded into a collapsed zone: the zone card stands in, with its surroundings.
  const folded = [
    node("zone", { data: { collapsed: true } }),
    node("a", { parentId: "zone", hidden: true }),
  ];
  assert.deepEqual(M.storyStepFrame(step(["a"]), geometry(folded)), expected);
  // The collapsed zone named itself: the same frame.
  assert.deepEqual(
    M.storyStepFrame(step(["zone"]), geometry(folded)),
    expected,
  );
  // A qualified inner id frames its instance's card, widened the same way.
  const inner = M.storyStepFrame(
    step(["tenant.qca"]),
    geometry([node("tenant")]),
  );
  const c = Math.max(80, 40) * M.STORY_COLLAPSED_CONTEXT;
  assert.deepEqual(inner, {
    x: 500 - c,
    y: -36 - c,
    width: 80 + 2 * c,
    height: 40 + 36 + 2 * c,
  });
  // An open zone's visible child is not folded: no context.
  const open = M.storyStepFrame(
    step(["a"]),
    geometry([node("zone"), node("a", { parentId: "zone" })]),
  );
  assert.deepEqual(open, { x: 0, y: 64, width: 100, height: 86 });
});

test("crop: a step with no visible target frames nothing", () => {
  assert.equal(M.storyStepFrame(step(["gone"]), geometry([node("a")])), null);
  assert.equal(
    M.storyStepFrame(
      step(["a"]),
      geometry([
        node("zone", { hidden: true }),
        node("a", { parentId: "zone", hidden: true }),
      ]),
    ),
    null,
  );
});

// ── The renderer ────────────────────────────────────────────────────────────

test("renderer: the step is in the key; a chapter fetches its part once; draw gets the step", async () => {
  const request = (extra = {}) => ({ part, lens: "technical", ...extra });
  const keys = [
    M.figureKey(request(), "light"),
    M.figureKey(request({ step: "st-req" }), "light"),
    M.figureKey(request({ step: "st-cdn" }), "light"),
    M.figureKey(request({ step: 2 }), "light"),
  ];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(M.unsupportedFigure(request({ step: "st-req" })), null);
  let loads = 0;
  const drawn = [];
  const renderer = M.createFigureRenderer({
    load: async () => {
      loads += 1;
      return source;
    },
    draw: async (_source, req) => {
      drawn.push(req.step);
      return { svg: "<svg/>", width: 10, height: 10 };
    },
    story: (s) => M.storyOfSource(s),
    theme: () => "light",
    createUrl: (svg) => `blob:${svg.length}:${drawn.length}`,
    revokeUrl: () => undefined,
  });
  assert.equal(renderer.peekStory(part), undefined);
  const story = await renderer.story(part);
  assert.equal(renderer.peekStory(part), story);
  await Promise.all(
    story.steps.map((s) =>
      renderer.render(request({ step: s.id ?? s.number })),
    ),
  );
  assert.deepEqual(drawn, ["st-req", 2, "st-cdn"]);
  assert.equal(loads, 1);
});

test("renderer: a step the story does not have rejects as unsupported before anything is mounted", async () => {
  for (const missing of ["st-zzz", 9]) {
    await assert.rejects(
      M.drawFigure(
        source,
        { part, lens: "technical", step: missing, theme: "light" },
        new AbortController().signal,
      ),
      (error) =>
        error instanceof M.FigureUnsupportedError && error.reason === "step",
    );
  }
  // No document exists in this test: a mount would have thrown a ReferenceError instead.
  assert.equal(typeof document, "undefined");
});

// ── The embed ───────────────────────────────────────────────────────────────

const L = M.DOCUMENT_EMBED_LABELS;
const S = M.STORY_FIGURE_LABELS;
const outline = M.storyOfSource(source);

/** A renderer with the story in memory and a figure for the named steps. */
function fakeRenderer({
  story = outline,
  drawnSteps = [],
  storyKnown = true,
} = {}) {
  const log = { peeks: [], renders: 0, stories: 0 };
  return {
    log,
    render: () => {
      log.renders += 1;
      return new Promise(() => undefined);
    },
    peek: (req) => {
      log.peeks.push(req);
      return drawnSteps.includes(req.step)
        ? { url: `blob:step-${req.step}`, width: 320, height: 180 }
        : undefined;
    },
    story: () => {
      log.stories += 1;
      return new Promise(() => undefined);
    },
    peekStory: () => (storyKnown ? story : undefined),
    themeOf: () => "light",
    clear: () => undefined,
    size: () => 0,
  };
}
const entry = (attributes = {}, state = "published", extra = {}) => ({
  offset: 0,
  directive: "story",
  state,
  target: { title: "Shop", kind: "diagram", changedSinceApproval: false },
  part,
  attributes,
  ...extra,
});
function draw(e, renderer) {
  M.replaceFigureRenderer(renderer);
  try {
    return renderToStaticMarkup(h(M.DocumentEmbed, { entry: e }));
  } finally {
    M.replaceFigureRenderer(null);
  }
}
const count = (html, needle) => html.split(needle).length - 1;
/** Text as React writes it into markup. */
const escaped = (text) => text.replaceAll("'", "&#x27;");

test("step: the figure, its title as caption, its text and callouts, and the open link with &step", () => {
  const renderer = fakeRenderer({ drawnSteps: ["st-req"] });
  const html = draw(entry({ step: "st-req" }), renderer);
  assert.equal(count(html, 'data-slot="document-embed"'), 1);
  assert.equal(count(html, 'data-slot="story-figure-step"'), 1);
  assert.match(
    html,
    /<img src="blob:step-st-req" alt="Request" width="320" height="180"/,
  );
  assert.match(html, /data-step="1"/);
  assert.ok(html.includes(`href="#m/doc/${A}&amp;step=1"`), html);
  assert.equal(M.storyStepHref(A, 3), `#m/doc/${A}&step=3`);
  assert.ok(html.includes(M.FIGURE_LABELS.openInAtlas));
  assert.match(html, /Checks the session/);
  // The callout keeps its pin's letter.
  assert.match(html, />a\.</);
  // Requested by its id, technical, nothing else.
  assert.deepEqual(
    renderer.log.peeks.map((r) => [r.step, r.lens]),
    [["st-req", "technical"]],
  );
  // A static render starts nothing.
  assert.equal(renderer.log.renders, 0);
  assert.equal(renderer.log.stories, 0);
  // The step id addresses the third step: its number is in the link.
  const third = draw(entry({ step: "st-cdn" }), fakeRenderer());
  assert.ok(third.includes(`href="#m/doc/${A}&amp;step=3"`));
  assert.match(third, /data-figure="waiting"/);
});

test("step: text with raw HTML is shown as text, Markdown as Markdown", () => {
  const html = draw(entry({ step: "st-req" }), fakeRenderer());
  assert.ok(!html.includes("<script>"), html);
  assert.ok(!html.includes("<b>"), html);
  assert.ok(!/<img[^>]*onerror/.test(html), html);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), html);
  assert.ok(html.includes("&lt;b&gt;bold&lt;/b&gt;"), html);
  assert.match(html, /<strong[^>]*>strong<\/strong>/);
});

test("chapter: one figure per step, in story order, each requested on its own", () => {
  const renderer = fakeRenderer({ drawnSteps: [2] });
  const html = draw(entry(), renderer);
  assert.equal(count(html, 'data-slot="document-embed"'), 1);
  assert.equal(count(html, 'data-slot="story-chapter"'), 1);
  assert.equal(count(html, 'data-slot="story-figure-step"'), 3);
  const order = [...html.matchAll(/data-step="(\d)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["1", "2", "3"]);
  // Each step's title is its caption, in story order.
  const titles = [
    ...html.matchAll(/font-medium break-words" id="[^"]+">([^<]+)<\/span>/g),
  ].map((m) => m[1]);
  assert.deepEqual(titles, ["Request", "Query", "Assets"]);
  // The step without an id is drawn by its position.
  assert.deepEqual(
    renderer.log.peeks.map((r) => r.step),
    ["st-req", 2, "st-cdn"],
  );
  assert.match(html, /<img src="blob:step-2" alt="Query"/);
  for (const n of [1, 2, 3])
    assert.ok(html.includes(`href="#m/doc/${A}&amp;step=${n}"`));
});

test("missing: an unknown step, or a diagram without a story, keeps the placeholder with a note", () => {
  const placeholder = (e) =>
    renderToStaticMarkup(h(M.EmbedPlaceholder, { entry: e }));
  const missing = entry({ step: "st-zzz" });
  const html = draw(missing, fakeRenderer());
  assert.ok(html.includes(placeholder(missing)));
  assert.ok(html.includes(escaped(S.noStep)));
  assert.equal(count(html, 'data-slot="document-embed"'), 1);
  assert.doesNotMatch(html, /<img|story-figure-step/);
  const none = draw(entry(), fakeRenderer({ story: { steps: [] } }));
  assert.ok(none.includes(placeholder(entry())));
  assert.ok(none.includes(escaped(S.noStory)));
  assert.doesNotMatch(none, /<img|story-figure-step/);
  // Before the story is read: only the placeholder, a reserved box, and nothing started.
  const renderer = fakeRenderer({ storyKnown: false });
  const waiting = draw(entry({ step: "st-req" }), renderer);
  assert.ok(waiting.includes(placeholder(entry({ step: "st-req" }))));
  assert.match(waiting, /data-story="waiting"/);
  assert.match(waiting, /min-height:240px/);
  assert.doesNotMatch(waiting, /story-figure-step|role="note"/);
  assert.equal(renderer.log.stories, 0);
});

test("status: draft and withdrawn draw with their wording; restricted keeps the bare placeholder", () => {
  const draft = draw(
    entry({ step: "st-req" }, "draft"),
    fakeRenderer({ drawnSteps: ["st-req"] }),
  );
  assert.ok(draft.includes(L.draft));
  assert.match(draft, /data-state="draft"/);
  assert.match(draft, /<img /);
  const withdrawn = draw(entry({}, "withdrawn"), fakeRenderer());
  assert.ok(withdrawn.includes(L.withdrawn));
  assert.equal(count(withdrawn, 'data-slot="story-figure-step"'), 3);
  const restricted = { offset: 0, directive: "story", state: "restricted" };
  assert.equal(
    draw(restricted, fakeRenderer()),
    renderToStaticMarkup(h(M.EmbedPlaceholder, { entry: restricted })),
  );
});

test("preview: ::story with and without a step becomes story figures through the document's embeds", () => {
  const text = `::story{ref=${refA} step=st-req}\n\n::story{ref=${refA}}\n`;
  const target = {
    documentId: A,
    kind: "diagram",
    title: "Shop",
    revisionId: C,
    publicationId: D,
  };
  const refs = {
    view: "live",
    documentId: uuid(1),
    revisionId: uuid(2),
    publicationId: null,
    changedSinceApproval: 0,
    embeds: [0, 1].map((directive) => ({
      directive,
      name: "story",
      reference: refA,
      status: "published",
      target,
    })),
  };
  const entries = M.documentEmbeds(text, refs);
  assert.deepEqual(
    entries.map((e) => e.attributes),
    [{ step: "st-req" }, {}].map((a) =>
      Object.keys(a).length ? a : entries[1].attributes,
    ),
  );
  M.replaceFigureRenderer(fakeRenderer());
  try {
    const html = renderToStaticMarkup(
      h(M.DocumentationMarkdown, {
        text,
        extensions: [M.documentEmbedsExtension(text, refs)],
      }),
    );
    assert.equal(count(html, 'data-slot="story-figure"'), 2);
    assert.equal(count(html, 'data-slot="story-figure-step"'), 1 + 3);
  } finally {
    M.replaceFigureRenderer(null);
  }
});

test("DG-177: a story reference shows its own text, takes its look and width, and its link is the hover card", () => {
  const renderer = fakeRenderer({ drawnSteps: ["st-req"] });
  const html = draw(
    entry({
      step: "st-req",
      title: "How a request travels",
      description: "From the browser to the database",
      caption: "Our footer",
      width: "60%",
      align: "center",
      look: {
        background: true,
        dots: true,
        titleCard: false,
        legend: false,
      },
    }),
    renderer,
  );
  assert.match(
    html,
    /data-slot="reference-title"[^>]*>How a request travels<.*data-slot="reference-description"[^>]*>From the browser to the database<.*data-slot="story-figure-step".*data-slot="reference-footer"[^>]*>Our footer</s,
  );
  assert.match(
    html,
    /data-align="center"[^>]*style="width:60%;margin-inline:auto"/,
  );
  assert.deepEqual(
    renderer.log.peeks.map((r) => r.look),
    [{ background: true, dots: true, titleCard: false, legend: false }],
  );
  const details = html.slice(html.indexOf('data-slot="reference-details"'));
  assert.ok(details.includes(`href="#m/doc/${A}&amp;step=1"`));
  assert.doesNotMatch(
    html,
    /<img[^>]*class="[^"]*border/,
    "no border on the drawing",
  );
  // Owner request 2026-10-19: details=false turns the hover card off.
  const quiet = draw(
    entry({ step: "st-req", details: false }),
    fakeRenderer({ drawnSteps: ["st-req"] }),
  );
  assert.match(quiet, /data-slot="story-figure-step"/);
  assert.doesNotMatch(quiet, /reference-details/);
  // Nothing written: no text, the clean drawing.
  const plain = fakeRenderer({ drawnSteps: ["st-req"] });
  const bare = draw(entry({ step: "st-req" }), plain);
  assert.doesNotMatch(bare, /reference-heading|reference-footer/);
  assert.deepEqual(plain.log.peeks[0].look, {
    background: false,
    dots: false,
    titleCard: false,
    legend: false,
  });
  // On paper the link is gone.
  M.replaceFigureRenderer(fakeRenderer({ drawnSteps: ["st-req"] }));
  try {
    const paper = renderToStaticMarkup(
      h(
        M.FigureDisplayContext.Provider,
        { value: { ...M.READING_DISPLAY, paper: true } },
        h(M.DocumentEmbed, { entry: entry({ step: "st-req" }) }),
      ),
    );
    assert.ok(!paper.includes(M.FIGURE_LABELS.openInAtlas));
  } finally {
    M.replaceFigureRenderer(null);
  }
});
