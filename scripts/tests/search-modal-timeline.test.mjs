// DG-483 (RS-38 contract 4 section 8; owner decision 2026-12-01, "Handles below bars"): the time
// range of the search window. Required: moving a handle by keyboard changes from and to and asks
// again with dateField, from and to, and the bars do not refetch (they keep drawing the one
// answer's timeline). The request carries the filters (area, tags, range); switching Updated and
// Created asks nothing. Synthetic client only.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
for (const key of ["window", "document"]) globalThis[key] = window[key];
for (const key of [
  "HTMLElement",
  "Element",
  "Node",
  "KeyboardEvent",
  "MouseEvent",
  "SVGElement",
  "getComputedStyle",
  "localStorage",
  "customElements",
  "CSSStyleSheet",
  "DOMRect",
  "MutationObserver",
])
  globalThis[key] = window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
// A chart needs a size to draw its bars: every observed element reports 352 by 240.
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
  }
  observe(target) {
    const rect = {
      x: 0,
      y: 0,
      width: 352,
      height: 240,
      top: 0,
      left: 0,
      right: 352,
      bottom: 240,
    };
    this.callback(
      [
        {
          target,
          contentRect: rect,
          borderBoxSize: [{ inlineSize: 352, blockSize: 240 }],
          contentBoxSize: [{ inlineSize: 352, blockSize: 240 }],
        },
      ],
      this,
    );
  }
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
// jsdom has no layout: give every element a size so the chart draws its bars.
window.Element.prototype.getBoundingClientRect = function () {
  return {
    x: 0,
    y: 0,
    width: 352,
    height: 108,
    top: 0,
    left: 0,
    right: 352,
    bottom: 108,
    toJSON() {},
  };
};
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);

const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/search-modal-filters-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      server: { fs: { strict: false } },
      // The charts package is ESM without file extensions: Vite resolves it, not Node.
      environments: {
        inline: { resolve: { noExternal: [/components-charts/, /@visx/] } },
      },
    },
  )
).module;
const { act, createElement: h, createRoot } = ui;
// A failed assertion skips a test's own unmount; whatever stays mounted keeps node waiting.
const mounted = new Set();
after(async () => {
  for (const unmount of mounted) await unmount();
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const timeline = {
  unit: "month",
  start: "2026-09-01T00:00:00Z",
  end: "2026-12-01T00:00:00Z",
  updated: [2, 0, 5],
  created: [4, 1, 2],
};
const hit = (n, title) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title,
  kind: "doc",
  tier: 0,
});

/** The built chart is handed in: the test's module runner closes before a lazy import runs. */
const mount = (client) => mountModal(client, { chart: ui.TimeRangeChart });

const slider = (host, word) =>
  [...host.querySelectorAll('[role="slider"]')].find((el) =>
    (el.getAttribute("aria-label") ?? "").toLowerCase().includes(word),
  );
const press = (el, key, init = {}) =>
  act(async () => {
    el.focus();
    el.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
    await wait(150);
  });

test("moving a handle by keyboard asks again with dateField, from and to; the bars do not refetch", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return {
        items: [hit(1, "Orders")],
        nextCursor: null,
        stage: "all",
        counts: { all: 7, byKind: { doc: 7 } },
        // The server draws the timeline before the range: it is the same for every range.
        timeline,
      };
    },
  };
  const view = await mount(client);
  assert.equal(calls.length, 1, "one request for the question");
  assert.equal("from" in calls[0], false, "no range yet");
  const start = slider(view.host, "start");
  assert.ok(start, "the window's start handle is a slider");
  assert.equal(start.getAttribute("aria-valuenow"), "0");

  await press(start, "ArrowRight");

  assert.equal(calls.length, 2, "the range asks once, nothing else");
  assert.equal(calls[1].dateField, "updated");
  assert.equal(calls[1].from, "2026-10-01T00:00:00.000Z");
  assert.equal("to" in calls[1], false, "the end is still the extent's end");
  assert.equal(
    slider(view.host, "start").getAttribute("aria-valuenow"),
    "1",
    "the handle moved by one bar",
  );
  // The bars still draw the whole timeline: the same three buckets, the same total.
  assert.match(view.host.textContent, /5 of 7 results/);

  await press(slider(view.host, "end"), "ArrowLeft");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].from, "2026-10-01T00:00:00.000Z");
  assert.equal(calls[2].to, "2026-10-31T23:59:59.999Z");
  assert.match(view.host.textContent, /0 of 7 results/);
  await view.unmount();
});

test("the switch redraws the bars from the same answer and asks nothing", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return {
        items: [hit(1, "Orders")],
        nextCursor: null,
        stage: "all",
        counts: { all: 7, byKind: { doc: 7 } },
        timeline,
      };
    },
  };
  const view = await mount(client);
  const created = [...view.host.querySelectorAll("button")].find(
    (b) => b.textContent === "Created",
  );
  await act(async () => {
    created.click();
    await wait(150);
  });
  assert.equal(calls.length, 1, "no second request");
  assert.match(view.host.textContent, /7 results by creation/);
  await view.unmount();
});

test("the request carries area, tags and the range, only what is set", () => {
  const base = {
    text: "q",
    titlesOnly: false,
    newestFirst: false,
    literal: false,
  };
  const plain = ui.findOptions(base);
  for (const key of ["area", "tags", "dateField", "from", "to"])
    assert.equal(key in plain, false, `${key} is absent by default`);
  const set = ui.findOptions({
    ...base,
    area: "shared",
    tags: ["security", "Platform"],
    dateField: "created",
    from: "2026-10-01T00:00:00.000Z",
    to: "2026-10-31T23:59:59.999Z",
  });
  assert.equal(set.area, "shared");
  assert.deepEqual(set.tags, ["security", "Platform"]);
  assert.equal(set.dateField, "created");
  assert.equal(set.from, "2026-10-01T00:00:00.000Z");
  assert.equal(set.to, "2026-10-31T23:59:59.999Z");
  // The date field alone changes nothing the server reads.
  assert.equal(
    "dateField" in ui.findOptions({ ...base, dateField: "created" }),
    false,
  );
  assert.equal(
    ui.findOptions({ ...base, dateField: "created", newestFirst: true })
      .dateField,
    "created",
  );
});

// ---- Review round 1 (DG-483): the list follows a drag, the chip names a quick range. A stub
// chart stands in for the navigator so the test can send `move` and `commit` (the navigator's
// keys only commit).

const dated = (n, title, updatedAt) => ({ ...hit(n, title), updatedAt });
const sep = dated(1, "September", "2026-09-15T10:00:00Z");
const nov1 = dated(2, "November one", "2026-11-10T10:00:00Z");
const nov2 = dated(3, "November two", "2026-11-20T10:00:00Z");

/** Stands in for the navigator: "drag" reports a move, "release" the commit, of Oct to Nov. */
function StubChart({ onWindow }) {
  return h(
    "div",
    null,
    h(
      "button",
      {
        "data-stub": "drag",
        onClick: () => onWindow({ start: 1, end: 3 }, "move"),
      },
      "drag",
    ),
    h(
      "button",
      {
        "data-stub": "release",
        onClick: () => onWindow({ start: 1, end: 3 }, "commit"),
      },
      "release",
    ),
  );
}

const QUESTION = {
  text: "orders",
  titlesOnly: false,
  newestFirst: false,
  literal: false,
  area: null,
  tags: [],
};

/**
 * The window's time state is the shipped hook (`useTimeFilter`, the one `SearchModal` calls); the
 * buttons stand for the window's other controls (a new question, a scope, a tag, a reopening).
 */
function ModalHarness({ client, chart = StubChart, chipOnly = false }) {
  const [question, setQuestion] = ui.useState(QUESTION);
  const time = ui.useTimeFilter(question, true, true, client);
  const props = {
    timeline: time.timeline,
    dateField: time.dateField,
    from: time.from,
    to: time.to,
    preset: time.preset,
    draft: time.draft,
    onDraft: time.setDraft,
    onDateField: time.setDateField,
    onRange: time.setRange,
  };
  const press = (name, onClick) =>
    h("button", { [`data-${name}`]: "", onClick }, name);
  return h(
    "div",
    null,
    press("reopen", () => time.reopen()),
    press("range", () => time.setRange("2026-10-01T00:00:00.000Z", null, null)),
    press("ask-beta", () => setQuestion((q) => ({ ...q, text: "beta" }))),
    press("scope", () => setQuestion((q) => ({ ...q, area: "shared" }))),
    press("tag", () => setQuestion((q) => ({ ...q, tags: ["security"] }))),
    h(
      "output",
      { "data-rows": "" },
      String(time.answer?.items.length ?? "none"),
    ),
    h(
      "output",
      { "data-tabs": "" },
      ui
        .tabsOf(time.answer)
        .map((t) => `${t.id}:${t.shown}`)
        .join(","),
    ),
    h("output", { "data-status": "" }, ui.statusOf(time.answer, "orders")),
    h(chipOnly ? ui.TimeChip : ui.TimeRangePanel, { ...props, chart }),
  );
}

async function mountModal(client, props = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(h(ModalHarness, { client, ...props })));
  await act(() => wait(150));
  await act(() => wait(150));
  const rows = () => host.querySelector("[data-rows]").textContent;
  const click = (selector) =>
    act(async () => {
      host.querySelector(selector).click();
      await wait(150);
    });
  const unmount = async () => {
    if (mounted.delete(unmount)) await act(async () => view.unmount());
  };
  mounted.add(unmount);
  return { host, rows, click, unmount };
}

const answerOf = (items, withTimeline = true) => ({
  items,
  nextCursor: null,
  stage: "all",
  counts: { all: items.length, byKind: { doc: items.length } },
  ...(withTimeline ? { timeline } : {}),
});

test("a drag narrows the list at once and asks nothing; the release asks once", async () => {
  const calls = [];
  const client = {
    async searchDocuments(options) {
      calls.push(options);
      return answerOf(options.from ? [nov1, nov2] : [sep, nov1, nov2]);
    },
  };
  const view = await mountModal(client);
  assert.equal(view.rows(), "3");
  assert.equal(
    view.host.querySelector("[data-tabs]").textContent,
    "all:3,doc:3",
  );
  assert.equal(calls.length, 1);

  await view.click('[data-stub="drag"]');
  assert.equal(
    view.rows(),
    "2",
    "the September row left the list while dragging",
  );
  assert.equal(
    view.host.querySelector("[data-tabs]").textContent,
    "all:2,doc:2",
    "the tab counts follow the narrowed rows",
  );
  assert.equal(
    view.host.querySelector("[data-status]").textContent,
    "2 results",
  );
  assert.equal(calls.length, 1, "no request while the handle moves");

  await view.click('[data-stub="release"]');
  assert.equal(calls.length, 2, "the release asks once");
  assert.equal(calls[1].from, "2026-10-01T00:00:00.000Z");
  assert.equal(view.rows(), "2");
  await view.unmount();
});

test("the chip names a quick range in words, and a dragged range by its dates", async () => {
  const client = {
    async searchDocuments() {
      return answerOf([sep, nov1, nov2]);
    },
  };
  const view = await mountModal(client, { chipOnly: true });
  const chip = () => view.host.querySelector("[data-search-time]").textContent;
  assert.match(chip(), /any time/);
  // The chip's popover is closed; drive the harness through a second mount of the panel instead.
  await view.unmount();

  const results = {};
  for (const [preset, from] of [
    ["30", "2026-11-01T00:00:00.000Z"],
    ["year", "2026-01-01T00:00:00.000Z"],
    [null, "2026-10-01T00:00:00.000Z"],
  ]) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        h(ui.TimeChip, {
          timeline,
          dateField: "updated",
          from,
          to: null,
          preset,
          draft: null,
          onDraft() {},
          onDateField() {},
          onRange() {},
        }),
      ),
    );
    results[String(preset)] =
      host.querySelector("[data-search-time]").textContent;
    await act(async () => root.unmount());
  }
  assert.match(results["30"], /Updated\s*in 30 days/);
  assert.match(results.year, /Updated\s*this year/);
  assert.match(results.null, /since 1 Oct 2026/);
});

test("a quick range reports its preset; a dragged range clears it", async () => {
  const seen = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(ui.TimeRangePanel, {
        timeline,
        dateField: "updated",
        from: null,
        to: null,
        preset: null,
        draft: null,
        onDraft() {},
        onDateField() {},
        onRange: (from, to, preset) => seen.push({ from, to, preset }),
        chart: StubChart,
      }),
    ),
  );
  await act(() => wait(100));
  await act(async () => host.querySelector('[data-search-quick="30"]').click());
  await act(async () => host.querySelector('[data-stub="release"]').click());
  assert.equal(seen[0].preset, "30");
  assert.equal(seen[1].preset, null, "a dragged range is no preset");
  await act(async () => root.unmount());
});

// ---- DG-514: the window keeps no timeline of its own. The server counts the timeline before the
// range, also when the range keeps nothing, so the bars are always the current answer's.

test("DG-514: a ranged answer without a timeline draws no bars (no client-side timeline cache)", async () => {
  const client = {
    async searchDocuments(options) {
      // An answer that leaves the timeline out: nothing on the client may stand in for it.
      return options.from ? answerOf([], false) : answerOf([sep, nov1, nov2]);
    },
  };
  const view = await mountModal(client);
  assert.ok(
    view.host.querySelector('[data-stub="drag"]'),
    "bars drawn at first",
  );
  await view.click('[data-stub="release"]');
  assert.equal(view.rows(), "0");
  assert.equal(
    Boolean(view.host.querySelector('[data-stub="drag"]')),
    false,
    "the bars of an earlier answer do not stand in for a ranged answer's",
  );
  await act(async () => {
    [...view.host.querySelectorAll("button")]
      .find((b) => b.textContent === "Created")
      .click();
    await wait(150);
  });
  assert.equal(
    Boolean(view.host.querySelector('[data-stub="drag"]')),
    false,
    "nor after a change of date field",
  );
  await view.unmount();
});

// A regression guard, not a DG-514 fix proof (it passes without the fix too): an empty ranged
// answer draws the server's own timeline, also after switching to Created.
test("a ranged answer that keeps nothing draws the server's timeline, across Created too", async () => {
  const ranged = { ...timeline, updated: [7, 0, 0], created: [7, 0, 0] };
  const client = {
    async searchDocuments(options) {
      return options.from
        ? { ...answerOf([], false), timeline: ranged }
        : answerOf([sep, nov1]);
    },
  };
  const view = await mountModal(client);
  await view.click('[data-stub="release"]');
  assert.equal(view.rows(), "0");
  assert.ok(
    view.host.querySelector('[data-stub="drag"]'),
    "an empty ranged answer still draws its bars",
  );
  await act(async () => {
    [...view.host.querySelectorAll("button")]
      .find((b) => b.textContent === "Created")
      .click();
    await wait(150);
  });
  assert.ok(
    view.host.querySelector('[data-stub="drag"]'),
    "the bars outlive a change of date field",
  );
  await view.unmount();
});

/** A client whose ranged answer has a timeline only for the first question. */
const firstOnlyClient = () => ({
  async searchDocuments(options) {
    const first =
      options.query === "orders" && !options.area && !options.tags?.length;
    const keep = !options.from || first;
    return {
      ...answerOf([sep, nov1], false),
      ...(keep ? { timeline: { ...timeline } } : {}),
    };
  },
});

for (const [name, button] of [
  ["question", "[data-ask-beta]"],
  ["scope", "[data-scope]"],
  ["tag", "[data-tag]"],
]) {
  test(`the bars of one ${name} do not show for another`, async () => {
    const view = await mountModal(firstOnlyClient());
    await view.click("[data-range]");
    assert.ok(
      view.host.querySelector('[data-stub="drag"]'),
      "the ranged answer of the first question draws bars",
    );
    await view.click(button);
    assert.equal(
      Boolean(view.host.querySelector('[data-stub="drag"]')),
      false,
      `a ranged answer without bars for a new ${name} draws none`,
    );
    await view.unmount();
  });
}

test("DG-514: a kind tab draws its own series, which sums to the tab's count", () => {
  const whole = {
    ...timeline,
    updated: [3, 0, 5],
    created: [4, 1, 3],
    byKind: {
      doc: { updated: [1, 0, 5], created: [2, 1, 3] },
      diagram: { updated: [2, 0, 0], created: [2, 0, 0] },
    },
  };
  assert.equal(ui.timelineOfTab(whole, "all"), whole);
  const doc = ui.timelineOfTab(whole, "doc");
  assert.deepEqual(doc, {
    unit: whole.unit,
    start: whole.start,
    end: whole.end,
    updated: [1, 0, 5],
    created: [2, 1, 3],
  });
  const sum = (series) => series.reduce((a, b) => a + b, 0);
  assert.equal(sum(doc.updated), 6);
  assert.equal(sum(ui.timelineOfTab(whole, "diagram").created), 2);
  // A tab the timeline does not count (Comments) and an answer without byKind draw no bars.
  assert.equal(ui.timelineOfTab(whole, "comment"), undefined);
  assert.equal(ui.timelineOfTab(timeline, "doc"), undefined);
  assert.equal(ui.timelineOfTab(undefined, "all"), undefined);
});

test("the real chart marks the bars inside the window associated and the rest excluded", async () => {
  const buckets = ui.bucketsOf(timeline, "updated");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const unmount = async () => {
    if (mounted.delete(unmount)) await act(async () => root.unmount());
  };
  mounted.add(unmount);
  await act(async () =>
    root.render(
      h(ui.TimeRangeChart, {
        buckets,
        unit: "month",
        window: { start: 1, end: 3 },
        onWindow() {},
      }),
    ),
  );
  await act(() => wait(200));
  const marks = [...host.querySelectorAll("[data-selection]")].map((el) =>
    el.getAttribute("data-selection"),
  );
  assert.deepEqual(marks, ["excluded", "associated", "associated"]);
  await unmount();
});
