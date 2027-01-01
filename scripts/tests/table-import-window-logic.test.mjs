/**
 * DG-592 (slice 592-E): the logic of the import window without React: sending the file in parts,
 * the states that follow, the choices object, the plan guard over real plans, the five calls of
 * the client, and that nothing else imports the window yet.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-import-window-logic.test.mjs
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { planImport } from "../../server/managed/table-import-plan.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/managed/${path}`);
const { ImportSession, refusedFile, pollWait, MESSAGES } = await load(
  "table-import/import-session.ts",
);
const choices = await load("table-import/import-choices.ts");
const view = await load("table-import/plan-view.ts");
const { ManagedApiError, createManagedClient } = await load("client.ts");
const { parseTableImport } = await load("guards.ts");

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const FOLDER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const planOf = async (bytes, kind, fileName, limits) =>
  (
    await planImport({
      bytes,
      kind,
      fileName,
      tableLimits: TABLE_LIMIT_DEFAULTS,
      ...(limits ? { view: limits } : {}),
    })
  ).view;
const budgetBytes = new Uint8Array(
  readFileSync(new URL("./fixtures/budget-2027.xlsx", import.meta.url)),
);
const budget = await planOf(budgetBytes, "workbook", "budget-2027.xlsx");
const csv = await planOf(
  new TextEncoder().encode(
    "name;when;amount\nA;03/04/2027;1\nB;05/06/2027;2\n",
  ),
  "csv",
  "d.csv",
);

const answer = (over = {}) => ({
  importId: ID,
  folderId: FOLDER,
  fileName: "f.xlsx",
  bytes: 10,
  partBytes: 4,
  parts: 3,
  state: "uploading",
  progress: {
    bytesReceived: 0,
    partsReceived: [],
    stage: null,
    rowsRead: 0,
    rowsCompared: 0,
    rowsWritten: 0,
  },
  createdAt: "2027-01-01T10:00:00.000Z",
  expiresAt: "2027-01-01T10:30:00.000Z",
  finishedAt: null,
  error: null,
  plan: null,
  result: null,
  ...over,
});
const received = (partsReceived) =>
  answer({
    progress: {
      bytesReceived: partsReceived.length * 4,
      partsReceived,
      stage: null,
      rowsRead: 0,
      rowsCompared: 0,
      rowsWritten: 0,
    },
  });
const planning = (progress = {}) =>
  answer({
    state: "planning",
    progress: {
      bytesReceived: 10,
      stage: "reading",
      rowsRead: 7,
      rowsCompared: 0,
      rowsWritten: 0,
      ...progress,
    },
  });
const ready = (plan = budget) => answer({ state: "ready", plan });
const refusal = (status, code, message = code) =>
  new ManagedApiError(status, code, message);
const lost = () => refusal(0, "network");

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const tick = () => new Promise((done) => setTimeout(done, 5));

/** A file that remembers which pieces were read of it, and cannot be read whole. */
function fileOf(name = "f.xlsx", text = "0123456789") {
  const blob = new Blob([text]);
  return {
    name,
    size: blob.size,
    slices: [],
    slice(from, to) {
      this.slices.push([from, to]);
      return blob.slice(from, to);
    },
    arrayBuffer: () => assert.fail("the whole file was read"),
    text: () => assert.fail("the whole file was read"),
  };
}

/** A scripted server. `script.x(n, ...args)` answers the n-th call (from 0) of that name. */
function fake(script = {}) {
  const calls = [];
  const count = (name) => calls.filter(([n]) => n === name).length;
  const call =
    (name, fallback) =>
    async (...args) => {
      const at = count(name);
      calls.push([name, ...args]);
      return (script[name] ?? fallback)(at, ...args);
    };
  return {
    calls,
    count,
    names: () => calls.map(([n]) => n),
    startTableImport: call("startTableImport", () => answer()),
    sendTableImportPart: call("sendTableImportPart", () => answer()),
    finishTableImport: call("finishTableImport", () => planning()),
    readTableImport: call("readTableImport", () => ready()),
    stopTableImport: call("stopTableImport", () => undefined),
  };
}

const session = (api, waits = []) => {
  let keys = 0;
  const made = new ImportSession(api, FOLDER, {
    sleep: async (ms) => {
      waits.push(ms);
    },
    newKey: () => `key-${++keys}`,
  });
  made.seen = [];
  made.subscribe(() => made.seen.push(made.state));
  return made;
};
const numbers = (api) =>
  api.calls.filter(([n]) => n === "sendTableImportPart").map((c) => c[3]);
const failing = (error) => () => {
  throw error;
};

test("another type and an empty file are refused before anything is sent", async () => {
  assert.equal(refusedFile({ name: "a.pdf", size: 1 }), MESSAGES.type);
  assert.equal(refusedFile({ name: ".csv", size: 1 }), MESSAGES.type);
  assert.equal(refusedFile({ name: "a.XLSM", size: 1 }), null);
  const api = fake();
  const s = session(api);
  await s.choose(fileOf("a.pdf"));
  assert.deepEqual(s.state, { phase: "choose", problem: MESSAGES.type });
  await s.choose(fileOf("a.csv", ""));
  assert.deepEqual(s.state, { phase: "choose", problem: MESSAGES.empty });
  assert.deepEqual(api.calls, []);
});

test("parts go in order, two at a time, each a slice of the file", async () => {
  const gates = [deferred(), deferred(), deferred()];
  let flying = 0;
  let most = 0;
  const api = fake({
    sendTableImportPart: async (at) => {
      most = Math.max(most, ++flying);
      await gates[at].promise;
      flying -= 1;
      return answer();
    },
  });
  const s = session(api);
  const file = fileOf();
  const done = s.choose(file);
  await tick();
  assert.deepEqual(numbers(api), [1, 2]);
  assert.equal(api.count("finishTableImport"), 0);
  gates[0].resolve();
  await tick();
  assert.deepEqual(numbers(api), [1, 2, 3]);
  assert.equal(s.state.percent, 40);
  gates[1].resolve();
  gates[2].resolve();
  await done;
  assert.equal(most, 2);
  assert.deepEqual(file.slices, [
    [0, 4],
    [4, 8],
    [8, 12],
  ]);
  const sent = await Promise.all(
    api.calls
      .filter(([n]) => n === "sendTableImportPart")
      .map((c) => c[4].text()),
  );
  assert.deepEqual(sent, ["0123", "4567", "89"]);
  assert.deepEqual(api.calls[0].slice(1, 4), [
    FOLDER,
    { fileName: "f.xlsx", bytes: 10 },
    "key-1",
  ]);
  assert.equal(s.state.phase, "ready");
  assert.equal(s.state.importId, ID);
});

test("a failed part is sent again, then Try again goes on with the missing ones", async () => {
  let broken = true;
  const api = fake({
    sendTableImportPart: (_at, _folder, _id, number) => {
      if (number === 2 && broken) throw lost();
      return answer();
    },
    readTableImport: (at) => (at === 0 ? received([1, 3]) : ready()),
  });
  const waits = [];
  const s = session(api, waits);
  await s.choose(fileOf());
  assert.equal(numbers(api).filter((n) => n === 2).length, 4);
  assert.deepEqual(waits, [500, 1000, 2000]);
  assert.equal(s.state.phase, "failed");
  assert.equal(s.state.message, MESSAGES.connection);
  assert.equal(s.state.retry, "resume");
  assert.equal(api.count("finishTableImport"), 0);
  broken = false;
  const before = numbers(api).length;
  await s.retry();
  assert.deepEqual(numbers(api).slice(before), [2]);
  assert.equal(api.count("startTableImport"), 1);
  assert.equal(s.state.phase, "ready");
});

test("parts the server misses at finish are sent once more", async () => {
  const api = fake({
    finishTableImport: (at) => {
      if (at === 0) throw refusal(409, "conflict");
      return planning();
    },
    readTableImport: (at) => (at === 0 ? received([1, 2]) : ready()),
  });
  const s = session(api);
  await s.choose(fileOf());
  assert.deepEqual(numbers(api), [1, 2, 3, 3]);
  assert.equal(s.state.phase, "ready");
});

test("Stop ends the sending and an answer that comes late changes nothing", async () => {
  const gate = deferred();
  const api = fake({ sendTableImportPart: () => gate.promise });
  const s = session(api);
  const done = s.choose(fileOf());
  await tick();
  s.stop();
  const signal = api.calls.find(([n]) => n === "sendTableImportPart")[5];
  assert.equal(signal.aborted, true);
  gate.resolve(answer());
  await done;
  await tick();
  assert.deepEqual(s.state, { phase: "choose", problem: null });
  assert.equal(api.count("sendTableImportPart"), 2);
  assert.equal(api.count("finishTableImport"), 0);
  assert.equal(api.count("stopTableImport"), 1);
});

test("Stop before the start has answered still stops that import, before the next one", async () => {
  const gate = deferred();
  const api = fake({
    startTableImport: (at) => (at === 0 ? gate.promise : answer()),
  });
  const s = session(api);
  const first = s.choose(fileOf("a.xlsx"));
  await tick();
  s.stop();
  const second = s.choose(fileOf("b.xlsx"));
  await tick();
  assert.equal(api.count("startTableImport"), 1);
  gate.resolve(answer());
  await Promise.all([first, second]);
  assert.deepEqual(api.names().slice(0, 3), [
    "startTableImport",
    "stopTableImport",
    "startTableImport",
  ]);
  assert.equal(s.state.fileName, "b.xlsx");
});

test("an answer for the file before does not replace the new file", async () => {
  const gate = deferred();
  const api = fake({
    readTableImport: (at) => (at === 0 ? gate.promise : ready(csv)),
  });
  const s = session(api);
  const first = s.choose(fileOf("a.xlsx"));
  await tick();
  await s.choose(fileOf("b.csv"));
  gate.resolve(ready(budget));
  await first;
  assert.equal(s.state.fileName, "b.csv");
  assert.equal(s.state.plan, csv);
});

test("the state is asked every second, slower after a while, and shows how far it is", async () => {
  assert.deepEqual(
    [0, 14, 15, 44, 45].map(pollWait),
    [1000, 1000, 2000, 2000, 4000],
  );
  const api = fake({
    readTableImport: (at) =>
      at === 0 ? planning({ stage: "comparing", rowsCompared: 3 }) : ready(),
  });
  const waits = [];
  const s = session(api, waits);
  await s.choose(fileOf());
  assert.deepEqual(waits, [1000, 1000]);
  assert.deepEqual(
    s.seen.filter((x) => x.phase === "reading").map((x) => [x.stage, x.rows]),
    [
      ["reading", 7],
      ["comparing", 3],
    ],
  );
});

const ends = async (script) => {
  const api = fake(script);
  const s = session(api);
  await s.choose(fileOf());
  return { api, s, state: s.state };
};
const said = async (script) => {
  const { state } = await ends(script);
  assert.equal(state.phase, "failed");
  return [state.message, state.retry];
};
const failedWith = (code, message) => () =>
  answer({ state: "failed", error: { code, message } });

test("a failed import shows the server's message, an interrupted one starts again", async () => {
  assert.deepEqual(
    await said({
      readTableImport: failedWith("file-unreadable", "Atlas cannot read it."),
    }),
    ["Atlas cannot read it.", null],
  );
  const { api, s, state } = await ends({
    readTableImport: failedWith("interrupted", "Start it again."),
  });
  assert.equal(state.retry, "again");
  await s.retry();
  const starts = api.calls.filter(([n]) => n === "startTableImport");
  assert.deepEqual(
    starts.map((c) => c[3]),
    ["key-1", "key-2"],
  );
});

test("gone, another running, too large, signed out and no right each have a sentence", async () => {
  assert.deepEqual(
    await said({ readTableImport: failing(refusal(404, "not-found")) }),
    [MESSAGES.over, "again"],
  );
  assert.deepEqual(
    await said({ startTableImport: failing(refusal(404, "not-found")) }),
    [MESSAGES.noFolder, null],
  );
  const running = "You have another import running.";
  assert.deepEqual(
    await said({
      startTableImport: failing(refusal(429, "capacity-exceeded", running)),
    }),
    [running, "again"],
  );
  assert.deepEqual(
    await said({
      startTableImport: failing(
        refusal(413, "request-too-large", "At most 200 MiB."),
      ),
    }),
    ["At most 200 MiB.", null],
  );
  assert.deepEqual(
    await said({
      sendTableImportPart: failing(refusal(401, "authentication-required")),
    }),
    [MESSAGES.signedOut, null],
  );
  assert.deepEqual(
    await said({ finishTableImport: failing(refusal(403, "forbidden")) }),
    [MESSAGES.noRight, null],
  );
});

test("a busy server is waited for at finish", async () => {
  const api = fake({
    finishTableImport: (at) => {
      if (at < 2) throw refusal(429, "capacity-exceeded", "Atlas is busy.");
      return planning();
    },
  });
  const waits = [];
  const s = session(api, waits);
  await s.choose(fileOf());
  assert.deepEqual(waits.slice(0, 2), [10_000, 10_000]);
  assert.equal(s.seen.filter((x) => x.waiting).length, 2);
  assert.equal(s.state.phase, "ready");
});

test("handing over keeps the import, a Stop after it stops nothing", async () => {
  const api = fake();
  const s = session(api);
  await s.choose(fileOf());
  s.handOver();
  s.stop();
  await tick();
  assert.equal(api.count("stopTableImport"), 0);
});

test("a server busy past every try fails with its words and can go on", async () => {
  const api = fake({
    finishTableImport: failing(
      refusal(429, "capacity-exceeded", "Atlas is busy."),
    ),
  });
  const waits = [];
  const s = session(api, waits);
  await s.choose(fileOf());
  assert.equal(api.count("finishTableImport"), 19);
  assert.equal(waits.length, 18);
  assert.deepEqual(
    [s.state.phase, s.state.message, s.state.retry],
    ["failed", "Atlas is busy.", "resume"],
  );
});

const json = (status, body) => Response.json(body, { status });
const OTHER = {
  importId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  folderId: "550e8400-e29b-41d4-a716-446655440000",
};
const refused = (code, error, details) => ({
  error,
  code,
  requestId: "req-1",
  ...details,
});
/** The real client over `answerTo(method, path, calls)`. */
const wired = (answerTo) => {
  const calls = [];
  const client = createManagedClient(async (path, init = {}) => {
    if (path === "/api/auth/csrf")
      return Response.json({ token: "c".repeat(43) });
    const method = init.method ?? "GET";
    calls.push([method, path]);
    return answerTo(method, path, calls);
  });
  return { client, calls };
};
/** As `session`, with keys the client takes. */
const real = (client, waits = []) =>
  new ImportSession(client, FOLDER, {
    sleep: async (ms) => {
      waits.push(ms);
    },
    newKey: () => "3f2504e0-4f89-41d3-9a0c-0305e82c3302",
  });

test("the real refusal of a second import is understood, and the other one stopped", async () => {
  const words =
    "You have another import running. Stop it or wait until it has finished.";
  let starts = 0;
  const { client, calls } = wired((method) => {
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (method === "POST" && !starts++)
      return json(429, refused("capacity-exceeded", words, { import: OTHER }));
    return Response.json(ready());
  });
  const s = real(client);
  await s.choose(fileOf());
  assert.deepEqual(
    [s.state.phase, s.state.message, s.state.other],
    ["failed", words, OTHER],
  );
  assert.equal(calls.length, 1);
  await s.stopOther();
  assert.deepEqual(calls[1], [
    "DELETE",
    `/api/v1/folders/${OTHER.folderId}/table-imports/${OTHER.importId}`,
  ]);
  assert.equal(calls[2][0], "POST");
  assert.equal(s.state.phase, "ready");
});

test("the other import is not stopped when stopping fails, and the action stays", async () => {
  const { client, calls } = wired((method) =>
    method === "DELETE"
      ? json(500, refused("internal", "no", {}))
      : json(429, refused("capacity-exceeded", "Running.", { import: OTHER })),
  );
  const s = real(client);
  await s.choose(fileOf());
  await s.stopOther();
  assert.deepEqual(
    [s.state.message, s.state.other, s.state.stopping],
    [MESSAGES.stopFailed, OTHER, undefined],
  );
  assert.equal(calls.filter(([m]) => m === "POST").length, 1);
});

test("the real 409 with missing parts sends them without asking finish again", async () => {
  let finishes = 0;
  const { client, calls } = wired((method, path) => {
    if (path.endsWith("/finish"))
      return finishes++
        ? Response.json(planning())
        : json(
            409,
            refused("conflict", "A part is missing.", { missingParts: [3] }),
          );
    if (method === "GET")
      return Response.json(finishes > 1 ? ready() : received([1, 2]));
    return Response.json(answer());
  });
  const waits = [];
  const s = real(client, waits);
  await s.choose(fileOf());
  assert.equal(finishes, 2);
  assert.deepEqual(waits, [1000]);
  assert.equal(calls.filter(([m]) => m === "PUT").length, 4);
  assert.equal(s.state.phase, "ready");
});

test("the refusal details are checked, and a wrong one leaves the refusal readable", async () => {
  const thrown = async (status, body) => {
    const { client } = wired(() => json(status, body));
    return client.readTableImport(FOLDER, ID).catch((error) => error);
  };
  const good = await thrown(
    409,
    refused("conflict", "Missing.", { missingParts: [2, 5] }),
  );
  assert.deepEqual([good.code, good.missingParts], ["conflict", [2, 5]]);
  for (const details of [
    { import: { importId: "x", folderId: FOLDER } },
    { missingParts: [0] },
    { missingParts: [1.5] },
  ]) {
    const error = await thrown(409, refused("conflict", "Said.", details));
    assert.deepEqual(
      [error.message, error.runningImport, error.missingParts],
      ["Said.", null, []],
    );
  }
});

test("the choices are the name, the tables left out, suggestions and dates", () => {
  const picks = choices.startingPicks(budget);
  assert.equal(picks.name, "budget-2027");
  assert.deepEqual(choices.buildChoices(budget, picks), {
    name: "budget-2027",
    leftOut: [],
    suggestions: [],
    dates: [],
  });
  const [suggestion] = budget.suggestions.items;
  const taken = new Set([choices.suggestionId(suggestion)]);
  assert.deepEqual(
    choices.buildChoices(budget, {
      ...picks,
      name: "  Budget  ",
      taken,
      leftOut: new Set(["b", "a"]),
    }),
    {
      name: "Budget",
      leftOut: ["a", "b"],
      suggestions: [{ from: "d", column: "supplier", to: "c" }],
      dates: [],
    },
  );
  assert.deepEqual(
    choices.buildChoices(budget, {
      ...picks,
      taken,
      leftOut: new Set(["c"]),
    }).suggestions,
    [],
  );
  const dates = (orders) =>
    choices.buildChoices(csv, {
      ...choices.startingPicks(csv),
      orders: new Map(orders),
    }).dates;
  assert.deepEqual(dates([]), []);
  assert.deepEqual(dates([[1, "text"]]), []);
  assert.deepEqual(dates([[1, "month-first"]]), [
    { column: 1, order: "month-first" },
  ]);
  assert.deepEqual(dates([[2, "day-first"]]), []);
});

test("the plan is put into words", () => {
  assert.deepEqual(
    budget.sheets.items.map((sheet) => view.becomesText(budget, sheet)),
    [
      "A table",
      "A table",
      "Two tables",
      "Added up in Projects",
      "Choices of Status",
      "A chart",
    ],
  );
  assert.equal(
    view.cutConnections(budget, "c", new Set(["c"])),
    "The connection from Supplier in Orders becomes text.",
  );
  assert.equal(view.cutConnections(budget, "c", new Set(["b", "c"])), null);
  assert.equal(view.keptTables(budget, new Set(["a"])), 3);
  assert.equal(view.csvColumnName(csv, 1), "when");
});

test("real plans pass the guard, whole, shortened and without a comparison", async () => {
  const wire = (plan) => JSON.parse(JSON.stringify(ready(plan)));
  const short = await planOf(budgetBytes, "workbook", "budget-2027.xlsx", {
    items: 1,
    text: 2000,
    bytes: 2 * 1024 * 1024,
  });
  assert.ok(short.sheets.count > short.sheets.items.length);
  for (const plan of [
    budget,
    csv,
    short,
    { ...budget, comparison: null, comparisonError: "Not compared." },
  ])
    assert.deepEqual(parseTableImport(wire(plan)).plan, wire(plan).plan);
  assert.throws(() => parseTableImport({ ...wire(budget), extra: 1 }));
  assert.throws(() => parseTableImport(wire({ ...budget, sheets: [] })));
});

test("the five calls name their address, headers and body", async () => {
  const seen = [];
  const client = createManagedClient(async (path, init = {}) => {
    if (path === "/api/auth/csrf")
      return Response.json({ token: "c".repeat(43) });
    seen.push([init.method ?? "GET", path, init.headers, init.body]);
    return init.method === "DELETE"
      ? new Response(null, { status: 204 })
      : Response.json(answer());
  });
  const key = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
  const at = `/api/v1/folders/${FOLDER}/table-imports`;
  const part = new Blob(["0123"]);
  await client.startTableImport(FOLDER, { fileName: "f.xlsx", bytes: 10 }, key);
  await client.sendTableImportPart(FOLDER, ID, 2, part);
  await client.finishTableImport(FOLDER, ID);
  await client.readTableImport(FOLDER, ID);
  await client.stopTableImport(FOLDER, ID);
  assert.deepEqual(
    seen.map(([method, path]) => [method, path]),
    [
      ["POST", at],
      ["PUT", `${at}/${ID}/parts/2`],
      ["POST", `${at}/${ID}/finish`],
      ["GET", `${at}/${ID}`],
      ["DELETE", `${at}/${ID}`],
    ],
  );
  const header = (n, name) => new Headers(seen[n][2]).get(name);
  assert.equal(header(0, "Idempotency-Key"), key);
  assert.deepEqual(JSON.parse(seen[0][3]), { fileName: "f.xlsx", bytes: 10 });
  assert.equal(header(1, "Content-Type"), "application/octet-stream");
  assert.equal(seen[1][3], part);
  assert.ok(header(1, "X-CSRF-Token"));
  assert.equal(seen[2][3], undefined);
});

test("nothing outside the window's folder imports the window", () => {
  const src = fileURLToPath(new URL("../../src/", import.meta.url));
  const lines = readdirSync(src, { recursive: true })
    .filter((file) => /\.(ts|tsx|mjs|js)$/.test(file))
    .filter((file) => !file.startsWith("managed/table-import/"))
    .flatMap((file) =>
      readFileSync(`${src}${file}`, "utf8")
        .split("\n")
        .filter((line) => /["'][^"']*table-import\//.test(line))
        .map((line) => [file, line]),
    );
  // The client and its guards take the answers' types from the model, and nothing else.
  assert.deepEqual([...new Set(lines.map(([file]) => file))].sort(), [
    "managed/client.ts",
    "managed/guards.ts",
  ]);
  for (const [, line] of lines)
    assert.match(line, /^import type .*table-import\/import-model";$/);
});

test("the two numbers of a limit are taken together, as whole numbers, or refused", () => {
  const read = (numbers) => {
    const limit = {
      code: "tables",
      table: null,
      sheet: null,
      column: null,
      letter: null,
      words: "Too many.",
      ...numbers,
    };
    const plan = { ...budget, limits: { count: 1, items: [limit] } };
    return parseTableImport(answer({ state: "ready", plan })).plan.limits
      .items[0];
  };
  assert.deepEqual(
    [read({ count: 51, most: 50 }).count, read({ count: 51, most: 50 }).most],
    [51, 50],
  );
  assert.equal(read({}).count, undefined);
  for (const wrong of [
    { count: 51 },
    { most: 50 },
    { count: -1, most: 50 },
    { count: 51, most: 1.5 },
    { count: "51", most: 50 },
  ])
    assert.throws(() => read(wrong), JSON.stringify(wrong));
});

test("switching tables off is only offered where a table can stay", () => {
  const limit = (code, table, numbers = {}) => ({
    code,
    table,
    sheet: null,
    column: null,
    letter: null,
    words: "Too much.",
    ...numbers,
  });
  const can = (rows, limits, count = rows.length) =>
    view.canLiftLimits({
      ...budget,
      tables: {
        count,
        items: rows.map((n, at) => ({
          ...budget.tables.items[0],
          key: `t${at}`,
          rows: n,
        })),
      },
      limits: { count: limits.length, items: limits },
    });
  const over = (at) => limit("rows", `t${at}`);
  assert.equal(can([9], [over(0)]), false);
  assert.equal(can([9, 2], [over(0)]), true);
  assert.equal(can([9, 9], [over(0), over(1)]), false);
  const together = (count, most) =>
    limit("workspace-rows", null, { count, most });
  assert.equal(can([6, 7], [together(13, 5)]), false);
  assert.equal(can([6, 5], [together(11, 5)]), true);
  // The one that fits together has a limit of its own.
  assert.equal(can([6, 5], [together(11, 5), over(1)]), false);
  // A table the list does not spell out may be the one that stays.
  assert.equal(can([9], [over(0)], 2), true);
  assert.equal(can([9, 2], [limit("long-more", null)]), false);
});
