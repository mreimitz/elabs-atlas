import test from "node:test";
import assert from "node:assert/strict";
import {
  chartsLeft,
  runChartConversion,
} from "../../server/managed/chart-conversion-run.mjs";
import {
  REFUSALS,
  refusalCode,
} from "../../server/managed/chart-conversion.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  loadManagedConfig,
  ManagedConfigError,
} from "../../server/managed/config.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { configInput } from "./helpers/identity-harness.mjs";
import {
  ConvertChartsError,
  parseConvertArgs,
  runConvertCharts,
} from "../convert-charts-managed.mjs";

/**
 * DG-557: the run over all documents and its operator command, without a
 * database. managed-chart-conversion-copies (scripts/integration) runs both on
 * PostgreSQL.
 */
const chart = (index, { refused = [], placed = true } = {}) => ({
  index,
  startLine: 10 * index,
  asset: refused.length ? null : {},
  refusals: refused.map((code) => ({
    reason: REFUSALS[code],
    detail: "Secret column",
  })),
  placements: placed ? [{}] : [],
  source: { title: "Secret title" },
});

/** Documents in memory that convert the way the services answer it. */
function documents(entries) {
  const state = new Map(
    entries.map(([id, d]) => [id, { kind: "doc", published: false, ...d }]),
  );
  const calls = { converted: [], pages: [] };
  const answer = (d, done) => {
    if (d.error) throw d.error;
    if (d.skip) return { status: "skipped", reason: d.skip, charts: d.charts };
    const can = d.charts.some((c) => c.asset && c.placements.length);
    return {
      status: can ? done : "unchanged",
      reason: null,
      charts: d.charts,
    };
  };
  return {
    state,
    calls,
    conversion: {
      async candidates({ after, limit }) {
        calls.pages.push(after);
        const looked = [...state.keys()]
          .sort()
          .filter((id) => after === null || id > after)
          .slice(0, limit);
        return {
          documents: looked
            .filter((id) => !state.get(id).plain)
            .map((id) => ({
              id,
              kind: state.get(id).kind,
              published: state.get(id).published,
            })),
          next: looked.length === limit ? looked.at(-1) : null,
        };
      },
      previewDocument: async (id) => answer(state.get(id), "would-convert"),
      async convertDocument(id) {
        const d = state.get(id);
        if (d.stop) {
          d.stop = false;
          throw new StoreError("store-unavailable");
        }
        // Another run holds the conversion lock: nothing read or written.
        if (d.busy) return { status: "busy", reason: null, charts: [] };
        const result = answer(d, "converted");
        calls.converted.push(id);
        d.charts = d.charts.filter((c) => !c.asset || !c.placements.length);
        return result;
      },
      publishedOldCharts: async (id) => {
        if (state.get(id).oldError) throw state.get(id).oldError;
        return state.get(id).old ?? 0;
      },
    },
  };
}
const run = async (store, options) => {
  const lines = [];
  const totals = await runChartConversion({
    conversion: store.conversion,
    report: (line) => lines.push(line),
    ...options,
  });
  return { totals, lines };
};

test("what stays an old chart is named with its reason", () => {
  const charts = [
    chart(0),
    chart(1, { refused: ["raggedRows", "raggedRows", "tooLong"] }),
    chart(2, { placed: false }),
  ];
  assert.deepEqual(chartsLeft({ status: "would-convert", charts }), [
    { chart: 1, line: 10, reasons: ["raggedRows", "tooLong"] },
    { chart: 2, line: 20, reasons: ["not-placed"] },
  ]);
  assert.deepEqual(chartsLeft({ status: "skipped", charts }), [
    { chart: 0, line: 0, reasons: ["document"] },
    { chart: 1, line: 10, reasons: ["raggedRows", "tooLong"] },
    { chart: 2, line: 20, reasons: ["not-placed"] },
  ]);
});

test("every refusal has a code of its own", () => {
  for (const [code, sentence] of Object.entries(REFUSALS))
    assert.equal(refusalCode(sentence), code);
});

const mixed = () =>
  documents([
    ["a", { charts: [chart(0), chart(1, { refused: ["tooLong"] })] }],
    ["b", { charts: [chart(0)], skip: "editing", kind: "story" }],
    ["c", { charts: [] }],
    ["d", { charts: [], published: true, old: 2 }],
    ["e", { charts: [chart(0), chart(1)], published: true, old: 1 }],
    ["f", { charts: [], error: new Error("postgresql://secret") }],
  ]);
const expected = {
  documents: 4,
  converted: { documents: 2, charts: 3 },
  skipped: { editing: 1 },
  refused: { tooLong: 1 },
  failed: { unexpected: 1 },
  left: { documents: 2, charts: 2 },
  publishedOld: 2,
};

test("the preview reports what a run would do and converts nothing", async () => {
  const store = mixed();
  const { totals, lines } = await run(store, { pageSize: 2 });
  assert.deepEqual(totals, expected);
  assert.deepEqual(store.calls.converted, []);
  assert.deepEqual(store.calls.pages, [null, "b", "d", "f"]);
  assert.deepEqual(
    lines.map((l) => [l.documentId, l.kind, l.status, l.reason, l.converted]),
    [
      ["a", "doc", "would-convert", null, 1],
      ["b", "story", "skipped", "editing", 0],
      ["e", "doc", "would-convert", null, 2],
      ["f", "doc", "failed", "unexpected", 0],
    ],
  );
  assert.ok(!/secret/i.test(JSON.stringify([totals, lines])));
});

test("a second run converts only what is left", async () => {
  const store = mixed();
  assert.deepEqual((await run(store, { apply: true })).totals, expected);
  assert.deepEqual(store.calls.converted, ["a", "e"]);
  store.state.get("b").skip = null;
  const again = await run(store, { apply: true });
  assert.deepEqual(store.calls.converted, ["a", "e", "b"]);
  assert.deepEqual(again.totals.converted, { documents: 1, charts: 1 });
  assert.deepEqual(again.totals.left, { documents: 1, charts: 1 });
  await run(store, { apply: true });
  assert.deepEqual(store.calls.converted, ["a", "e", "b"]);
});

test("a run that lost its database stops, and starting it again finishes", async () => {
  const store = documents([
    ["a", { charts: [chart(0)] }],
    ["b", { charts: [chart(0)], stop: true }],
    ["c", { charts: [chart(0)] }],
  ]);
  await assert.rejects(
    run(store, { apply: true }),
    (e) => e.code === "store-unavailable",
  );
  assert.deepEqual(store.calls.converted, ["a"]);
  const { totals } = await run(store, { apply: true });
  assert.deepEqual(store.calls.converted, ["a", "b", "c"]);
  assert.deepEqual(totals.converted, { documents: 2, charts: 2 });
});

test("a run that finds another run converting stops, and leaves the rest to it", async () => {
  const store = documents([
    ["a", { charts: [chart(0)] }],
    ["b", { charts: [chart(0)], busy: true }],
    ["c", { charts: [chart(0)] }],
  ]);
  const { totals, lines } = await run(store, { apply: true });
  assert.equal(totals.stopped, "busy");
  assert.deepEqual(store.calls.converted, ["a"]);
  assert.deepEqual(totals.converted, { documents: 1, charts: 1 });
  assert.deepEqual(
    lines.map((r) => r.documentId),
    ["a"],
  );
  // The command says so and does not report success.
  const busy = command(["--apply"], {
    store: documents([["b", { charts: [chart(0)], busy: true }]]),
  });
  assert.equal(await busy.result, 1);
  assert.equal(busy.lines.at(-1).chartConversion, "busy");
  // A run that went through every document names no stop.
  const whole = await run(documents([["a", { charts: [chart(0)] }]]), {
    apply: true,
  });
  assert.equal("stopped" in whole.totals, false);
});

test("documents without a chart do not end the run", async () => {
  const plain = { charts: [], plain: true };
  const store = documents([
    ["a", plain],
    ["b", plain],
    ["c", { charts: [chart(0)] }],
    ["d", plain],
    ["e", plain],
    ["f", plain],
    ["g", { charts: [chart(0)] }],
  ]);
  const { totals } = await run(store, { apply: true, pageSize: 2 });
  // Each page starts after the last document looked at, not the last one found.
  assert.deepEqual(store.calls.pages, [null, "b", "d", "f"]);
  assert.deepEqual(store.calls.converted, ["c", "g"]);
  assert.equal(totals.documents, 2);
});

test("a published version that could not be read is named with its document", async () => {
  const unreadable = { published: true, oldError: new StoreError("conflict") };
  const store = documents([
    ["a", { charts: [], ...unreadable }],
    ["b", { charts: [chart(0)], ...unreadable }],
    ["c", { charts: [], published: true, oldError: new Error("secret") }],
  ]);
  const { totals, lines } = await run(store);
  assert.deepEqual(totals.failed, { conflict: 2, unexpected: 1 });
  assert.equal(totals.documents, 1);
  assert.deepEqual(
    lines.map((l) => [l.documentId, l.status, l.converted, l.publishedCheck]),
    [
      ["a", "unchanged", 0, "conflict"],
      ["b", "would-convert", 1, "conflict"],
      ["c", "unchanged", 0, "unexpected"],
    ],
  );
});

test("a document purged meanwhile is passed over", async () => {
  const store = documents([
    ["a", { charts: [], error: new StoreError("not-found") }],
    ["b", { charts: [chart(0)] }],
  ]);
  const { totals } = await run(store, { apply: true });
  assert.equal(totals.documents, 1);
  assert.deepEqual(totals.failed, {});
});

const env = { ATLAS_CHART_CONVERSION_DATABASE_URL: "postgresql://secret@h/d" };
function command(argv, { store = mixed(), ready = true, ...rest } = {}) {
  const lines = [],
    opened = [];
  return {
    lines,
    opened,
    store,
    result: runConvertCharts({
      argv,
      env: rest.env ?? env,
      write: (line) => lines.push(line),
      deps: {
        createStore: (options) => {
          opened.push(options);
          return {
            ready: async () => ready,
            close: async () => opened.push("closed"),
          };
        },
        createConversion: () => store.conversion,
        ...rest.deps,
      },
    }),
  };
}
const code = (expectedCode) => (error) =>
  error instanceof ConvertChartsError && error.code === expectedCode;

test("the command previews unless told to apply", async () => {
  const preview = command([]);
  assert.equal(await preview.result, 1); // one document failed
  assert.deepEqual(preview.lines.at(-1), {
    chartConversion: "incomplete",
    ...expected,
  });
  assert.deepEqual(preview.store.calls.converted, []);
  assert.deepEqual(preview.opened, [
    {
      connectionString: env.ATLAS_CHART_CONVERSION_DATABASE_URL,
      ssl: { rejectUnauthorized: true },
    },
    "closed",
  ]);
});

test("--apply converts: a restore brings the conversion's records back (DG-572 C6b)", async () => {
  const store = documents([["a", { charts: [chart(0)] }]]);
  const apply = command(["--apply"], { store });
  assert.equal(await apply.result, 0);
  assert.equal(apply.lines.at(-1).chartConversion, "complete");
  assert.deepEqual(store.calls.converted, ["a"]);
});

test("the command's arguments and settings are explicit", async () => {
  assert.throws(() => parseConvertArgs(["--aply"]), code("usage"));
  for (const bad of [
    {},
    { DATABASE_URL: "postgresql://h/d", PGHOST: "h" },
    { ...env, ATLAS_CHART_CONVERSION_DATABASE_TLS: "off" },
  ]) {
    const attempt = command([], { env: bad });
    await assert.rejects(attempt.result, code("database-config-required"));
    assert.deepEqual(attempt.opened, []);
  }
  const stale = command([], { ready: false });
  await assert.rejects(stale.result, code("store-not-ready"));
  assert.equal(stale.opened.at(-1), "closed");
});

test("ATLAS_CHART_CONVERSION: on or off, unset is off, anything else stops the start", () => {
  const switchOf = (value) =>
    loadManagedConfig(
      value === undefined ? {} : { ATLAS_CHART_CONVERSION: value },
      { requireDist: false },
    ).services.chartConversion;
  assert.equal(switchOf(undefined), undefined);
  assert.equal(switchOf(""), undefined);
  assert.equal(switchOf("off"), undefined);
  assert.equal(switchOf("on"), true);
  for (const value of ["ON", "yes", "true", "1", "on "])
    assert.throws(
      () => switchOf(value),
      (error) =>
        error instanceof ManagedConfigError &&
        error.setting === "ATLAS_CHART_CONVERSION" &&
        error.message.includes(JSON.stringify(value)),
      value,
    );
});

/** The server with its daily jobs, `chartConversion` as configured. */
function composed(chartConversion) {
  const schedulers = [],
    logged = [];
  const ledger = {
    lastDays: async (names) =>
      new Map(
        names.map((n) => [n, n === "chart-conversion" ? null : "2999-01-01"]),
      ),
    record: async () => {},
  };
  // A server with no document left to convert.
  const tx = {
    scheduledJobs: ledger,
    query: async () => ({ rows: [] }),
    chartConversions: {
      candidates: async () => ({ documents: [], next: null }),
    },
  };
  const work = async (run) => run(tx);
  const server = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys: `k1:${"A".repeat(43)}`,
      ...(chartConversion ? { chartConversion: true } : {}),
    },
    logger: (event) => logged.push(event),
    seams: {
      store: {
        ready: async () => true,
        read: work,
        transaction: work,
        close: async () => {},
      },
      createDailyJobs: (options) => {
        const scheduler = createScheduler(options);
        schedulers.push(scheduler);
        return scheduler;
      },
    },
  });
  return { server, scheduler: schedulers[0], logged };
}

test("the conversion job runs only when switched on, after the change summary", async () => {
  const off = composed(false);
  assert.equal(off.scheduler.names().includes("chart-conversion"), false);
  assert.deepEqual(
    off.logged.filter((e) => e.event === "chart-conversion"),
    [{ event: "chart-conversion", status: "off" }],
  );
  await off.server.close();

  const on = composed(true);
  const names = on.scheduler.names();
  assert.equal(
    names.indexOf("chart-conversion"),
    names.indexOf("change-digest") + 1,
  );
  assert.deepEqual(
    await on.scheduler.runDue({ now: Date.parse("2026-12-19T12:00:00Z") }),
    { ran: ["chart-conversion"], failed: [] },
  );
  assert.deepEqual(
    on.logged.filter((e) => e.event === "chart-conversion"),
    [
      {
        event: "chart-conversion",
        status: "complete",
        documents: 0,
        converted: { documents: 0, charts: 0 },
        skipped: {},
        refused: {},
        failed: {},
        left: { documents: 0, charts: 0 },
        publishedOld: 0,
      },
    ],
  );
  await on.server.close();
});
