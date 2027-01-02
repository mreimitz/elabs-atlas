/**
 * DG-557: a reviewer sees the placed charts of a submitted document as the approval would publish
 * them: the strict reading of the answer, what stands in each chart's place, parts that are never
 * combined across two states, one read per opening that never lands on another review, and the
 * fingerprint the approval sends back exactly when that answer was shown. The comparison of a
 * suggestion for a published document shows its submitted side the same way. The answers are held
 * against the contract's own schema and read through the client's own guard.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { managedValidator, uuid } from "./helpers/managed-ui-fixtures.mjs";
import { TABLE_CHART } from "./helpers/table-chart.mjs";
import {
  OWNED_CHART_REFUSALS,
  ownedChartMessage,
} from "../../server/managed/owned-charts.mjs";

installDom();
globalThis.IntersectionObserver = class {
  constructor(report) {
    this.report = report;
  }
  observe() {
    this.report([{ isIntersecting: true }]);
  }
  unobserve() {}
  disconnect() {}
};
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);

const charts = await load("src/managed/approval-charts.ts");
const L = charts.APPROVAL_CHART_LABELS;
const { ReviewBody, REVIEW_LABELS } = await load(
  "src/managed/reviews-view.tsx",
);
const { ReviewEntry } = await load("src/reviews/proposal-entry.tsx");
const { proposalRefusal } = await load("src/reviews/decision-block.tsx");
const { REVIEWS_MODAL_LABELS } = await load("src/reviews/reviews-model.ts");
const { RevisionBody, REVISION_LABELS } = await load(
  "src/managed/revision-body.tsx",
);
const { createManagedClient, ManagedApiError } = await load(
  "src/managed/client.ts",
);
const { LOADER_LABELS, LOADER_TIMEOUT_MS } = await load(
  "src/managed/timed-loader.ts",
);
const { COMPARE_BODY_LABELS, useCompareReview } = await load(
  "src/history/compare/compare-review-body.tsx",
);
const { PREVIEW_LABELS } = await load("src/managed/revision-preview.tsx");
const { replacePartReader } = await load("src/managed/figures/part-content.ts");
const { CompareReview, COMPARE_LABELS } = await load(
  "src/history/compare/compare-review.tsx",
);
const { configureManaged } = await load("src/managed/store.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const A = uuid(701);
const B = uuid(702);
const C = uuid(703);
const PROPOSAL = uuid(710);
const REVISION = uuid(711);
const DIGEST = "a".repeat(64);
const LATER = "b".repeat(64);
const PROSE = "Prose beside the chart.";
const place = (id) => `::chart-asset{ref=ws/${id}}`;
const textOf = (...ids) =>
  `# Report\n\n${PROSE}\n\n${ids.map(place).join("\n\n")}\n`;

const chartText = (headline) =>
  JSON.stringify({
    chart: 1,
    title: headline,
    form: "line",
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "share", label: "Share", type: "number" },
      ],
      rows: [
        ["2026-01", 91],
        ["2026-02", 92],
      ],
    },
    encoding: { x: "month", y: ["share"] },
    text: { headline: { text: headline } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });
const named = (position, documentId, headline, extra = {}) => ({
  position,
  state: "published-with-this",
  readsTable: false,
  documentId,
  revisionId: uuid(720 + position),
  contentHash: `sha256:${"c".repeat(64)}`,
  yaml: chartText(headline),
  ...extra,
});
const neutral = (position, state) => ({ position, state, readsTable: false });

/** An answer as the server writes it: held against the published schema first. */
const validate = managedValidator("ApprovalCharts");
function answer(entries, extra = {}) {
  const body = {
    charts: entries,
    total: entries.length,
    next: null,
    alongCharts: 0,
    publishedChartsDigest: DIGEST,
    ...extra,
  };
  assert.ok(validate(body), JSON.stringify(validate.errors));
  return body;
}
const respond = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const refusal = (status, code, error = "Refused.") =>
  respond(status, { error, code, requestId: "r" });

// ── The client and its parser ─────────────────────────────────────────────────────────────

test("both reads ask their own route, with `from` only for a later part", async () => {
  const calls = [];
  const client = createManagedClient(async (input) => {
    calls.push(String(input));
    return respond(200, answer([named(0, A, "One"), neutral(1, "not-loaded")]));
  });
  const read = await client.getProposalCharts(PROPOSAL);
  assert.equal(read.charts[0].chart.documentId, A);
  assert.equal(read.charts[1].chart, null);
  await client.getProposalCharts(PROPOSAL, 60);
  await client.getFolderPublicationItemCharts(PROPOSAL, A);
  await client.getFolderPublicationItemCharts(PROPOSAL, A, 60);
  assert.deepEqual(calls, [
    `/api/v1/proposals/${PROPOSAL}/charts`,
    `/api/v1/proposals/${PROPOSAL}/charts?from=60`,
    `/api/v1/folder-publications/${PROPOSAL}/items/${A}/charts`,
    `/api/v1/folder-publications/${PROPOSAL}/items/${A}/charts?from=60`,
  ]);
});

test("an unknown state, a missing or a stray field is refused", () => {
  const good = answer([named(0, A, "One"), neutral(1, "not-published")]);
  assert.equal(charts.parseApprovalCharts(good).total, 2);
  const without = (object, key) => {
    const { [key]: _gone, ...rest } = object;
    return rest;
  };
  const bad = [
    { ...good, charts: [neutral(0, "hidden")] },
    { ...good, charts: [without(good.charts[0], "yaml")] },
    { ...good, charts: [without(good.charts[0], "readsTable")] },
    { ...good, charts: [{ ...neutral(0, "cannot-be-shown"), documentId: A }] },
    { ...good, charts: [{ ...good.charts[0], contentHash: "sha256:no" }] },
    { ...good, publishedChartsDigest: "A".repeat(64) },
    { ...good, next: 0 },
    { ...good, extra: 1 },
    ...Object.keys(good).map((key) => without(good, key)),
  ];
  for (const body of bad)
    assert.throws(() => charts.parseApprovalCharts(body), JSON.stringify(body));
});

test("the approval's request carries the fingerprint when given and has no such key otherwise", async () => {
  const bodies = [];
  const client = createManagedClient(async (url, init = {}) => {
    if (String(url) === "/api/auth/csrf")
      return respond(200, { token: "t".repeat(43) });
    bodies.push(JSON.parse(init.body));
    return refusal(409, "conflict");
  });
  const input = {
    expectedPublicationId: null,
    submittedRevisionId: REVISION,
    comment: "",
  };
  await assert.rejects(client.approveProposal(PROPOSAL, input, '"1"', uuid(1)));
  await assert.rejects(
    client.approveProposal(
      PROPOSAL,
      { ...input, publishedChartsDigest: DIGEST },
      '"1"',
      uuid(2),
    ),
  );
  assert.equal("publishedChartsDigest" in bodies[0], false);
  assert.equal(bodies[1].publishedChartsDigest, DIGEST);
});

// ── Places and parts, without a page ──────────────────────────────────────────────────────

const parse = (...given) => charts.parseApprovalCharts(answer(...given));
const sentences = (ids, read, same) =>
  ids.map((id) => {
    const shown = charts.chartPlaces(ids, read, same).get(id);
    return "yaml" in shown ? "chart" : shown.sentence;
  });

test("neutral places: each its own sentence when the text says whose it is, else one true for all", () => {
  const mixed = parse([
    named(0, A, "One"),
    neutral(1, "not-published"),
    neutral(2, "cannot-be-shown"),
  ]);
  const ids = charts.placedChartIds(textOf(A, B, C), new Map());
  assert.deepEqual(ids, [A, B, C]);
  assert.deepEqual(sentences(ids, mixed), [
    "chart",
    L.notPublished,
    L.cannotBeShown,
  ]);
  // The answer counts a chart the text does not place: a position says nothing any more.
  assert.deepEqual(sentences([A, C], mixed), ["chart", L.noChart]);
  // A named chart stands elsewhere than its position says; or the answer is of a merged text.
  assert.deepEqual(sentences([B, A, C], mixed), [
    L.noChart,
    "chart",
    L.noChart,
  ]);
  assert.deepEqual(sentences(ids, mixed, false), [
    "chart",
    L.noChart,
    L.noChart,
  ]);
  // As many places without a chart as neutral entries, all of one state: its sentence holds.
  const twice = parse([
    named(0, A, "One"),
    neutral(1, "not-published"),
    neutral(2, "not-published"),
  ]);
  assert.deepEqual(sentences([B, A, C], twice, false), [
    L.notPublished,
    "chart",
    L.notPublished,
  ]);
  // One place more than entries: nobody knows which of them the answer does not speak of.
  assert.deepEqual(sentences([B, C], parse([neutral(0, "not-published")])), [
    L.noChart,
    L.noChart,
  ]);
  assert.deepEqual(
    sentences([A], parse([named(0, A, "One", { readsTable: true })])),
    [L.readsTable],
  );
});

test("the order is where the text first names a chart, and a converted chart is not asked for", () => {
  const text = `See ws/${B}.\n\n${textOf(A, B, A)}`;
  assert.deepEqual(charts.placedChartIds(text, new Map()), [B, A]);
  assert.deepEqual(
    charts.placedChartIds(text, new Map([[`ws/${B}`, "text"]])),
    [A],
  );
});

test("a later part joins the first only when it is of the same state", () => {
  const first = parse([named(0, A, "One"), neutral(1, "not-loaded")], {
    next: 1,
  });
  const rest = [neutral(0, "not-loaded"), named(1, B, "Two")];
  const joined = charts.withPart(first, parse(rest));
  assert.deepEqual(
    joined.charts.map((entry) => entry.chart?.documentId),
    [A, B],
  );
  assert.equal(joined.next, null);
  assert.equal(
    charts.withPart(first, parse(rest, { publishedChartsDigest: LATER })),
    null,
  );
  assert.equal(charts.withPart(first, parse(rest, { alongCharts: 1 })), null);
});

test("the refusals: changed since they looked, and a chart that cannot be published", () => {
  const error = (message) =>
    new ManagedApiError(409, "conflict", message, "r", [], null, null);
  const ask = (message, chartsSent) =>
    proposalRefusal(error(message), {
      deciding: "approve",
      gated: false,
      isPackage: false,
      chartsSent,
    });
  const plain = "Request conflicts with current state.";
  assert.deepEqual(
    [ask(plain, true).stale, ask(plain, true).message],
    [true, L.changedSince],
  );
  assert.equal(ask(plain, false).message, REVIEW_LABELS.staleApproval);
  // Every sentence the server's approval can answer, as the server writes it.
  const thrown = new Set();
  for (const file of ["review-services", "folder-publication-services"]) {
    const source = readFileSync(
      `${root}server/managed/${file}.mjs`,
      "utf8",
    ).matchAll(/(?:ownedChartRefused\(|refusal:)[^;]*;/g);
    for (const [statement] of source)
      for (const key of Object.keys(OWNED_CHART_REFUSALS))
        if (statement.includes(`"${key}"`)) thrown.add(key);
  }
  assert.deepEqual([...thrown].sort(), [
    "board-chart",
    "board-library-chart",
    "full-of-tables",
    "moved-since",
  ]);
  for (const refusal of thrown)
    for (const extra of [
      {},
      ...["trashed", "invalid", "past-bound", "other"].map((reason) => ({
        title: "Coverage",
        reason,
      })),
    ]) {
      const owned = ownedChartMessage({ refusal, ...extra });
      assert.deepEqual(
        ask(owned, true),
        { stale: false, blocked: true, message: owned },
        owned,
      );
    }
});

test("the last fingerprint shown is kept, and only a failure after a stopped approval releases it", () => {
  const following = (held, ...reports) =>
    reports.reduce(
      (now, [status, digest = null, notShown = 0]) =>
        charts.shownAfter(now, { status, digest, notShown }),
      held,
    );
  const seenOnce = following(
    charts.NO_SHOWN_CHARTS,
    ["loading"],
    ["shown", DIGEST, 2],
  );
  assert.deepEqual(seenOnce, {
    status: "none",
    digest: DIGEST,
    notShown: 2,
    stopped: false,
  });
  for (const end of ["left", "unseen", "failed", "refused"]) {
    const now = following(seenOnce, ["loading"], [end]);
    assert.equal(now.digest, DIGEST, end);
    assert.notEqual(now.status, "loading", end);
  }
  // A newer shown answer replaces it, also one without a fingerprint.
  assert.equal(following(seenOnce, ["shown", LATER]).digest, LATER);
  assert.equal(following(seenOnce, ["shown", null]).digest, null);
  const stopped = { ...seenOnce, stopped: true };
  assert.equal(following(stopped, ["loading"], ["left"]).digest, DIGEST);
  for (const end of ["failed", "refused"])
    assert.deepEqual(
      following(stopped, ["loading"], [end]),
      { ...charts.NO_SHOWN_CHARTS, status: "failed" },
      end,
    );
  // Shown again after the stop: a later failure keeps what was shown then.
  assert.equal(following(stopped, ["shown", LATER], ["failed"]).digest, LATER);
});

// ── On the page ───────────────────────────────────────────────────────────────────────────

/** A client whose charts reads go through the real one, and whose other reads are `rest`. */
function pageClient(chartsRoute, rest = {}) {
  const asked = [];
  const real = createManagedClient((input, init = {}) => {
    const url = String(input);
    asked.push({ url, signal: init.signal });
    return chartsRoute(url, asked.length);
  });
  configureManaged({
    client: {
      getProposalCharts: real.getProposalCharts,
      getFolderPublicationItemCharts: real.getFolderPublicationItemCharts,
      ...rest,
    },
  });
  return asked;
}
async function mounted(run) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  const show = (element) =>
    act(async () =>
      app.render(
        h(
          ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(TooltipProvider, null, element),
        ),
      ),
    );
  try {
    await run(host, show);
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
}
const tick = () => act(() => new Promise((done) => setTimeout(done, 20)));
async function until(condition, what) {
  const deadline = Date.now() + 30_000;
  while (!condition() && Date.now() < deadline) await tick();
  assert.ok(condition(), what);
}
async function openTab(host, label) {
  const tab = [...host.querySelectorAll('[role="tab"]')].find(
    (node) => node.textContent === label,
  );
  assert.ok(tab, `the ${label} tab`);
  await act(async () => {
    tab.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
  });
  await tick();
}
const button = (scope, label) =>
  [...scope.querySelectorAll("button")].find(
    (node) => node.textContent === label,
  );
const click = (node) =>
  act(async () => {
    node.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
const places = (host) =>
  [...host.querySelectorAll('[data-slot="approval-chart-place"]')].map(
    (node) => node.textContent,
  );
const bar = (host) =>
  host.querySelector('[data-slot="approval-charts-status"]');
const said = (host) => bar(host).querySelector('[role="status"]').textContent;
const deferred = () => {
  let settle;
  const promise = new Promise((resolve) => (settle = resolve));
  return { promise, settle: (value) => act(async () => settle(value)) };
};

const reviewOf = (yaml, proposal = {}) => ({
  proposal: {
    id: PROPOSAL,
    kind: "doc",
    status: "submitted",
    baseStatus: "current",
    targetDocumentId: null,
    targetFolderId: uuid(712),
    targetFolderPath: null,
    createdDocumentId: null,
    expectedPublicationId: null,
    submittedRevisionId: REVISION,
    submittedTitle: "Report",
    summary: "",
    author: { id: uuid(713), displayName: "Ada" },
    createdAt: "2026-12-30T10:00:00.000Z",
    decisionActor: null,
    decisionAt: null,
    decisionComment: null,
    ...proposal,
  },
  access: { capabilities: {} },
  submitted: {
    root: { yaml, diagnostics: [] },
    components: [],
    catalog: [],
    assets: [],
  },
  base: null,
  comparison: { exactYamlDiff: "", changes: [], semanticStatus: "unchanged" },
});
/** A report without an answer. */
const NOTHING = { digest: null, notShown: 0 };
const body = (review, told = [], etag = '"1"') =>
  h(ReviewBody, {
    review,
    etag,
    onShownCharts: (shown) => told.push(shown),
  });

test("the submitted tab reads once per opening and draws the answer, its sentences and the extra line", async () => {
  const asked = pageClient(async () =>
    respond(
      200,
      answer(
        [
          named(0, A, "Chart the approval publishes"),
          neutral(1, "cannot-be-shown"),
          neutral(2, "not-published"),
        ],
        { alongCharts: 2 },
      ),
    ),
  );
  const told = [];
  const review = reviewOf(textOf(A, B, C));
  await mounted(async (host, show) => {
    await show(body(review, told));
    await tick();
    assert.equal(asked.length, 0, "nothing before the tab opens");
    await openTab(host, REVIEW_LABELS.submitted);
    await until(
      () => host.textContent.includes("Chart the approval publishes"),
      "the chart",
    );
    assert.deepEqual(places(host), [L.cannotBeShown, L.notPublished]);
    assert.ok(bar(host).textContent.includes(L.along(2)));
    assert.equal(said(host), "");
    assert.doesNotMatch(
      host.querySelector('[data-slot="approval-chart-place"]').outerHTML,
      new RegExp(`${B}|${C}`),
    );
    assert.deepEqual(told.at(-1), {
      status: "shown",
      digest: DIGEST,
      notShown: 0,
    });
    // Its own tabs inside ask nothing again; opening the submitted tab anew does.
    await openTab(host, REVISION_LABELS.markdownSource);
    await openTab(host, REVISION_LABELS.document);
    assert.equal(asked.length, 1);
    await openTab(host, REVIEW_LABELS.changes);
    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => asked.length === 2, "a second opening");
  });
  assert.equal(asked.length, 2);
});

test("nothing is asked for a text that places no chart, or a proposal already decided", async () => {
  const asked = pageClient(async () => respond(200, answer([])));
  for (const review of [
    reviewOf(`# Report\n\n${PROSE}\n`),
    reviewOf(textOf(A), { status: "approved" }),
  ])
    await mounted(async (host, show) => {
      await show(body(review));
      await openTab(host, REVIEW_LABELS.submitted);
      await until(() => host.textContent.includes(PROSE), "the text");
      await tick();
      assert.equal(bar(host), null);
    });
  assert.equal(asked.length, 0);
});

test("leaving aborts the read, and a late answer never lands on another review", async () => {
  const first = deferred();
  const second = deferred();
  const asked = pageClient((url) =>
    url.includes(PROPOSAL) ? first.promise : second.promise,
  );
  const told = [];
  const other = uuid(730);
  await mounted(async (host, show) => {
    await show(body(reviewOf(textOf(A)), told));
    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => asked.length === 1, "the first read");
    assert.deepEqual(places(host), [L.placeLoading]);
    assert.equal(said(host), L.loading);
    await show(body(reviewOf(textOf(A), { id: other }), told, '"2"'));
    await until(() => asked.length === 2, "the second read");
    assert.equal(asked[0].signal.aborted, true);
    await first.settle(respond(200, answer([named(0, A, "Late headline")])));
    await tick();
    assert.doesNotMatch(host.textContent, /Late headline/);
    assert.deepEqual(places(host), [L.placeLoading]);
    assert.ok(told.every((shown) => shown.digest === null));
    await openTab(host, REVIEW_LABELS.changes);
    assert.equal(asked[1].signal.aborted, true);
    assert.deepEqual(told.at(-1), { ...NOTHING, status: "left" });
  });
});

test("a failed read says so once and can be tried again; a refused one is quiet", async () => {
  let fails = true;
  pageClient(async () =>
    fails
      ? refusal(503, "store-unavailable")
      : respond(200, answer([named(0, A, "Second try")])),
  );
  const told = [];
  await mounted(async (host, show) => {
    await show(body(reviewOf(textOf(A)), told));
    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => button(host, L.retry), "the way to try again");
    assert.equal(said(host), L.failed);
    assert.deepEqual(places(host), [L.placeFailed]);
    assert.deepEqual(told.at(-1), { ...NOTHING, status: "failed" });
    fails = false;
    button(host, L.retry).focus();
    await click(button(host, L.retry));
    await until(() => host.textContent.includes("Second try"), "the chart");
    assert.equal(document.activeElement, bar(host), "the focus stays here");
  });
  pageClient(async () => refusal(404, "not-found"));
  await mounted(async (host, show) => {
    await show(body(reviewOf(textOf(A)), told));
    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => told.at(-1).status === "refused", "the refusal");
    assert.equal(said(host), "");
    assert.equal(button(host, L.retry), undefined);
    assert.deepEqual(places(host), [L.noChart]);
  });
});

const PART = { total: 2, next: 1 };
test("the rest loads on request and joins what is shown", async () => {
  const rest = deferred();
  const asked = pageClient(async (_url, call) =>
    call === 1
      ? respond(
          200,
          answer([named(0, A, "First part"), neutral(1, "not-loaded")], PART),
        )
      : rest.promise,
  );
  await mounted(async (host, show) => {
    await show(body(reviewOf(textOf(A, B))));
    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => button(host, L.more), "the offer");
    assert.equal(said(host), L.remaining(1));
    assert.deepEqual(places(host), [L.placeNotLoaded]);
    button(host, L.more).focus();
    await click(button(host, L.more));
    await click(button(host, L.more));
    assert.equal(button(host, L.more).getAttribute("aria-busy"), "true");
    assert.equal(document.activeElement, button(host, L.more));
    await rest.settle(
      respond(
        200,
        answer([neutral(0, "not-loaded"), named(1, B, "Second part")]),
      ),
    );
    await until(() => host.textContent.includes("Second part"), "the rest");
    assert.ok(host.textContent.includes("First part"));
    assert.equal(button(host, L.more), undefined);
    assert.equal(document.activeElement, bar(host));
  });
  assert.equal(asked.length, 2);
  assert.match(asked[1].url, /\?from=1$/);
});

test("a later part of another state is never combined: all is read again from the start", async () => {
  const again = deferred();
  const changed = { publishedChartsDigest: LATER };
  const asked = pageClient(async (_url, call) =>
    call === 1
      ? respond(
          200,
          answer([named(0, A, "Old first"), neutral(1, "not-loaded")], PART),
        )
      : call === 2
        ? respond(
            200,
            answer(
              [neutral(0, "not-loaded"), named(1, B, "New second")],
              changed,
            ),
          )
        : again.promise,
  );
  const told = [];
  await mounted(async (host, show) => {
    await show(body(reviewOf(textOf(A, B)), told));
    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => button(host, L.more), "the offer");
    await click(button(host, L.more));
    await until(() => asked.length === 3, "the read from the start");
    assert.doesNotMatch(asked[2].url, /from/);
    assert.equal(said(host), L.restarting);
    assert.doesNotMatch(host.textContent, /Old first|New second/);
    assert.deepEqual(told.at(-1), { ...NOTHING, status: "loading" });
    await again.settle(
      respond(
        200,
        answer([named(0, A, "New first"), named(1, B, "New second")], changed),
      ),
    );
    await until(() => host.textContent.includes("New first"), "the new state");
    assert.ok(host.textContent.includes("New second"));
    assert.equal(said(host), L.restarted);
    assert.deepEqual(told.at(-1), {
      status: "shown",
      digest: LATER,
      notShown: 0,
    });
  });
});

test("a folder publication's document draws its charts and says nothing of a fingerprint", async () => {
  const asked = pageClient(async () =>
    respond(
      200,
      answer([named(0, A, "Folder chart")], { publishedChartsDigest: null }),
    ),
  );
  await mounted(async (host, show) => {
    await show(
      h(RevisionBody, {
        title: "Item",
        revision: { yaml: textOf(A), diagnostics: [] },
        kind: "doc",
        approvalCharts: {
          kind: "folder",
          publicationId: PROPOSAL,
          documentId: C,
        },
      }),
    );
    await until(() => host.textContent.includes("Folder chart"), "the chart");
  });
  assert.deepEqual(
    asked.map(({ url }) => url),
    [`/api/v1/folder-publications/${PROPOSAL}/items/${C}/charts`],
  );
});

// ── The approval ──────────────────────────────────────────────────────────────────────────

const conflict = () =>
  new ManagedApiError(
    409,
    "conflict",
    "Request conflicts with current state.",
    "r",
    [],
    null,
    null,
  );
/** The whole review beside its Decision block; `approve` answers each approval. */
async function reviewed(
  chartsRoute,
  run,
  approve = () => null,
  { proposal, rest, yaml = textOf(A) } = {},
) {
  const sent = [];
  let reads = 0;
  const asked = pageClient(chartsRoute, {
    getReview: async () => {
      reads += 1;
      return { value: reviewOf(yaml, proposal), etag: '"1"' };
    },
    ...rest,
    approveProposal: async (_id, input, tag) => {
      sent.push({ ...input, tag });
      const error = approve(sent.length);
      // The review's own state stays as it is: only the charts changed.
      if (error) throw error;
      return { value: { documentId: uuid(740), number: 1 }, etag: '"9"' };
    },
  });
  const priorFetch = globalThis.fetch;
  // The threads beside the review have a client of their own; they are not this test's subject.
  globalThis.fetch = async () => refusal(403, "forbidden");
  try {
    await mounted(async (host, show) => {
      await show(
        h(ReviewEntry, {
          selection: { kind: "proposal", id: PROPOSAL },
          subjectId: uuid(714),
        }),
      );
      await until(() => approveButton(host), "the decision");
      await run(host, { sent, asked, reads: () => reads });
    });
  } finally {
    globalThis.fetch = priorFetch;
  }
}
const approveButton = (host) => button(host, REVIEW_LABELS.approve);
const confirmButton = () =>
  document.querySelector('[data-slot="managed-decision-confirm"]');
async function approveNow(host) {
  assert.equal(approveButton(host).disabled, false, "Approve is offered");
  await click(approveButton(host));
  await until(confirmButton, "the confirmation");
  await click(confirmButton());
  await tick();
}
const seen = async () => respond(200, answer([named(0, A, "Seen chart")]));

test("the approval names the charts once they were shown, and not when they never were", async () => {
  await reviewed(seen, async (host, { sent, asked }) => {
    await approveNow(host);
    assert.equal(asked.length, 0);
    assert.equal("publishedChartsDigest" in sent[0], false);
  });
  await reviewed(seen, async (host, { sent }) => {
    await openTab(host, REVIEW_LABELS.submitted);
    await until(() => host.textContent.includes("Seen chart"), "the chart");
    // Shown is shown: deciding from another tab still names them.
    await openTab(host, REVIEW_LABELS.changes);
    await approveNow(host);
    assert.equal(sent[0].publishedChartsDigest, DIGEST);
    assert.equal(sent[0].submittedRevisionId, REVISION);
  });
});

test("an answer that arrives while the Markdown is on screen was not shown, until the document is", async () => {
  for (const back of [false, true]) {
    const read = deferred();
    await reviewed(
      () => read.promise,
      async (host, { sent }) => {
        await openTab(host, REVIEW_LABELS.submitted);
        await until(() => approveButton(host).disabled, "Approve waits");
        await openTab(host, REVISION_LABELS.markdownSource);
        await read.settle(respond(200, answer([named(0, A, "Seen chart")])));
        await until(() => !approveButton(host).disabled, "Approve is back");
        if (back) {
          await openTab(host, REVISION_LABELS.document);
          await until(() => host.textContent.includes("Seen chart"), "drawn");
        }
        await approveNow(host);
        assert.equal(sent[0].publishedChartsDigest, back ? DIGEST : undefined);
      },
    );
  }
});

test("Approve waits only while the charts load; after a failed read it goes without them", async () => {
  const read = deferred();
  await reviewed(
    () => read.promise,
    async (host, { sent }) => {
      await openTab(host, REVIEW_LABELS.submitted);
      await until(() => approveButton(host).disabled, "Approve waits");
      assert.ok(host.textContent.includes(L.waiting));
      // Leaving the text lets go of it.
      await openTab(host, REVIEW_LABELS.changes);
      assert.equal(approveButton(host).disabled, false);
      await openTab(host, REVIEW_LABELS.submitted);
      assert.equal(approveButton(host).disabled, true);
      await read.settle(refusal(503, "store-unavailable"));
      await until(() => !approveButton(host).disabled, "Approve is back");
      assert.ok(host.textContent.includes(L.approveWithout));
      await approveNow(host);
      assert.equal("publishedChartsDigest" in sent[0], false);
    },
  );
});

/** The reviewer's own comment, typed. */
const write = (host, text) =>
  act(async () => {
    const note = host.querySelector("#managed-decision-comment");
    Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set.call(note, text);
    note.dispatchEvent(new window.Event("input", { bubbles: true }));
  });

test("a read that is never answered fails in time: Approve is free, and a late answer never lands", async () => {
  const read = deferred();
  const limits = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, ms, ...args) => {
    if (ms !== LOADER_TIMEOUT_MS) return realSetTimeout(callback, ms, ...args);
    limits.push(callback);
    return realSetTimeout(() => undefined, 0);
  };
  try {
    await reviewed(
      () => read.promise,
      async (host, { sent, asked }) => {
        limits.length = 0;
        await openTab(host, REVIEW_LABELS.submitted);
        await until(() => approveButton(host).disabled, "Approve waits");
        assert.equal(limits.length, 1);
        await act(async () => limits[0]());
        await tick();
        assert.equal(asked[0].signal.aborted, true);
        assert.equal(said(host), L.failed);
        assert.ok(button(host, L.retry), "the way to try again");
        assert.equal(approveButton(host).disabled, false);
        await read.settle(respond(200, answer([named(0, A, "Too late")])));
        await tick();
        assert.doesNotMatch(host.textContent, /Too late/);
        assert.equal(said(host), L.failed);
        await approveNow(host);
        assert.equal("publishedChartsDigest" in sent[0], false);
      },
    );
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test("after a conflict: a reload, the note kept, the charts read again, and their new fingerprint sent", async () => {
  await reviewed(
    async (_url, call) =>
      call === 1
        ? seen()
        : respond(
            200,
            answer([named(0, A, "Newer chart")], {
              publishedChartsDigest: LATER,
            }),
          ),
    async (host, { sent, asked, reads }) => {
      await openTab(host, REVIEW_LABELS.submitted);
      await until(() => host.textContent.includes("Seen chart"), "the chart");
      await write(host, "Looks right to me.");
      await approveNow(host);
      const dialog = document.querySelector('[data-slot="managed-decision"]');
      await until(
        () => dialog.textContent.includes(L.changedSince),
        "what happened",
      );
      await click(button(dialog, REVIEW_LABELS.reload));
      await until(
        () => host.textContent.includes("Newer chart"),
        "the text opens again with the charts as they are now",
      );
      assert.deepEqual([reads(), asked.length], [2, 2]);
      assert.equal(
        host.querySelector("#managed-decision-comment").value,
        "Looks right to me.",
      );
      await approveNow(host);
      assert.deepEqual(
        sent.map((input) => [
          input.publishedChartsDigest,
          input.comment,
          input.tag,
        ]),
        [
          [DIGEST, "Looks right to me.", '"1"'],
          [LATER, "Looks right to me.", '"1"'],
        ],
      );
    },
    (attempt) => (attempt === 1 ? conflict() : null),
  );
});

// ── A suggestion for a published document: the comparison ─────────────────────────────────

const DOC = uuid(750);
const PUBLICATION = uuid(751);
const LIVE = uuid(752);
const PINNED = { [LIVE]: uuid(753), [REVISION]: uuid(754) };
const PINNED_HEADLINES = {
  [PINNED[LIVE]]: "Pinned with the published text",
  [PINNED[REVISION]]: "Pinned with the submitted text",
};
/** What a comparison reads, and which revisions' pins were asked for. */
function comparison() {
  const pins = [];
  replacePartReader({
    peek: () => undefined,
    read: async (part) => ({
      text: chartText(PINNED_HEADLINES[part.revisionId]),
    }),
  });
  const rest = {
    getPublication: async () => ({
      id: PUBLICATION,
      documentId: DOC,
      revisionId: LIVE,
      number: 1,
    }),
    getDocumentViews: async () => {
      throw new Error("no views");
    },
    historyCompare: async (_id, from, to) => ({
      fromRevisionId: from,
      toRevisionId: to,
      semanticStatus: "unavailable",
      summary: {
        added: 0,
        changed: 0,
        removed: 0,
        linesAdded: 1,
        linesRemoved: 0,
        resolvedThreads: 0,
      },
      structured: [],
      structuredTruncated: false,
      hunks: [],
      hunksTruncated: false,
      visual: { before: null, after: null, marks: [] },
      resolvedThreads: [],
    }),
    getRevision: async (_id, revisionId) => ({
      id: revisionId,
      documentId: DOC,
      yaml: textOf(A),
      diagnostics: [],
      createdAt: "2026-12-30T10:00:00.000Z",
      author: { id: uuid(713), displayName: "Ada" },
    }),
    documentReferences: async (_id, revisionId, view) => {
      pins.push([revisionId, view]);
      return {
        view,
        documentId: DOC,
        revisionId,
        publicationId: null,
        changedSinceApproval: 0,
        embeds: [
          {
            directive: 0,
            name: "chart-asset",
            reference: `ws/${A}`,
            status: "draft",
            target: {
              documentId: A,
              revisionId: PINNED[revisionId],
              publicationId: null,
              kind: "chart",
              title: "Saved chart title",
            },
          },
        ],
      };
    },
  };
  return { pins, rest };
}
const sides = (scope) => [
  ...scope.querySelectorAll('[data-slot="managed-revision-preview"]'),
];
const provenance = (side) =>
  side.querySelector('[data-slot="preview-provenance"]').textContent;
const selected = (host) =>
  [
    ...host.querySelectorAll(
      `[aria-label="${COMPARE_LABELS.tabs}"] [role="tab"]`,
    ),
  ].find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
const hasTab = (host, label) =>
  [...host.querySelectorAll('[role="tab"]')].some(
    (tab) => tab.textContent === label,
  );
/** `reviewed` for a suggestion whose base is published. */
async function suggested(chartsRoute, run, approve, changed = {}) {
  const { pins, rest } = comparison();
  await reviewed(
    chartsRoute,
    async (host, seenSoFar) => {
      await until(() => hasTab(host, COMPARE_LABELS.visual), "the comparison");
      await run(host, { ...seenSoFar, pins });
    },
    approve,
    {
      proposal: {
        targetDocumentId: DOC,
        targetFolderId: null,
        expectedPublicationId: PUBLICATION,
      },
      rest: { ...rest, ...changed },
    },
  );
}

test("the comparison draws the submitted side as the approval publishes it, the other from its pins", async () => {
  await suggested(seen, async (host, { asked, pins }) => {
    await openTab(host, COMPARE_LABELS.structured);
    await openTab(host, COMPARE_LABELS.text);
    assert.equal(asked.length, 0, "the other tabs read nothing");
    await openTab(host, COMPARE_LABELS.visual);
    await until(
      () =>
        sides(host)[0].textContent.includes(PINNED_HEADLINES[PINNED[LIVE]]) &&
        sides(host)[1].textContent.includes("Seen chart"),
      "both sides",
    );
    assert.doesNotMatch(
      host.textContent,
      new RegExp(PINNED_HEADLINES[PINNED[REVISION]]),
    );
    assert.deepEqual(pins, [[LIVE, "pinned"]]);
    assert.equal(asked.length, 1);
    assert.equal(provenance(sides(host)[0]), PREVIEW_LABELS.markdownCharts);
    assert.equal(provenance(sides(host)[1]), PREVIEW_LABELS.markdownApproval);
  });
});

test("the approval names the charts the comparison showed, also from another tab", async () => {
  await suggested(seen, async (host, { sent }) => {
    await openTab(host, COMPARE_LABELS.visual);
    await until(() => host.textContent.includes("Seen chart"), "the chart");
    await openTab(host, COMPARE_LABELS.text);
    await approveNow(host);
    assert.equal(sent[0].publishedChartsDigest, DIGEST);
  });
});

test("leaving the Visual tab while it loads frees Approve, and nothing is named", async () => {
  const read = deferred();
  await suggested(
    () => read.promise,
    async (host, { sent, asked }) => {
      await openTab(host, COMPARE_LABELS.visual);
      await until(() => approveButton(host).disabled, "Approve waits");
      await openTab(host, COMPARE_LABELS.text);
      assert.equal(asked[0].signal.aborted, true);
      await approveNow(host);
      assert.equal("publishedChartsDigest" in sent[0], false);
    },
  );
});

test("Swap while it loads: the submitted side moves, Approve is not held by the left read, and its late answer is not named", async () => {
  const first = deferred();
  const second = deferred();
  await suggested(
    (_url, call) => (call === 1 ? first.promise : second.promise),
    async (host, { sent, asked }) => {
      await openTab(host, COMPARE_LABELS.visual);
      await until(() => approveButton(host).disabled, "Approve waits");
      await click(host.querySelector('[data-slot="compare-swap"]'));
      await until(() => asked.length === 2, "the read after the swap");
      assert.equal(asked[0].signal.aborted, true);
      assert.equal(selected(host), COMPARE_LABELS.visual);
      await first.settle(respond(200, answer([named(0, A, "Late chart")])));
      await tick();
      assert.doesNotMatch(host.textContent, /Late chart/);
      await second.settle(
        respond(
          200,
          answer([named(0, A, "Seen chart")], { publishedChartsDigest: LATER }),
        ),
      );
      await until(
        () =>
          sides(host)[0]?.textContent.includes("Seen chart") &&
          sides(host)[1].textContent.includes(PINNED_HEADLINES[PINNED[LIVE]]),
        "the submitted text on the left",
      );
      assert.equal(asked.length, 2);
      await approveNow(host);
      assert.equal(sent[0].publishedChartsDigest, LATER);
    },
  );
});

test("after a conflict in the comparison: the Visual tab again, its new charts, and the note kept", async () => {
  await suggested(
    async (_url, call) =>
      call === 1
        ? seen()
        : respond(
            200,
            answer([named(0, A, "Newer chart")], {
              publishedChartsDigest: LATER,
            }),
          ),
    async (host, { sent, asked }) => {
      assert.equal(selected(host), COMPARE_LABELS.text);
      await openTab(host, COMPARE_LABELS.visual);
      await until(() => host.textContent.includes("Seen chart"), "the chart");
      await write(host, "Looks right to me.");
      await approveNow(host);
      const dialog = document.querySelector('[data-slot="managed-decision"]');
      await until(
        () => dialog.textContent.includes(L.changedSince),
        "what happened",
      );
      await click(button(dialog, REVIEW_LABELS.reload));
      await until(
        () => sides(host)[1]?.textContent.includes("Newer chart"),
        "the comparison opens again where they looked",
      );
      assert.equal(selected(host), COMPARE_LABELS.visual);
      assert.equal(asked.length, 2, "one read for each opening");
      assert.equal(
        host.querySelector("#managed-decision-comment").value,
        "Looks right to me.",
      );
      await approveNow(host);
      assert.deepEqual(
        sent.map((input) => input.publishedChartsDigest),
        [DIGEST, LATER],
      );
    },
    (attempt) => (attempt === 1 ? conflict() : null),
  );
});

const unavailable = () => refusal(503, "store-unavailable");
const dialogOf = () => document.querySelector('[data-slot="managed-decision"]');
/** Approves, is stopped by the server, and presses Reload. */
async function stoppedThenReload(host) {
  await approveNow(host);
  await until(
    () => dialogOf().textContent.includes(L.changedSince),
    "what happened",
  );
  await click(button(dialogOf(), REVIEW_LABELS.reload));
}

test("between Reload and the new answer, Approve sends the fingerprint that was shown", async () => {
  for (const slow of ["getPublication", "historyCompare"]) {
    const { rest } = comparison();
    const held = deferred();
    let calls = 0;
    await suggested(
      seen,
      async (host, { sent, asked }) => {
        await openTab(host, COMPARE_LABELS.visual);
        await until(() => host.textContent.includes("Seen chart"), "the chart");
        await stoppedThenReload(host);
        await until(() => calls === 2 && approveButton(host), "the reload");
        await tick();
        assert.equal(asked.length, 1, "no chart is read yet");
        assert.ok(
          host.textContent.includes(COMPARE_LABELS.loading),
          "the row says that it loads",
        );
        await approveNow(host);
        assert.deepEqual(
          sent.map((input) => input.publishedChartsDigest),
          [DIGEST, DIGEST],
          slow,
        );
      },
      () => conflict(),
      {
        [slow]: (...args) => {
          calls += 1;
          return calls === 1 ? rest[slow](...args) : held.promise;
        },
      },
    );
  }
});

test("shown, then left while it loads again after Swap or a reopened tab: the fingerprint is still sent", async () => {
  const swap = (host) =>
    click(host.querySelector('[data-slot="compare-swap"]'));
  const reopen = async (host) => {
    await openTab(host, COMPARE_LABELS.text);
    await openTab(host, COMPARE_LABELS.visual);
  };
  for (const again of [swap, reopen]) {
    const second = deferred();
    await suggested(
      (_url, call) => (call === 1 ? seen() : second.promise),
      async (host, { sent, asked }) => {
        await openTab(host, COMPARE_LABELS.visual);
        await until(() => host.textContent.includes("Seen chart"), "the chart");
        await again(host);
        await until(() => asked.length === 2, "the second read");
        assert.equal(approveButton(host).disabled, true, "it waits");
        await openTab(host, COMPARE_LABELS.text);
        await approveNow(host);
        assert.equal(sent[0].publishedChartsDigest, DIGEST);
      },
    );
  }
});

test("shown, then a second read that fails: the fingerprint is still sent, and nothing says they saw no chart", async () => {
  for (const fails of [unavailable, () => refusal(404, "not-found")])
    await reviewed(
      async (_url, call) => (call === 1 ? seen() : fails()),
      async (host, { sent, asked }) => {
        await openTab(host, REVIEW_LABELS.submitted);
        await until(() => host.textContent.includes("Seen chart"), "the chart");
        await openTab(host, REVIEW_LABELS.changes);
        await openTab(host, REVIEW_LABELS.submitted);
        await until(
          () => asked.length === 2 && !approveButton(host).disabled,
          "the failure",
        );
        assert.ok(!host.textContent.includes(L.approveWithout));
        await approveNow(host);
        assert.equal(sent[0].publishedChartsDigest, DIGEST);
      },
    );
});

test("stopped, reloaded, and the charts cannot be read: the fingerprint is released, and the page says so", async () => {
  for (const fails of [unavailable, () => refusal(404, "not-found")])
    await reviewed(
      async (_url, call) => (call === 1 ? seen() : fails()),
      async (host, { sent }) => {
        await openTab(host, REVIEW_LABELS.submitted);
        await until(() => host.textContent.includes("Seen chart"), "the chart");
        await stoppedThenReload(host);
        await until(
          () => host.textContent.includes(L.approveWithout),
          "what the approval would miss",
        );
        await approveNow(host);
        assert.equal(sent[0].publishedChartsDigest, DIGEST);
        assert.equal("publishedChartsDigest" in sent[1], false);
      },
      (attempt) => (attempt === 1 ? conflict() : null),
    );
});

test("where the comparison cannot be read after a stopped approval, the review's own body shows the charts again", async () => {
  const { rest } = comparison();
  let compared = 0;
  await suggested(
    async (_url, call) =>
      call === 1
        ? seen()
        : respond(
            200,
            answer([named(0, A, "Newer chart")], {
              publishedChartsDigest: LATER,
            }),
          ),
    async (host, { sent }) => {
      await openTab(host, COMPARE_LABELS.visual);
      await until(() => host.textContent.includes("Seen chart"), "the chart");
      await stoppedThenReload(host);
      await until(
        () => host.textContent.includes("Newer chart"),
        "the charts as they are now",
      );
      assert.ok(hasTab(host, REVIEW_LABELS.submitted));
      await approveNow(host);
      assert.deepEqual(
        sent.map((input) => input.publishedChartsDigest),
        [DIGEST, LATER],
      );
    },
    (attempt) => (attempt === 1 ? conflict() : null),
    {
      historyCompare: async (...args) => {
        compared += 1;
        if (compared > 1) throw new Error("no comparison");
        return rest.historyCompare(...args);
      },
    },
  );
});

test("a published version that never answers does not keep the row waiting", async () => {
  const limits = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, ms, ...args) => {
    if (ms !== LOADER_TIMEOUT_MS) return realSetTimeout(callback, ms, ...args);
    limits.push(callback);
    return realSetTimeout(() => undefined, 0);
  };
  try {
    await reviewed(
      seen,
      async (host) => {
        assert.ok(host.textContent.includes(COMPARE_LABELS.loading));
        assert.equal(hasTab(host, REVIEW_LABELS.submitted), false);
        await act(async () => limits.forEach((limit) => limit()));
        await until(
          () => hasTab(host, REVIEW_LABELS.submitted),
          "the review's own body",
        );
      },
      undefined,
      {
        proposal: {
          targetDocumentId: DOC,
          targetFolderId: null,
          expectedPublicationId: PUBLICATION,
        },
        rest: {
          ...comparison().rest,
          getPublication: () => new Promise(() => undefined),
        },
      },
    );
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test("charts that are not loaded yet are counted beside Approve, which stays free", async () => {
  await reviewed(
    async (_url, call) =>
      call === 1
        ? respond(
            200,
            answer([named(0, A, "First part"), neutral(1, "not-loaded")], PART),
          )
        : respond(
            200,
            answer([neutral(0, "not-loaded"), named(1, B, "Second part")]),
          ),
    async (host, { sent }) => {
      await openTab(host, REVIEW_LABELS.submitted);
      await until(
        () => host.textContent.includes(L.notShown(1)),
        "what was not shown",
      );
      assert.equal(approveButton(host).disabled, false);
      await click(button(host, L.more));
      await until(
        () => !host.textContent.includes(L.notShown(1)),
        "all was shown",
      );
      await approveNow(host);
      assert.equal(sent[0].publishedChartsDigest, DIGEST);
    },
    undefined,
    { yaml: textOf(A, B) },
  );
});

test("the comparison speaks of readers only once a chart is drawn from the answer", async () => {
  const read = deferred();
  await suggested(
    (_url, call) =>
      call === 1
        ? read.promise
        : respond(
            200,
            answer([named(0, A, "x", { readsTable: true, yaml: TABLE_CHART })]),
          ),
    async (host, { asked }) => {
      await openTab(host, COMPARE_LABELS.visual);
      await until(() => asked.length === 1, "the read");
      const now = () => provenance(sides(host)[1]);
      assert.equal(now(), PREVIEW_LABELS.markdown, "while it loads");
      await read.settle(unavailable());
      await until(() => button(host, L.retry), "the failure");
      assert.equal(now(), PREVIEW_LABELS.markdown, "after a failure");
      await click(button(host, L.retry));
      // The place of a chart that reads a table asks for its rows.
      await until(
        () => places(host).includes(L.rowsUnavailable),
        "its sentence",
      );
      assert.equal(now(), PREVIEW_LABELS.markdown, "rows not shown");
    },
    undefined,
    { readChartRows: async () => ({ status: "unavailable" }) },
  );
});

test("after an approval the next look opens on the first tab again", async () => {
  await suggested(
    seen,
    async (host) => {
      await openTab(host, COMPARE_LABELS.visual);
      await until(() => host.textContent.includes("Seen chart"), "the chart");
      await stoppedThenReload(host);
      await until(
        () => selected(host) === COMPARE_LABELS.visual,
        "where they looked",
      );
      await until(() => approveButton(host)?.disabled === false, "Approve");
      await approveNow(host);
      await until(
        () => selected(host) === COMPARE_LABELS.text,
        "the first tab again",
      );
    },
    (attempt) => (attempt === 1 ? conflict() : null),
  );
});

// A guard, not a proof: it passes without the source in the comparison too.
test("History's comparison of the same versions draws both from their pins and never asks the review's route", async () => {
  const { pins, rest } = comparison();
  const asked = pageClient(seen, rest);
  await mounted(async (_host, show) => {
    await show(
      h(CompareReview, {
        open: true,
        onOpenChange: () => undefined,
        document: {
          id: DOC,
          title: "Report",
          kind: "doc",
          headRevisionId: REVISION,
        },
        etag: '"1"',
        canRestore: false,
        pair: { from: LIVE, to: REVISION },
        onPairChange: () => undefined,
        onRestored: () => undefined,
      }),
    );
    await until(
      () => hasTab(document, COMPARE_LABELS.visual),
      "the comparison",
    );
    await openTab(document, COMPARE_LABELS.visual);
    await until(
      () =>
        sides(document)[0].textContent.includes(
          PINNED_HEADLINES[PINNED[LIVE]],
        ) &&
        sides(document)[1].textContent.includes(
          PINNED_HEADLINES[PINNED[REVISION]],
        ),
      "both pinned versions",
    );
  });
  assert.equal(asked.length, 0);
  assert.deepEqual(pins.map(([id]) => id).sort(), [LIVE, REVISION].sort());
});

// ── The comparison's own read has a time limit ────────────────────────────────────────────

/** `run` with the read limit held: `limits` are the deadlines started, each fired by hand. */
async function heldLimits(run) {
  const limits = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, ms, ...args) => {
    if (ms !== LOADER_TIMEOUT_MS) return realSetTimeout(callback, ms, ...args);
    limits.push(callback);
    return realSetTimeout(() => undefined, 0);
  };
  try {
    await run(limits);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
}
const expire = async (limits) => {
  await act(async () => limits.splice(0).forEach((limit) => limit()));
  await tick();
};
/**
 * The comparison's three reads, each held until the test answers it; `late()` answers those of
 * the first round. `signals` are what they were given.
 */
function heldComparison() {
  const { rest } = comparison();
  const signals = [];
  const held = [];
  const holding = new Set([1]);
  let round = 0;
  const hold = (read, args, signal) => {
    signals.push(signal);
    if (!holding.has(round)) return read(...args);
    const answer = deferred();
    held.push(() => answer.settle(read(...args)));
    return answer.promise;
  };
  return {
    signals,
    holding,
    late: async () => {
      for (const settle of held.splice(0, 3)) await settle();
      await tick();
    },
    rest: {
      ...rest,
      historyCompare: (id, from, to, signal) => {
        round += 1;
        return hold(rest.historyCompare, [id, from, to], signal);
      },
      getRevision: (id, revisionId, signal) =>
        hold(rest.getRevision, [id, revisionId], signal),
    },
  };
}
const historyDialog = () =>
  h(CompareReview, {
    open: true,
    onOpenChange: () => undefined,
    document: {
      id: DOC,
      title: "Report",
      kind: "doc",
      headRevisionId: REVISION,
    },
    etag: '"1"',
    canRestore: false,
    pair: { from: LIVE, to: REVISION },
    onPairChange: () => undefined,
    onRestored: () => undefined,
  });

test("a comparison never answered fails in time, a late answer changes nothing, and Try again reads anew", async () => {
  const reads = heldComparison();
  pageClient(seen, reads.rest);
  await heldLimits(async (limits) => {
    await mounted(async (_host, show) => {
      await show(historyDialog());
      await tick();
      assert.ok(document.body.textContent.includes(COMPARE_LABELS.loading));
      assert.equal(limits.length, 1, "one limit for the three reads");
      assert.equal(reads.signals.length, 3);
      await expire(limits);
      const failed = () => {
        assert.ok(document.body.textContent.includes(COMPARE_LABELS.failed));
        assert.ok(document.body.textContent.includes(LOADER_LABELS.timedOut));
        assert.ok(button(document.body, COMPARE_LABELS.retry), "Try again");
        assert.equal(hasTab(document, COMPARE_LABELS.visual), false);
      };
      failed();
      assert.deepEqual(
        reads.signals.map((signal) => signal.aborted),
        [true, true, true],
      );
      await reads.late();
      failed();
      await click(button(document.body, COMPARE_LABELS.retry));
      await until(
        () => hasTab(document, COMPARE_LABELS.visual),
        "the comparison",
      );
      assert.equal(limits.length, 1, "a new limit");
      await expire(limits);
      assert.ok(hasTab(document, COMPARE_LABELS.visual), "it stays");
    });
  });
});

test("closing or changing the pair before the limit shows no error, and the old limit changes nothing", async () => {
  const reads = heldComparison();
  pageClient(seen, reads.rest);
  let state;
  const Probe = ({ active, from }) => {
    state = useCompareReview({
      documentId: DOC,
      kind: "doc",
      pair: { from, to: REVISION },
      active,
    });
    return null;
  };
  await heldLimits(async (limits) => {
    await mounted(async (_host, show) => {
      await show(h(Probe, { active: true, from: LIVE }));
      await show(h(Probe, { active: false, from: LIVE }));
      assert.deepEqual(
        reads.signals.map((signal) => signal.aborted),
        [true, true, true],
      );
      const closed = state.result;
      await expire(limits);
      await reads.late();
      assert.equal(state.result, closed);
      assert.equal(closed.kind, "loading");
      // Another pair: the first one's limit and late answer never land on it.
      reads.holding.clear();
      reads.holding.add(2);
      await show(h(Probe, { active: true, from: LIVE }));
      await show(h(Probe, { active: true, from: uuid(760) }));
      await until(() => state.result.kind === "ready", "the newer comparison");
      const newer = state.result;
      await expire(limits);
      await reads.late();
      assert.equal(state.result, newer);
    });
  });
});

test("where the comparison is never answered after a stopped approval, the review's own body shows the charts again", async () => {
  const { rest } = comparison();
  let compared = 0;
  await heldLimits(async (limits) => {
    await suggested(
      async (_url, call) =>
        call === 1
          ? seen()
          : respond(
              200,
              answer([named(0, A, "Newer chart")], {
                publishedChartsDigest: LATER,
              }),
            ),
      async (host, { sent }) => {
        await openTab(host, COMPARE_LABELS.visual);
        await until(() => host.textContent.includes("Seen chart"), "the chart");
        await stoppedThenReload(host);
        await until(() => compared === 2, "the comparison is read again");
        assert.ok(host.textContent.includes(COMPARE_BODY_LABELS.loading));
        await expire(limits);
        await until(
          () => host.textContent.includes("Newer chart"),
          "the charts as they are now",
        );
        assert.ok(hasTab(host, REVIEW_LABELS.submitted));
        await approveNow(host);
        assert.deepEqual(
          sent.map((input) => input.publishedChartsDigest),
          [DIGEST, LATER],
        );
      },
      (attempt) => (attempt === 1 ? conflict() : null),
      {
        historyCompare: (...args) => {
          compared += 1;
          return compared > 1
            ? new Promise(() => undefined)
            : rest.historyCompare(...args);
        },
      },
    );
  });
});

// ── A comparison that could not be loaded, in the review ──────────────────────────────────

/** A time limit of its own, so that a wait that never ends fails by name. */
const LIMIT = { timeout: 60_000 };
const SUGGESTION = {
  targetDocumentId: DOC,
  targetFolderId: null,
  expectedPublicationId: PUBLICATION,
};
const comparisonFailed = (host) =>
  host.textContent.includes(REVIEWS_MODAL_LABELS.comparisonFailed);
/** The "Try again" of the comparison; the threads beside the review have one of their own. */
const compareRetry = (host) => {
  const row = host.querySelector(
    `[role="group"][aria-label="${REVIEWS_MODAL_LABELS.comparison}"]`,
  );
  return row ? button(row, REVIEW_LABELS.retry) : undefined;
};

test(
  "a comparison that fails or is never answered is said to be missing, over the review's own one",
  LIMIT,
  async () => {
    for (const [historyCompare, why] of [
      [
        async () => {
          throw new ManagedApiError(503, "service-unavailable", "No.", "r");
        },
        null,
      ],
      [() => new Promise(() => undefined), LOADER_LABELS.timedOut],
    ])
      await heldLimits((limits) =>
        reviewed(
          seen,
          async (host, { sent }) => {
            await until(() => limits.length > 0, "the read");
            if (why) {
              await until(
                () => host.textContent.includes(COMPARE_BODY_LABELS.loading),
                "the comparison loads",
              );
              await tick();
              assert.ok(!comparisonFailed(host));
              await expire(limits);
            }
            await until(() => comparisonFailed(host), "what is missing");
            if (why) assert.ok(host.textContent.includes(why));
            assert.ok(compareRetry(host), "Try again");
            // The review's own comparison is there and works; Approve is as before.
            await openTab(host, REVIEW_LABELS.submitted);
            await until(
              () => host.textContent.includes("Seen chart"),
              "the chart",
            );
            await approveNow(host);
            assert.equal(sent[0].publishedChartsDigest, DIGEST);
          },
          undefined,
          {
            proposal: SUGGESTION,
            rest: { ...comparison().rest, historyCompare },
          },
        ),
      );
  },
);

test(
  "Try again reads the comparison anew, keeps the review's own one meanwhile, and the focus",
  LIMIT,
  async () => {
    const { rest } = comparison();
    const answers = [deferred(), deferred()];
    let asked = 0;
    await reviewed(
      seen,
      async (host) => {
        await until(() => comparisonFailed(host), "what is missing");
        await openTab(host, REVIEW_LABELS.submitted);
        const again = async () => {
          const retry = compareRetry(host);
          retry.focus();
          await click(retry);
          await tick();
          assert.ok(!compareRetry(host), "the panel has left");
          assert.ok(host.textContent.includes(COMPARE_BODY_LABELS.loading));
          assert.ok(hasTab(host, REVIEW_LABELS.submitted), "still usable");
          kept();
        };
        const kept = () =>
          assert.equal(
            document.activeElement?.getAttribute("aria-label"),
            REVIEWS_MODAL_LABELS.comparison,
            "the focus is on the row",
          );
        await again();
        // It fails once more, then it is there.
        await answers[0].settle(Promise.reject(new Error("no comparison")));
        await until(() => compareRetry(host), "the panel again");
        kept();
        await again();
        await answers[1].settle(rest.historyCompare(DOC, LIVE, REVISION));
        await until(
          () => hasTab(host, COMPARE_LABELS.visual),
          "the comparison",
        );
        assert.ok(!comparisonFailed(host));
        assert.equal(hasTab(host, REVIEW_LABELS.submitted), false);
        kept();
        assert.equal(asked, 3);
      },
      undefined,
      {
        proposal: SUGGESTION,
        rest: {
          ...rest,
          historyCompare: async () => {
            asked += 1;
            if (asked === 1) throw new Error("no comparison");
            return answers[asked - 2].promise;
          },
        },
      },
    );
  },
);

test(
  "where the document does not hold both versions, or none is published, nothing is said to be missing",
  LIMIT,
  async () => {
    const refused = {
      proposal: SUGGESTION,
      rest: {
        ...comparison().rest,
        historyCompare: async () => {
          throw new ManagedApiError(404, "not-found", "Not found.", "r");
        },
      },
    };
    for (const given of [refused, {}])
      await reviewed(
        seen,
        async (host) => {
          await until(
            () => hasTab(host, REVIEW_LABELS.submitted),
            "the review's own comparison",
          );
          assert.ok(!comparisonFailed(host));
          assert.ok(!compareRetry(host));
        },
        undefined,
        given,
      );
  },
);

test(
  "a comparison that arrives takes over a focus inside the one it replaces, and no other",
  LIMIT,
  async () => {
    const { rest } = comparison();
    for (const inside of [true, false]) {
      const second = deferred();
      let asked = 0;
      await reviewed(
        seen,
        async (host) => {
          await until(() => compareRetry(host), "the panel");
          await click(compareRetry(host));
          await tick();
          const own = [...host.querySelectorAll('[role="tab"]')].find(
            (tab) => tab.textContent === REVIEW_LABELS.changes,
          );
          const note = host.querySelector("textarea");
          await act(async () => (inside ? own : note).focus());
          await second.settle(rest.historyCompare(DOC, LIVE, REVISION));
          await until(
            () => hasTab(host, COMPARE_LABELS.visual),
            "the comparison",
          );
          const active = document.activeElement;
          if (inside)
            assert.equal(
              active?.getAttribute("aria-label"),
              REVIEWS_MODAL_LABELS.comparison,
              "on the row",
            );
          else assert.ok(active === note, "left where it was");
        },
        undefined,
        {
          proposal: SUGGESTION,
          rest: {
            ...rest,
            historyCompare: async () => {
              asked += 1;
              if (asked === 1) throw new Error("no comparison");
              return second.promise;
            },
          },
        },
      );
    }
  },
);

test(
  "a comparison the server cannot make is said to be missing, without a second try",
  LIMIT,
  async () => {
    for (const status of [400, 422])
      await reviewed(
        seen,
        async (host) => {
          await until(() => comparisonFailed(host), "what is missing");
          assert.ok(!compareRetry(host), "no Try again");
          assert.ok(hasTab(host, REVIEW_LABELS.submitted), "the own one");
        },
        undefined,
        {
          proposal: SUGGESTION,
          rest: {
            ...comparison().rest,
            historyCompare: async () => {
              throw new ManagedApiError(status, "invalid-request", "No.", "r");
            },
          },
        },
      );
  },
);

test(
  "a kind without that comparison says nothing when the published version cannot be read",
  LIMIT,
  async () => {
    let asked = 0;
    await reviewed(
      seen,
      async (host) => {
        await until(() => asked > 0, "the read of the published version");
        await tick();
        await until(
          () => hasTab(host, REVIEW_LABELS.submitted),
          "the review's own comparison",
        );
        assert.ok(!comparisonFailed(host));
        assert.ok(!compareRetry(host), "no Try again");
        assert.ok(!host.textContent.includes(COMPARE_BODY_LABELS.loading));
      },
      undefined,
      {
        proposal: { ...SUGGESTION, kind: "story" },
        rest: {
          ...comparison().rest,
          getPublication: async () => {
            asked += 1;
            throw new ManagedApiError(503, "store-unavailable", "No.", "r");
          },
        },
      },
    );
  },
);

test(
  "a published version that cannot be read is a missing comparison too, and can be tried again",
  LIMIT,
  async () => {
    const { rest } = comparison();
    const second = deferred();
    let asked = 0;
    await reviewed(
      seen,
      async (host) => {
        await until(() => compareRetry(host), "the panel");
        assert.ok(comparisonFailed(host));
        assert.ok(hasTab(host, REVIEW_LABELS.submitted), "the own one");
        await click(compareRetry(host));
        await tick();
        assert.ok(!comparisonFailed(host));
        assert.ok(hasTab(host, REVIEW_LABELS.submitted), "still usable");
        assert.equal(
          document.activeElement?.getAttribute("aria-label"),
          REVIEWS_MODAL_LABELS.comparison,
          "the focus is on the row",
        );
        await second.settle(rest.getPublication());
        await until(
          () => hasTab(host, COMPARE_LABELS.visual),
          "the comparison",
        );
        assert.equal(asked, 2);
      },
      undefined,
      {
        proposal: SUGGESTION,
        rest: {
          ...rest,
          getPublication: async () => {
            asked += 1;
            if (asked === 1)
              throw new ManagedApiError(503, "store-unavailable", "No.", "r");
            return second.promise;
          },
        },
      },
    );
  },
);
