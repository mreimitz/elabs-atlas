/**
 * DG-593: the review page shows the rows of a chart that go out with a request, and a chart in
 * Public says from when its rows are. Each place of the design: loading, rows, a chart the
 * approval would refuse, a chart that cannot be drawn, rows that cannot be shown, a failed read
 * and the author who may not open the table, and what each does to the approval's count. The
 * answers are read through the client's own guard.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { managedValidator, uuid } from "./helpers/managed-ui-fixtures.mjs";
import {
  CHART_DOC,
  CHART_PUBLICATION,
  CHART_REVISION,
  DATED_CHART,
  rowsAnswer,
  withClosedColumn,
} from "./helpers/chart-rows-answers.mjs";
import { TABLE_CHART } from "./helpers/table-chart.mjs";
import { cannotPublish } from "../../server/managed/chart-copy-rows.mjs";
import { blockingChartChecks } from "../../server/managed/chart-publish-checks.mjs";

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
const SHEET = `${root}src/managed/figures/chart-figure-sheet.tsx`;
const sheetCode = Promise.withResolvers();
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
    {
      // `revision-body.tsx?held` is the page with the code of its sheet held back.
      name: "held-sheet",
      enforce: "pre",
      resolveId: (id, importer) =>
        id.endsWith("/chart-figure-sheet") && importer?.endsWith("?held")
          ? "\0held-sheet"
          : null,
      load: async (id) => {
        if (id !== "\0held-sheet") return null;
        await sheetCode.promise;
        return `export { default } from ${JSON.stringify(SHEET)}`;
      },
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);

const { APPROVAL_CHART_LABELS: L, parseApprovalCharts } = await load(
  "src/managed/approval-charts.ts",
);
const { rowsLines } = await load("src/managed/approval-chart-rows.ts");
const { CHART_ROWS_LABELS, loadChartRows, loadSubmittedRows } = await load(
  "src/managed/charts/chart-rows.ts",
);
const { TableChart } = await load("src/managed/charts/chart-rows-view.tsx");
const { useApprovalCharts, useOwnChartReview } = await load(
  "src/managed/approval-charts-view.tsx",
);
const { ManagedPublicationPage } = await load(
  "src/managed/publication-view.tsx",
);
const { RevisionBody } = await load("src/managed/revision-body.tsx");
const { ReviewEntry } = await load("src/reviews/proposal-entry.tsx");
const { REVIEW_LABELS } = await load("src/managed/reviews-view.tsx");
const { createManagedClient, ManagedApiError } = await load(
  "src/managed/client.ts",
);
const { parseChartRows } = await load("src/managed/guards.ts");
const { formatWhen } = await load("src/managed/session.ts");
const { configureManaged } = await load("src/managed/store.ts");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");

const A = uuid(701);
const PROPOSAL = uuid(710);
const REVISION = uuid(711);
const DIGEST = "a".repeat(64);
const AS_OF = "2027-01-02T14:05:00.000Z";
/** The reader's own format and time zone, written here and not taken from the app. */
const WHEN = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
}).format(new Date(AS_OF));
const DATE_LINE = `Rows as of ${WHEN}.`;
const READERS_LINE = `${DATE_LINE} Readers will see these rows.`;
const NEWER_LINE =
  "The table has newer rows. They are not part of this request.";
const NO_ROWS = "This request holds no rows for this chart.";
const REFUSED = "This chart cannot be published like this.";
const WAITING = "You can approve once the charts are loaded.";
const NOT_SHOWN = "1 chart has not been shown yet.";

/** An answer for the rows of a request, as the client hands it on. */
const fixedRows = (regions, more = {}) => {
  const { rowsVersion: _live, ...answer } = rowsAnswer(regions);
  return parseChartRows({ ...answer, asOf: AS_OF, ...more });
};
/** As its reviewer is told: the approval would take the chart. An author's answer has no such word. */
const requestRows = (regions, more = {}) =>
  fixedRows(regions, { cannotPublish: null, ...more });
const unavailable = (more = {}) =>
  parseChartRows({ status: "unavailable", ...more });

const validate = managedValidator("ApprovalCharts");
const named = (position, documentId, extra = {}) => ({
  position,
  state: "published-with-this",
  readsTable: true,
  documentId,
  revisionId: uuid(720 + position),
  contentHash: `sha256:${"c".repeat(64)}`,
  yaml: TABLE_CHART,
  ...extra,
});
function charts(entries) {
  const body = {
    charts: entries,
    total: entries.length,
    next: null,
    alongCharts: 0,
    publishedChartsDigest: DIGEST,
  };
  assert.ok(validate(body), JSON.stringify(validate.errors));
  return body;
}
const textOf = (...ids) =>
  `# Report\n\n${ids.map((id) => `::chart-asset{ref=ws/${id}}`).join("\n\n")}\n`;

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

const tick = () => act(() => new Promise((done) => setTimeout(done, 20)));
async function until(condition, what, ms = 30_000) {
  const deadline = Date.now() + ms;
  while (!condition() && Date.now() < deadline) await tick();
  assert.ok(condition(), what);
}
// Elements are compared with ===: a failed assert.equal would print the whole page tree.
const button = (scope, label) =>
  [...scope.querySelectorAll("button")].find(
    (node) => node.textContent === label,
  );
/** The chart's own "Try again": the comments beside the review have one too. */
const retryOf = (host) => {
  const frame = host.querySelector('[data-slot="approval-chart-rows"]');
  assert.ok(frame, "the chart's frame");
  return button(frame, "Try again");
};
const click = (node) =>
  act(async () => {
    node.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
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
const deferred = () => {
  let settle;
  const promise = new Promise((resolve) => (settle = resolve));
  return { promise, settle: (value) => act(async () => settle(value)) };
};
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

/** The texts of the places without a chart, line by line. */
const places = (host) =>
  [...host.querySelectorAll('[data-slot="approval-chart-place"]')].map((node) =>
    [...node.querySelector('[role="status"]').children].map(
      (child) => child.textContent,
    ),
  );
/** The lines under the drawn charts. */
const lines = (host) =>
  [...host.querySelectorAll('[data-slot="approval-chart-rows-line"]')].map(
    (node) => node.textContent,
  );
const drawn = (host) =>
  host.querySelectorAll('[data-part="chart-sheet"]').length;
const approveButton = (host) => button(host, REVIEW_LABELS.approve);
const says = (host, words) => host.textContent.includes(words);

/**
 * The review page of a submitted document that places `entries`, with its submitted tab open.
 * `rows(documentId, call)` answers each read of a chart's rows: an answer, an Error, or a promise.
 */
async function review(
  rows,
  run,
  { entries = [named(0, A)], proposal, open = true } = {},
) {
  const calls = [];
  const sent = [];
  const real = createManagedClient(
    async () =>
      new Response(JSON.stringify(charts(entries)), {
        headers: { "Content-Type": "application/json" },
      }),
  );
  const yaml = textOf(...entries.map((entry) => entry.documentId));
  configureManaged({
    client: {
      getProposalCharts: real.getProposalCharts,
      getReview: async () => ({
        value: reviewOf(yaml, proposal),
        etag: '"1"',
      }),
      readChartRows: async (documentId, shown, signal) => {
        calls.push({ documentId, shown, signal });
        const next = await rows(documentId, calls.length);
        if (next instanceof Error) throw next;
        return next;
      },
      approveProposal: async (_id, input) => {
        sent.push(input);
        return { value: { documentId: uuid(740), number: 1 }, etag: '"9"' };
      },
    },
  });
  const priorFetch = globalThis.fetch;
  // The threads beside the review have a client of their own; they are not this test's subject.
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "No.", code: "forbidden" }), {
      status: 403,
    });
  try {
    await mounted(async (host, show) => {
      await show(
        h(ReviewEntry, {
          selection: { kind: "proposal", id: PROPOSAL },
          subjectId: uuid(714),
        }),
      );
      await until(
        () => host.querySelector('[role="tab"]') !== null,
        "the review",
      );
      if (open) await openTab(host, REVIEW_LABELS.submitted);
      await run(host, { calls, sent });
    });
  } finally {
    globalThis.fetch = priorFetch;
  }
}

/** Approve is offered, and says `count` charts were not shown (or nothing about it). */
async function offered(host, count) {
  await until(
    () => approveButton(host) && !approveButton(host).disabled,
    "Approve is offered",
  );
  assert.equal(says(host, WAITING), false);
  assert.equal(
    says(host, NOT_SHOWN),
    count === 1,
    "the count of unseen charts",
  );
}

test("the loader asks for the request's rows and keeps what the route says of them", async () => {
  const calls = [];
  const client = (next) => ({
    readChartRows: async (documentId, shown) => {
      calls.push({ documentId, shown });
      return next;
    },
  });
  const target = {
    documentId: CHART_DOC,
    proposalId: PROPOSAL,
    text: TABLE_CHART,
  };
  const more = {
    notes: ["One is empty."],
    newerRows: true,
    cannotPublish: ["No."],
  };
  const result = await loadChartRows(target, {
    client: client(requestRows({ North: 61 }, more)),
  });
  assert.deepEqual(calls[0], {
    documentId: CHART_DOC,
    shown: { proposalId: PROPOSAL },
  });
  assert.equal(result.status, "chart");
  assert.deepEqual(result.facts, { asOf: AS_OF, ...more });
  // A chart that cannot be drawn keeps them too.
  const none = await loadChartRows(target, {
    client: client(requestRows({}, more)),
  });
  assert.equal(none.status, "problem");
  assert.deepEqual(none.facts, { asOf: AS_OF, ...more });
  const closed = await loadChartRows(target, {
    client: client(unavailable({ asOf: AS_OF, cannotPublish: ["Sent."] })),
  });
  assert.deepEqual(closed.facts.cannotPublish, ["Sent."]);
  assert.equal(closed.facts.asOf, AS_OF);
  // Live rows say nothing of it.
  const live = await loadChartRows(
    { documentId: CHART_DOC, revisionId: CHART_REVISION, text: TABLE_CHART },
    { client: client(rowsAnswer()) },
  );
  assert.equal("facts" in live, false);
});

test("the words of every result, with nothing but the server's sentences added", () => {
  assert.equal(formatWhen(AS_OF), WHEN);
  const facts = { asOf: AS_OF };
  assert.deepEqual(rowsLines({ status: "unavailable" }), [
    "The rows of this chart cannot be shown.",
  ]);
  assert.deepEqual(rowsLines({ status: "unavailable", facts }), [
    `${DATE_LINE} You cannot open this table, so the rows are not shown.`,
  ]);
  assert.deepEqual(
    rowsLines({
      status: "unavailable",
      facts: { asOf: AS_OF, cannotPublish: ["Send it again."] },
    }),
    [REFUSED, "Send it again.", DATE_LINE],
  );
  assert.deepEqual(
    rowsLines({
      status: "problem",
      problem: "empty",
      message: "The table has no rows for this chart.",
      facts,
    }),
    [NO_ROWS, DATE_LINE],
  );
  // None of the rows can be placed: that is another sentence, and stays.
  assert.deepEqual(
    rowsLines({
      status: "problem",
      problem: "empty",
      message: CHART_ROWS_LABELS.noneDrawn,
      facts,
    }),
    [CHART_ROWS_LABELS.noneDrawn, DATE_LINE],
  );
});

// Undo: say what readers will see where the server did not say the approval takes the chart.
test("only a reviewer whose approval would take the chart reads what readers will see", async () => {
  for (const [answer, line] of [
    [requestRows({ North: 61 }), READERS_LINE],
    [fixedRows({ North: 61 }), DATE_LINE],
  ]) {
    for (const open of [
      (run) => review(() => answer, run),
      (run) => ownReview(TABLE_CHART, () => answer, run),
    ])
      await open(async (host) => {
        await until(() => drawn(host) === 1, "the chart");
        assert.deepEqual(lines(host), [line]);
        await offered(host, 0);
      });
  }
});

// Undo: send the document with it, or read by the chart's own address.
test("the chart of a request itself is read by the request alone", async () => {
  const calls = [];
  const client = {
    readChartRows: () => assert.fail("never by a document"),
    readProposalChartRows: async (...args) => {
      calls.push(args.slice(0, -1));
      return requestRows({ North: 61 });
    },
  };
  const target = { proposalId: PROPOSAL, text: TABLE_CHART };
  const result = await loadSubmittedRows(target, { client });
  assert.deepEqual(calls, [[PROPOSAL]]);
  assert.equal(result.status, "chart");
  assert.equal(result.facts.cannotPublish, null);
  // With its own rows nothing is read.
  const own = await loadSubmittedRows(
    { ...target, text: OWN_ROWS },
    { client },
  );
  assert.equal(own.status, "chart");
  assert.equal(calls.length, 1);
});

test("while the rows load the approval waits; then the chart, the date and no count", async () => {
  const read = deferred();
  await review(
    () => read.promise,
    async (host, { calls, sent }) => {
      await until(() => calls.length === 1, "the read of the rows");
      // The chart the copy is kept under, and the request: never the document or its revision.
      assert.equal(calls[0].documentId, A);
      assert.deepEqual(calls[0].shown, { proposalId: PROPOSAL });
      await tick();
      assert.deepEqual(places(host), [["This chart is loading."]]);
      assert.equal(drawn(host), 0);
      assert.equal(approveButton(host).disabled, true);
      assert.equal(says(host, WAITING), true);

      await read.settle(requestRows({ North: 61, South: 87 }));
      await until(() => drawn(host) === 1, "the chart");
      await until(() => says(host, "North"), "its rows");
      assert.ok(host.querySelector('[data-figure="chart"]'), "the same frame");
      assert.deepEqual(lines(host), [READERS_LINE]);
      assert.deepEqual(places(host), []);
      await offered(host, 0);
      await click(approveButton(host));
      const confirm = () =>
        document.querySelector('[data-slot="managed-decision-confirm"]');
      await until(confirm, "the confirmation");
      await click(confirm());
      await tick();
      assert.equal(sent[0].publishedChartsDigest, DIGEST);
      assert.equal(calls.length, 1, "one read per opening");
    },
  );
});

test("newer rows and what is left empty are lines under the chart", async () => {
  const notes = ['"Cost" is empty for readers, because it is not shared.'];
  await review(
    () => requestRows({ North: 61 }, { newerRows: true, notes }),
    async (host) => {
      await until(() => drawn(host) === 1, "the chart");
      assert.deepEqual(lines(host), [READERS_LINE, NEWER_LINE, ...notes]);
      await offered(host, 0);
    },
  );
  await review(
    () => requestRows({ North: 61 }, { newerRows: false, notes: [] }),
    async (host) => {
      await until(() => drawn(host) === 1, "the chart");
      assert.deepEqual(lines(host), [READERS_LINE]);
    },
  );
});

test("a drawn chart the approval would refuse says so and does not count as shown", async () => {
  await review(
    () =>
      requestRows({ North: 61 }, { cannotPublish: ["A bar needs a value."] }),
    async (host) => {
      await until(() => drawn(host) === 1, "the chart");
      assert.deepEqual(lines(host), [
        REFUSED,
        "A bar needs a value.",
        DATE_LINE,
      ]);
      await offered(host, 1);
    },
  );
});

test("the screen says a chart cannot be published exactly where the approval refuses it", async () => {
  const cases = [
    ["rows", { North: 61, South: 87 }],
    ["no row left", {}],
    ["no value to draw", { North: null, South: null }],
  ];
  const refusals = [];
  for (const [name, regions] of cases) {
    const { table, rows, people } = rowsAnswer(regions);
    const copy = { table, rows, people };
    const refused =
      blockingChartChecks(TABLE_CHART, {
        ...copy,
        personOrigins: {},
        hidden: [],
        closedLinks: [],
        leftOut: [],
        leavesForReaders: [],
        internal: [],
      }).length > 0;
    refusals.push(refused);
    const told = cannotPublish(blockingChartChecks, TABLE_CHART, {
      copy,
      rows,
      people,
    });
    await review(
      () => requestRows(regions, { cannotPublish: told }),
      async (host) => {
        await until(
          () => drawn(host) === 1 || places(host)[0]?.length > 1,
          name,
        );
        await offered(host, refused ? 1 : 0);
        assert.equal(says(host, REFUSED), refused, name);
        assert.equal(says(host, "Readers will see"), !refused, name);
      },
    );
  }
  assert.deepEqual(refusals, [false, true, true]);
});

test("a chart that cannot be drawn from the rows gives its reason and the date, and counts", async () => {
  await review(
    () => requestRows({}),
    async (host) => {
      await until(() => places(host)[0]?.length === 2, "the place");
      assert.deepEqual(places(host), [[NO_ROWS, DATE_LINE]]);
      assert.equal(drawn(host), 0, "never drawn empty");
      await offered(host, 1);
    },
  );
});

test("rows that cannot be shown, and the author who may not open the table", async () => {
  const gone = new ManagedApiError(
    404,
    "not-found",
    "No.",
    "r",
    [],
    null,
    null,
  );
  const cases = [
    [unavailable(), ["The rows of this chart cannot be shown."]],
    [gone, ["The rows of this chart cannot be shown."]],
    [
      unavailable({ asOf: AS_OF }),
      [`${DATE_LINE} You cannot open this table, so the rows are not shown.`],
    ],
    [
      unavailable({ asOf: AS_OF, cannotPublish: ["Send it again."] }),
      [REFUSED, "Send it again.", DATE_LINE],
    ],
  ];
  for (const [given, expected] of cases)
    await review(
      () => given,
      async (host) => {
        await until(
          () => places(host)[0]?.join() === expected.join(),
          expected.join(" "),
        );
        assert.equal(drawn(host), 0);
        assert.ok(!button(host, "Try again"), "no Try again");
        await offered(host, 1);
      },
    );
});

test("a failed read offers Try again, which holds the approval until it is answered", async () => {
  const again = deferred();
  await review(
    (_id, call) => (call === 1 ? new Error("offline") : again.promise),
    async (host, { calls }) => {
      await until(() => button(host, "Try again"), "the button");
      assert.deepEqual(places(host), [["This chart could not be loaded."]]);
      await offered(host, 1);
      await click(button(host, "Try again"));
      await until(() => calls.length === 2, "the second read");
      assert.deepEqual(places(host), [["This chart is loading."]]);
      assert.equal(approveButton(host).disabled, true);
      await again.settle(requestRows({ North: 61 }));
      await until(() => drawn(host) === 1, "the chart");
      await offered(host, 0);
    },
  );
});

test("a read that is never answered ends in Try again, and the approval does not wait for ever", async () => {
  await review(
    () => new Promise(() => {}),
    async (host) => {
      await until(() => button(host, "Try again"), "the button", 20_000);
      assert.deepEqual(places(host), [["This chart could not be loaded."]]);
      await offered(host, 1);
    },
  );
});

test("many charts are read two at a time, and the approval waits for the last", async () => {
  const ids = [801, 802, 803, 804, 805].map((n) => uuid(n));
  const reads = ids.map(() => deferred());
  await review(
    (_id, call) => reads[call - 1].promise,
    async (host, { calls }) => {
      await until(() => calls.length === 2, "the first two");
      await tick();
      await tick();
      assert.equal(calls.length, 2);
      for (let n = 0; n < ids.length; n += 1) {
        assert.equal(approveButton(host).disabled, true, `after ${n}`);
        await reads[n].settle(requestRows({ North: 61 }));
        await until(
          () => calls.length === Math.min(ids.length, n + 3),
          `the next after ${n}`,
        );
      }
      await until(() => drawn(host) === ids.length, "all charts");
      await offered(host, 0);
      assert.deepEqual(
        calls.map((call) => call.documentId),
        ids,
      );
    },
    { entries: ids.map((id, position) => named(position, id)) },
  );
});

test("a chart that takes no rows with the request is not asked about", async () => {
  await review(
    () => assert.fail("no read"),
    async (host, { calls }) => {
      await until(() => places(host).length === 1, "the place");
      assert.deepEqual(places(host), [[L.readsTable]]);
      await offered(host, 0);
      assert.equal(calls.length, 0);
    },
    { entries: [named(0, A, { state: "already-published" })] },
  );
});

test("a sent-back request asks nothing and never says what readers will see", async () => {
  await review(
    () => requestRows({ North: 61 }),
    async (host, { calls }) => {
      await tick();
      await tick();
      assert.equal(calls.length, 0);
      assert.equal(says(host, "Readers will see these rows."), false);
    },
    { proposal: { status: "changes-requested" } },
  );
});

test("a chart in Public says below it from when its rows are; a live one and a thumbnail do not", async () => {
  const dated = async (target, answer, props = {}) => {
    configureManaged({ client: { readChartRows: async () => answer } });
    let found;
    await mounted(async (host, show) => {
      await show(
        h(TableChart, {
          target: { documentId: CHART_DOC, text: TABLE_CHART, ...target },
          ...props,
          children: () => h("div", { "data-drawn": "" }, "drawn"),
        }),
      );
      await until(() => host.querySelector("[data-drawn]"), "the chart");
      const line = host.querySelector('[data-slot="chart-rows-as-of"]');
      found = line && {
        text: line.textContent,
        below: line.previousElementSibling.hasAttribute("data-drawn"),
      };
    });
    return found;
  };
  const publication = { publicationId: CHART_PUBLICATION };
  assert.deepEqual(await dated(publication, requestRows({ North: 61 })), {
    text: DATE_LINE,
    below: true,
  });
  assert.equal(await dated({ revisionId: CHART_REVISION }, rowsAnswer()), null);
  assert.equal(
    await dated(publication, requestRows({ North: 61 }), { gapLine: false }),
    null,
  );
});

// A chart's own request. The review names the target alone; the rows are read by the request.
const TARGET = uuid(750);
const { table: OF_TABLE } = JSON.parse(TABLE_CHART).data;
const OWN_ROWS = JSON.stringify({
  ...JSON.parse(TABLE_CHART),
  data: { columns: OF_TABLE.columns, rows: [["North", 61]] },
});

/** The review page of a request for a chart whose text is `yaml`, its submitted tab open. */
async function ownReview(yaml, rows, run, proposal = {}, base = null) {
  // `calls`: the reads by the request; `byDocument`: those by a chart's own address.
  const calls = [];
  const byDocument = [];
  const sent = [];
  configureManaged({
    client: {
      getReview: async () => ({
        value: {
          ...reviewOf(yaml, {
            kind: "chart",
            targetDocumentId: TARGET,
            targetFolderId: null,
            ...proposal,
          }),
          base,
        },
        etag: '"1"',
      }),
      readProposalChartRows: async (proposalId, signal) => {
        calls.push({ proposalId, signal });
        const next = await rows(proposalId, calls.length);
        if (next instanceof Error) throw next;
        return next;
      },
      readChartRows: async (documentId, shown) => {
        byDocument.push({ documentId, shown });
        return fixedRows({ North: 61 });
      },
      // A review of something published also asks who has seen it.
      getDocumentViews: async () => {
        throw new Error("no views");
      },
      getPublicationSnapshot: async () => {
        throw new Error("no snapshot");
      },
      approveProposal: async (_id, input) => {
        sent.push(input);
        return { value: { documentId: TARGET, number: 2 }, etag: '"9"' };
      },
    },
  });
  const priorFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "No.", code: "forbidden" }), {
      status: 403,
    });
  try {
    await mounted(async (host, show) => {
      await show(
        h(ReviewEntry, {
          selection: { kind: "proposal", id: PROPOSAL },
          subjectId: uuid(714),
        }),
      );
      await until(
        () => host.querySelector('[role="tab"]') !== null,
        "the review",
      );
      await openTab(host, REVIEW_LABELS.submitted);
      await run(host, { calls, byDocument, sent });
    });
  } finally {
    globalThis.fetch = priorFetch;
  }
}

test("a chart's own request is drawn from its rows, read by the request alone", async () => {
  const read = deferred();
  await ownReview(
    TABLE_CHART,
    () => read.promise,
    async (host, { calls, byDocument, sent }) => {
      await until(() => calls.length === 1, "the read of the rows");
      assert.equal(calls[0].proposalId, PROPOSAL);
      await tick();
      assert.deepEqual(places(host), [["This chart is loading."]]);
      assert.equal(drawn(host), 0);
      assert.equal(approveButton(host).disabled, true);
      assert.equal(says(host, WAITING), true);

      await read.settle(requestRows({ North: 61, South: 87 }));
      await until(() => drawn(host) === 1, "the chart");
      await until(() => says(host, "North"), "its rows");
      assert.deepEqual(lines(host), [READERS_LINE]);
      await offered(host, 0);
      // Neither the title nor the drawing reads for itself.
      assert.equal(calls.length, 1);
      assert.deepEqual(byDocument, [], "never by the target");
      await click(approveButton(host));
      const confirm = () =>
        document.querySelector('[data-slot="managed-decision-confirm"]');
      await until(confirm, "the confirmation");
      await click(confirm());
      await until(() => sent.length === 1, "the approval");
      assert.equal("publishedChartsDigest" in sent[0], false);
    },
  );
});

test("own request: a failed read counts, and Try again holds the approval", async () => {
  const again = deferred();
  await ownReview(
    TABLE_CHART,
    (_id, call) => (call === 1 ? new Error("offline") : again.promise),
    async (host, { calls }) => {
      await until(
        () => places(host)[0]?.[0] === "This chart could not be loaded.",
        "the failed read",
      );
      await offered(host, 1);
      await click(button(host, "Try again"));
      await until(() => calls.length === 2, "the second read");
      await until(() => says(host, WAITING), "Approve waits");
      assert.equal(approveButton(host).disabled, true);
      await again.settle(requestRows({ North: 61 }));
      await until(() => drawn(host) === 1, "the chart");
      await offered(host, 0);
    },
  );
});

test("own request: a chart the approval would refuse is drawn, says so and counts", async () => {
  await ownReview(
    TABLE_CHART,
    () => requestRows({ North: 61 }, { cannotPublish: ["Send it again."] }),
    async (host) => {
      await until(() => drawn(host) === 1, "the chart");
      assert.ok(lines(host).includes(REFUSED));
      assert.ok(lines(host).includes("Send it again."));
      await offered(host, 1);
    },
  );
});

// Undo: count the chart while its sheet still loads, or keep the count of a sentence back.
test("own request: a chart counts as shown once its drawing is mounted, a sentence at once", async () => {
  const told = [];
  const source = {
    kind: "proposal",
    proposalId: PROPOSAL,
    submittedRevisionId: REVISION,
    etag: '"1"',
    sameText: true,
    onShown: (report) => told.push(report),
  };
  const none = { digest: null, notShown: 0 };
  const Probe = ({ onScreen, yaml }) => {
    const review = useOwnChartReview(source, yaml, true, onScreen);
    return h("div", null, review("drawing"));
  };
  await mounted(async (_host, show) => {
    await show(h(Probe, { onScreen: false, yaml: OWN_ROWS }));
    assert.deepEqual(told.at(-1), { ...none, status: "unseen" });
    await show(h(Probe, { onScreen: true, yaml: OWN_ROWS }));
    assert.deepEqual(told.at(-1), { ...none, status: "shown" });
  });
  configureManaged({
    client: { readProposalChartRows: async () => unavailable() },
  });
  await mounted(async (_host, show) => {
    await show(h(Probe, { onScreen: false, yaml: TABLE_CHART }));
    await until(() => told.at(-1).status === "shown", "the sentence");
    assert.equal(told.at(-1).notShown, 1);
  });
});

// Undo: start `onScreen` as true in `ChartBody`, or report it from outside the `Suspense`.
test("own request: the page calls a chart shown only once the code of its sheet is there", async () => {
  const { RevisionBody: HeldBody } = await load(
    "src/managed/revision-body.tsx?held",
  );
  const told = [];
  const none = { digest: null, notShown: 0 };
  try {
    await mounted(async (host, show) => {
      await show(
        h(HeldBody, {
          title: "Orders",
          kind: "chart",
          revision: { yaml: OWN_ROWS, diagnostics: [] },
          approvalCharts: {
            kind: "proposal",
            proposalId: PROPOSAL,
            submittedRevisionId: REVISION,
            etag: '"1"',
            sameText: true,
            onShown: (report) => told.push(report),
          },
        }),
      );
      await tick();
      assert.ok(says(host, "Loading the chart…"), "the sheet is held");
      assert.equal(drawn(host), 0);
      assert.deepEqual(told, [{ ...none, status: "unseen" }]);
      sheetCode.resolve();
      await until(() => drawn(host) === 1, "the chart");
      assert.deepEqual(told.at(-1), { ...none, status: "shown" });
    });
  } finally {
    sheetCode.resolve();
  }
});

// Undo: make `retry` in `useRequestRows` anew at every render.
test("the same request drawn again keeps its Try again", async () => {
  const { getProposalCharts } = createManagedClient(
    async () =>
      new Response(JSON.stringify(charts([named(0, A)])), {
        headers: { "Content-Type": "application/json" },
      }),
  );
  configureManaged({
    client: {
      getProposalCharts,
      readChartRows: async () => requestRows({ North: 61 }),
    },
  });
  const views = [];
  const stored = textOf(A);
  const converted = new Map();
  const Probe = ({ label }) => {
    const source = {
      kind: "proposal",
      proposalId: PROPOSAL,
      submittedRevisionId: REVISION,
      etag: '"1"',
      sameText: true,
      onShown: () => {},
    };
    views.push(useApprovalCharts(source, stored, converted, true));
    return h("p", null, label);
  };
  await mounted(async (_host, show) => {
    await show(h(Probe, { label: "once" }));
    await until(() => views.at(-1)?.rows.get(A)?.result, "the rows");
    const [before, count] = [views.at(-1), views.length];
    await show(h(Probe, { label: "again" }));
    assert.ok(views.length > count, "drawn again");
    assert.equal(typeof before.retryRows, "function");
    assert.ok(views.at(-1).retryRows === before.retryRows, "the same function");
  });
});

test("own request: a chart with its own rows is drawn without a read; an unreadable one counts", async () => {
  for (const [yaml, charts_, count] of [
    [OWN_ROWS, 1, 0],
    ["chart: 1\ntitle: [", 0, 1],
  ])
    await ownReview(
      yaml,
      () => new Error("no read expected"),
      async (host, { calls, byDocument }) => {
        await until(
          () =>
            charts_
              ? drawn(host) === 1
              : says(host, "This chart cannot be shown."),
          "the chart or the sentence",
        );
        await offered(host, count);
        assert.equal(drawn(host), charts_);
        assert.deepEqual([...calls, ...byDocument], []);
      },
    );
});

test("own request: not shown while only its source was on screen, and left on leaving", async () => {
  const told = [];
  const source = {
    kind: "proposal",
    proposalId: PROPOSAL,
    submittedRevisionId: REVISION,
    etag: '"1"',
    sameText: true,
    onShown: (report) => told.push(report),
  };
  const body = () =>
    h(RevisionBody, {
      title: "Orders",
      kind: "chart",
      revision: { yaml: TABLE_CHART, diagnostics: [] },
      approvalCharts: source,
    });
  const none = { digest: null, notShown: 0 };
  let read = deferred();
  configureManaged({ client: { readProposalChartRows: () => read.promise } });
  await mounted(async (host, show) => {
    await show(body());
    await until(() => told.length > 0, "a report");
    assert.deepEqual(told.at(-1), { ...none, status: "loading" });
    await openTab(host, "YAML");
    await read.settle(requestRows({ North: 61 }));
    await until(() => told.at(-1).status !== "loading", "the answer");
    assert.deepEqual(told.at(-1), { ...none, status: "unseen" });
    await openTab(host, "Chart");
    await until(() => told.at(-1).status === "shown", "the chart");
    assert.deepEqual(told.at(-1), { ...none, status: "shown" });
    // Shown stays shown.
    await openTab(host, "YAML");
    assert.deepEqual(told.at(-1), { ...none, status: "shown" });
  });
  read = deferred();
  told.length = 0;
  await mounted(async (_host, show) => {
    await show(body());
    await until(() => told.length > 0, "a report");
    await show(h("p"));
    assert.deepEqual(told.at(-1), { ...none, status: "left" });
  });
});

test("own request: the published tab reads the rows by the publication it shows", async () => {
  const publicationId = uuid(751);
  await ownReview(
    TABLE_CHART,
    () => requestRows({ North: 61 }),
    async (host, { calls, byDocument }) => {
      await until(() => calls.length === 1, "the submitted read");
      await openTab(host, REVIEW_LABELS.published);
      await until(() => byDocument.length === 1, "the published read");
      assert.deepEqual(byDocument, [
        { documentId: TARGET, shown: { publicationId } },
      ]);
      assert.equal(calls.length, 1);
    },
    { expectedPublicationId: publicationId },
    {
      root: { yaml: TABLE_CHART, diagnostics: [] },
      components: [],
      catalog: [],
      assets: [],
    },
  );
});

test("own request: every closed or refused answer is its sentence, and counts", async () => {
  const gone = new ManagedApiError(
    404,
    "not-found",
    "No.",
    "r",
    [],
    null,
    null,
  );
  const cannotShow = "The rows of this chart cannot be shown.";
  for (const [given, expected] of [
    [unavailable(), [cannotShow]],
    [gone, [cannotShow]],
    [
      unavailable({ asOf: AS_OF }),
      [`${DATE_LINE} You cannot open this table, so the rows are not shown.`],
    ],
    [
      unavailable({ asOf: AS_OF, cannotPublish: ["Send it again."] }),
      [REFUSED, "Send it again.", DATE_LINE],
    ],
    [requestRows({}), [NO_ROWS, DATE_LINE]],
  ])
    await ownReview(
      TABLE_CHART,
      () => given,
      async (host, { byDocument }) => {
        await until(
          () => places(host)[0]?.join() === expected.join(),
          expected.join(" "),
        );
        assert.ok(!retryOf(host), "no Try again");
        await offered(host, 1);
        assert.deepEqual(byDocument, []);
      },
    );
});

// Undo: leave a read that was rejected, while the page still waits, without a result.
test("a read that breaks off by itself ends in Try again, in both kinds of request", async () => {
  const broken = new DOMException("The connection went away.", "AbortError");
  for (const open of [
    (rows, run) => review(rows, run),
    (rows, run) => ownReview(TABLE_CHART, rows, run),
  ])
    await open(
      (_id, call) => {
        if (call === 1) throw broken;
        return requestRows({ North: 61 });
      },
      async (host) => {
        await until(
          () => host.querySelector('[data-slot="approval-chart-rows"]'),
          "the chart's frame",
        );
        await until(() => retryOf(host), "the button");
        assert.deepEqual(places(host), [["This chart could not be loaded."]]);
        await offered(host, 1);
        await click(retryOf(host));
        await until(() => drawn(host) === 1, "the chart");
        await offered(host, 0);
      },
    );
});

// Undo: take `role="status"` from the sentence, or the frame that keeps the focus.
test("loading and failure are announced, and the focus stays at the chart when Try again goes", async () => {
  const frame = (host) =>
    host.querySelector('[data-slot="approval-chart-rows"]');
  const said = (host) => frame(host)?.querySelector('[role="status"]');
  for (const open of [
    (rows, run) => review(rows, run),
    (rows, run) => ownReview(TABLE_CHART, rows, run),
  ])
    for (const [end, last] of [
      [requestRows({ North: 61 }), null],
      [unavailable(), "The rows of this chart cannot be shown."],
    ]) {
      const first = deferred();
      const again = deferred();
      await open(
        (_id, call) => (call === 1 ? first.promise : again.promise),
        async (host) => {
          await until(() => said(host), "the sentence");
          const region = said(host);
          assert.equal(region.textContent, "This chart is loading.");
          await first.settle(new Error("offline"));
          await until(() => retryOf(host), "the button");
          // The region that was there: a new one would not be read out.
          assert.ok(said(host) === region, "the same region");
          assert.equal(region.textContent, "This chart could not be loaded.");
          assert.ok(!region.querySelector("button"), "no button inside");
          const pressed = retryOf(host);
          pressed.focus();
          await click(pressed);
          assert.equal(region.textContent, "This chart is loading.");
          assert.ok(
            document.activeElement === pressed,
            "busy, and still there",
          );
          assert.equal(pressed.getAttribute("aria-busy"), "true");
          await again.settle(end);
          await until(() => !retryOf(host), "the button goes");
          assert.ok(
            document.activeElement === frame(host),
            "focus at the chart",
          );
          assert.equal(frame(host).getAttribute("aria-label"), "Chart");
          if (last) assert.equal(said(host).textContent, last);
          else await until(() => drawn(host) === 1, "the chart");
        },
      );
    }
});

test("the focus elsewhere is left where it is when the rows arrive", async () => {
  const again = deferred();
  await ownReview(
    TABLE_CHART,
    (_id, call) => (call === 1 ? new Error("offline") : again.promise),
    async (host) => {
      await until(() => retryOf(host), "the button");
      retryOf(host).focus();
      await click(retryOf(host));
      // The open tab: the focus on another one would open that.
      const other = host.querySelector('[role="tab"][aria-selected="true"]');
      other.focus();
      await again.settle(requestRows({ North: 61 }));
      await until(() => drawn(host) === 1, "the chart");
      assert.ok(document.activeElement === other, "focus stays");
    },
  );
});

/** A chart's own request, or a document that places it, drawn from `source` without the page. */
const bodyOf = (kind, source) =>
  h(RevisionBody, {
    title: "Report",
    kind,
    revision: {
      yaml: kind === "chart" ? TABLE_CHART : textOf(A),
      diagnostics: [],
    },
    approvalCharts: {
      kind: "proposal",
      proposalId: PROPOSAL,
      submittedRevisionId: REVISION,
      etag: '"1"',
      sameText: true,
      onShown: () => {},
      ...source,
    },
  });
/** Both reads answered by `rows(call)`; `signals` holds the signal of each. */
function countedReads(rows) {
  const signals = [];
  const read = (signal) => {
    signals.push(signal);
    return rows(signals.length);
  };
  configureManaged({
    client: {
      getProposalCharts: async () => parseApprovalCharts(charts([named(0, A)])),
      readChartRows: (_document, _shown, signal) => read(signal),
      readProposalChartRows: (_proposal, signal) => read(signal),
    },
  });
  return signals;
}

// Undo: mount the body under one key for every state of the request.
test("another state or revision of the request while rows load reads them anew", async () => {
  for (const kind of ["chart", "doc"])
    for (const next of [
      { etag: '"2"' },
      { submittedRevisionId: uuid(760), etag: '"1"' },
    ]) {
      const reads = [deferred(), deferred()];
      const signals = countedReads((call) => reads[call - 1].promise);
      await mounted(async (host, show) => {
        await show(bodyOf(kind, {}));
        await until(() => signals.length === 1, "the first read");
        await show(bodyOf(kind, next));
        await until(() => signals.length === 2, "the second read");
        assert.equal(signals[0].aborted, true);
        assert.equal(signals[1].aborted, false);
        // The late answer of the state before lands nowhere.
        await reads[0].settle(requestRows({ Before: 1 }));
        await tick();
        assert.equal(drawn(host), 0);
        await reads[1].settle(requestRows({ After: 61 }));
        await until(() => drawn(host) === 1, "the chart");
        await until(() => says(host, "After"), "its rows");
        assert.equal(says(host, "Before"), false);
      });
    }
});

// Undo: leave the reads running when the page goes.
test("leaving the page ends the reads of its rows", async () => {
  for (const kind of ["chart", "doc"]) {
    const signals = countedReads(() => new Promise(() => {}));
    await mounted(async (_host, show) => {
      await show(bodyOf(kind, {}));
      await until(() => signals.length === 1, "the read");
      await show(h("p"));
      assert.equal(signals[0].aborted, true, kind);
    });
  }
});

// Undo: keep the rows of a chart that left the answer, or read one again that stayed.
test("the charts of a further part are read as they come, and all again after a restart", async () => {
  const ids = [A, uuid(702)];
  const part = (entries, more) =>
    parseApprovalCharts({ ...charts(entries), total: 2, ...more });
  const other = { publishedChartsDigest: "b".repeat(64) };
  const unnamed = (position) => ({
    position,
    state: "not-loaded",
    readsTable: false,
  });
  for (const restarts of [false, true]) {
    const asked = [];
    const parts = [];
    const first = part([named(0, ids[0]), unnamed(1)], { next: 1 });
    configureManaged({
      client: {
        getProposalCharts: async (_id, from) => {
          parts.push(from);
          if (parts.length === 1) return first;
          if (!restarts)
            return part([unnamed(0), named(1, ids[1])], { next: null });
          // Another state of the charts: the second part does not fit, and then all is there.
          return part([named(0, ids[0]), named(1, ids[1])], {
            next: null,
            ...other,
          });
        },
        readChartRows: async (documentId) => {
          asked.push(documentId);
          return requestRows({ North: 61 });
        },
      },
    });
    await mounted(async (host, show) => {
      const body = bodyOf("doc", {});
      await show(
        h(RevisionBody, {
          ...body.props,
          revision: { yaml: textOf(...ids), diagnostics: [] },
        }),
      );
      await until(() => drawn(host) === 1, "the first chart");
      assert.deepEqual(asked, [ids[0]]);
      await click(button(host, L.more));
      await until(() => drawn(host) === 2, "both charts");
      assert.deepEqual(
        asked,
        restarts ? [ids[0], ids[0], ids[1]] : [ids[0], ids[1]],
      );
    });
  }
});

test("what the drawing leaves out is said under it, before the day of the rows", async () => {
  const dated = { ...requestRows({ "2026-01-31": 4, soon: 5 }) };
  const closed = withClosedColumn(
    DATED_CHART,
    requestRows({ "2026-01-31": 4, soon: 5 }),
  );
  const onlyClosed = withClosedColumn(TABLE_CHART, requestRows({ North: 61 }));
  const gap = "1 row of the table cannot be placed and is not drawn.";
  for (const [yaml, answer, expected] of [
    [DATED_CHART, dated, [gap, READERS_LINE]],
    [
      closed.text,
      closed.answer,
      [gap, CHART_ROWS_LABELS.alsoLeftOut, READERS_LINE],
    ],
    [
      onlyClosed.text,
      onlyClosed.answer,
      [`${CHART_ROWS_LABELS.leftOut}.`, READERS_LINE],
    ],
  ])
    await ownReview(
      yaml,
      () => answer,
      async (host) => {
        await until(() => drawn(host) === 1, "the chart");
        assert.deepEqual(lines(host), expected);
      },
    );
});

// Undo: give the publication's page no version, or the version of its head.
test("the page of a publication reads the chart's rows by that publication", async () => {
  const asked = [];
  configureManaged({
    client: {
      getPublicationSnapshot: async () => ({
        publication: {
          id: CHART_PUBLICATION,
          documentId: CHART_DOC,
          number: 3,
          title: "Orders",
          kind: "chart",
          createdAt: AS_OF,
        },
        snapshot: {
          root: { yaml: TABLE_CHART },
          components: [],
          catalog: [],
          assets: [],
        },
      }),
      readChartRows: async (documentId, shown) => {
        asked.push({ documentId, shown });
        return fixedRows({ North: 61 });
      },
    },
  });
  await mounted(async (host, show) => {
    await show(h(ManagedPublicationPage, { id: CHART_PUBLICATION }));
    await until(() => drawn(host) === 1, "the chart");
    assert.deepEqual(asked, [
      {
        documentId: CHART_DOC,
        shown: { publicationId: CHART_PUBLICATION },
      },
    ]);
    assert.ok(says(host, DATE_LINE));
    assert.equal(says(host, "Readers will see"), false);
  });
});
