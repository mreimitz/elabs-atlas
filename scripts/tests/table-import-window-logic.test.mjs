/**
 * DG-592 (slice 592-E): the logic of the import window without React: sending the file in parts,
 * the states that follow up to the workbook, every way a Stop can end, the choices object, tables
 * a shortened plan does not list, limits, the plan guard over real plans, the six calls of the
 * client, and that one lazy host alone imports the window.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-import-window-logic.test.mjs
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { planImport } from "../../server/managed/table-import-plan.mjs";
import { TABLE_IMPORT_LIMITS } from "../../server/managed/table-import-limits.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/managed/${path}`);
const {
  ImportSession,
  refusedFile,
  pollWait,
  MESSAGES,
  FILE_BYTES_MAX,
  FILE_LIMIT_TEXT,
} = await load("table-import/import-session.ts");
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
const RESULT = {
  documentId: "9b2e4c1a-3d5f-4a6b-8c7d-0e1f2a3b4c5d",
  tables: 4,
  rows: 20,
  notFitting: 0,
  unlinked: { missing: 0, twice: 0 },
};
const finished = () =>
  answer({ state: "done", fileName: null, result: RESULT });
const writing = (rowsWritten) =>
  answer({
    state: "committing",
    progress: {
      bytesReceived: 10,
      stage: "writing",
      rowsRead: 0,
      rowsCompared: 0,
      rowsWritten,
    },
  });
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
    commitTableImport: call("commitTableImport", () => finished()),
    readTableImport: call("readTableImport", () => ready()),
    stopTableImport: call("stopTableImport", () => undefined),
  };
}

const session = (api, waits = [], options = {}) => {
  let keys = 0;
  const made = new ImportSession(api, FOLDER, {
    sleep: async (ms) => {
      waits.push(ms);
    },
    newKey: () => `key-${++keys}`,
    ...options,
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
/** For the tests that wait for a limit of their own: without it they would hang the run. */
const SOON = { timeout: 20_000 };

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

/** A time limit that is over as soon as `pass()` is called, and never by itself. */
const limits = () => {
  const open = new Set();
  return {
    open,
    limit: (ms, over) => {
      const entry = { ms, over };
      open.add(entry);
      return () => open.delete(entry);
    },
    pass: async () => {
      for (const entry of [...open]) {
        open.delete(entry);
        entry.over();
      }
      await tick();
    },
  };
};
const never = () => new Promise(() => {});
const CHOICES = { name: "B", leftOut: [], suggestions: [], dates: [] };
/** A session that shows the plan, ready for Create. */
const shown = async (script, options, waits = []) => {
  const api = fake(script);
  const s = session(api, waits, options);
  await s.choose(fileOf());
  assert.equal(s.state.phase, "ready");
  waits.length = 0;
  return { api, s };
};
/** The n-th read after the plan, which the first read gives. */
const later = (answers) => (at) => (at === 0 ? ready() : answers(at - 1));
const commits = (api) =>
  api.calls
    .filter(([n]) => n === "commitTableImport")
    .map((c) => c.slice(1, 5));

test("Create makes the workbook and says how many rows are written", async () => {
  const waits = [];
  const { api, s } = await shown(
    {
      commitTableImport: () => writing(0),
      readTableImport: later((at) => (at === 0 ? writing(12) : finished())),
    },
    {},
    waits,
  );
  assert.equal(api.count("commitTableImport"), 0);
  s.seen.length = 0;
  await s.create(CHOICES);
  assert.deepEqual(commits(api), [[FOLDER, ID, CHOICES, "key-2"]]);
  assert.deepEqual(waits, [1000, 1000]);
  assert.deepEqual(
    s.seen.filter((x) => x.phase === "making").map((x) => [x.rows, x.of]),
    [
      [0, 20],
      [0, 20],
      [12, 20],
    ],
  );
  assert.deepEqual(s.state, {
    phase: "done",
    fileName: "f.xlsx",
    ...RESULT,
  });
  // The workbook is there: neither Stop nor closing touches it.
  s.stop();
  s.close();
  await tick();
  assert.equal(api.count("stopTableImport"), 0);
});

test("the rows to write are those of the tables brought in, or unknown", async () => {
  const of = async (plan, leftOut) => {
    const { s } = await shown({ readTableImport: () => ready(plan) });
    void s.create({ ...CHOICES, leftOut });
    return s.state.of;
  };
  assert.equal(await of(budget, ["b"]), 12);
  const more = { ...budget, tables: { ...budget.tables, count: 5 } };
  assert.equal(await of(more, []), null);
});

test("a lost Create is tried again with the same key, other choices get a new one", async () => {
  let gone = true;
  const { api, s } = await shown({
    commitTableImport: (_at, _f, _i, sent) => {
      if (gone) throw lost();
      if (sent.name === "B") throw refusal(422, "validation-failed", "No.");
      return finished();
    },
  });
  await s.create(CHOICES);
  assert.deepEqual(
    [s.state.phase, s.state.message, s.state.retry, s.state.making],
    ["failed", MESSAGES.makingConnection, "resume", true],
  );
  assert.equal(s.busy(), true);
  gone = false;
  await s.retry();
  assert.equal(s.state.phase, "ready");
  await s.create({ ...CHOICES, name: "C" });
  const keys = commits(api).map((c) => c[3]);
  assert.deepEqual([...new Set(keys.slice(0, -1))], ["key-2"]);
  assert.equal(keys.length, 6);
  assert.equal(keys.at(-1), "key-3");
  assert.equal(s.state.phase, "done");
});

test("choices the server refuses lead back to the plan with its sentence", async () => {
  const { api, s } = await shown({
    commitTableImport: failing(
      refusal(422, "validation-failed", "The name is taken."),
    ),
  });
  await s.create(CHOICES);
  assert.deepEqual(s.state, {
    phase: "ready",
    fileName: "f.xlsx",
    importId: ID,
    plan: budget,
    problem: "The name is taken.",
  });
  assert.equal(api.count("stopTableImport"), 0);
});

test("a Create that had begun already is followed, one that could not begin says why", async () => {
  const conflict = failing(refusal(409, "conflict", "Started already."));
  const begun = await shown({
    commitTableImport: conflict,
    readTableImport: later((at) => (at === 0 ? writing(3) : finished())),
  });
  await begun.s.create(CHOICES);
  assert.equal(begun.s.state.phase, "done");
  const not = await shown({ commitTableImport: conflict });
  await not.s.create(CHOICES);
  assert.deepEqual(
    [not.s.state.phase, not.s.state.problem],
    ["ready", "Started already."],
  );
});

test("a busy server is waited for after Create, as at finish", async () => {
  const waits = [];
  const { s } = await shown(
    {
      commitTableImport: (at) => {
        if (at < 2) throw refusal(429, "capacity-exceeded", "Atlas is busy.");
        return finished();
      },
    },
    {},
    waits,
  );
  await s.create(CHOICES);
  assert.deepEqual(waits, [10_000, 10_000]);
  assert.equal(
    s.seen.filter((x) => x.phase === "making" && x.waiting).length,
    2,
  );
  assert.equal(s.state.phase, "done");
  const full = await shown({
    commitTableImport: failing(
      refusal(429, "capacity-exceeded", "Atlas is busy."),
    ),
  });
  await full.s.create(CHOICES);
  assert.equal(full.api.count("commitTableImport"), 19);
  assert.deepEqual(
    [full.s.state.phase, full.s.state.problem],
    ["ready", "Atlas is busy."],
  );
});

test("another import that holds Create back can be stopped, the plan stays", async () => {
  const { api, s } = await shown({
    commitTableImport: (at) => {
      if (at) return finished();
      throw new ManagedApiError(
        429,
        "capacity-exceeded",
        "You have another import running.",
        null,
        [],
        null,
        null,
        OTHER,
      );
    },
  });
  await s.create(CHOICES);
  assert.equal(api.count("commitTableImport"), 1);
  assert.deepEqual([s.state.phase, s.state.other], ["ready", OTHER]);
  await s.stopOther();
  assert.deepEqual(api.calls.at(-1).slice(1, 3), [
    OTHER.folderId,
    OTHER.importId,
  ]);
  assert.deepEqual(s.state, {
    phase: "ready",
    fileName: "f.xlsx",
    importId: ID,
    plan: budget,
  });
  await s.create(CHOICES);
  assert.equal(s.state.phase, "done");
});

test("signed out, no right and gone have a sentence before and after Create began", async () => {
  const after = async (script) => {
    const { s } = await shown(script);
    await s.create(CHOICES);
    assert.equal(s.state.phase, "failed");
    return [s.state.message, s.state.retry];
  };
  const refusals = [
    [401, "authentication-required"],
    [403, "forbidden"],
    [404, "not-found"],
  ];
  const expected = [
    [MESSAGES.signedOut, null, MESSAGES.makingSignedOut, null],
    [MESSAGES.noRight, null, MESSAGES.makingNoRight, null],
    [MESSAGES.over, "again", MESSAGES.makingGone, null],
  ];
  for (const [at, [status, code]] of refusals.entries()) {
    const no = failing(refusal(status, code));
    assert.deepEqual(
      [
        ...(await after({ commitTableImport: no })),
        ...(await after({
          commitTableImport: () => writing(0),
          readTableImport: later(no),
        })),
      ],
      expected[at],
    );
  }
});

test("a look the server refuses after Create leaves the workbook perhaps being made", async () => {
  for (const status of [400, 413, 422, 429]) {
    const { api, s } = await shown({
      commitTableImport: () => writing(0),
      readTableImport: later((at) => {
        if (at === 0) throw refusal(status, "refused", "Not now.");
        return finished();
      }),
    });
    await s.create(CHOICES);
    assert.deepEqual(
      [s.state.phase, s.state.retry, s.state.making, s.busy(), s.state.message],
      ["failed", "resume", true, true, `Not now. ${MESSAGES.makingStill}`],
      String(status),
    );
    assert.equal(api.count("stopTableImport"), 0);
    await s.retry();
    assert.equal(s.state.phase, "done");
  }
});

test("a look refused after Create had begun already is no refusal of Create", async () => {
  const { s } = await shown({
    commitTableImport: failing(refusal(409, "conflict", "Started already.")),
    readTableImport: later(failing(refusal(429, "rate-limited", "Not now."))),
  });
  await s.create(CHOICES);
  assert.deepEqual(
    [s.state.phase, s.state.making, s.busy()],
    ["failed", true, true],
  );
});

test("a busy server on Try again does not lead back to the plan of a begun workbook", async () => {
  const busy = refusal(429, "capacity-exceeded", "Atlas is busy.");
  // Taken before, or sent before without an answer: both may be being made.
  for (const first of [() => writing(0), failing(lost())]) {
    let again = false;
    const { s } = await shown({
      commitTableImport: () => {
        if (again) throw busy;
        return first();
      },
      readTableImport: later(failing(lost())),
    });
    await s.create(CHOICES);
    assert.equal(s.state.making, true);
    again = true;
    await s.retry();
    assert.deepEqual(
      [s.state.phase, s.state.making, s.busy()],
      ["failed", true, true],
    );
  }
});

test("work that may still run is asked about, also where it cannot be tried again", async () => {
  const busy = async (script) => {
    const { s } = await shown(script);
    await s.create(CHOICES);
    assert.deepEqual([s.state.phase, s.state.retry], ["failed", null]);
    return s.busy();
  };
  for (const [status, after] of [
    [401, true],
    [403, true],
    [404, false], // gone: nothing is left to stop
  ])
    assert.equal(
      await busy({
        commitTableImport: () => writing(0),
        readTableImport: later(failing(refusal(status, "refused"))),
      }),
      after,
      String(status),
    );
  assert.equal(
    await busy({ commitTableImport: failing(refusal(401, "refused")) }),
    false,
  );
});

test("a workbook that could not be made says why, and the file can be sent again", async () => {
  for (const code of ["interrupted", "file-too-complex", "import-failed"]) {
    const { api, s } = await shown({
      commitTableImport: () => writing(0),
      readTableImport: (at) =>
        at === 1 ? failedWith(code, `Said ${code}.`)() : ready(),
    });
    await s.create(CHOICES);
    assert.deepEqual(
      [s.state.phase, s.state.message, s.state.retry, s.busy()],
      ["failed", `Said ${code}.`, "again", false],
    );
    await s.retry();
    assert.equal(api.count("startTableImport"), 2);
    assert.equal(s.state.phase, "ready");
  }
});

/** A session whose workbook is being made, and stays so: the wait for the next look never ends. */
const making = async (script, options) => {
  let now = writing(3);
  let still = false;
  const { api, s } = await shown(
    {
      commitTableImport: () => writing(0),
      readTableImport: later(() => now),
      ...script,
    },
    { sleep: () => (still ? never() : tick()), ...options },
  );
  still = true;
  void s.create(CHOICES);
  await tick();
  assert.equal(s.state.phase, "making");
  return { api, s, answers: (next) => (now = next) };
};

test("Stop while the workbook is made stops it on the server", async () => {
  const { api, s } = await making();
  s.stop();
  assert.equal(s.state.stopping, true);
  await tick();
  assert.equal(api.count("stopTableImport"), 1);
  assert.deepEqual(s.state, {
    phase: "choose",
    problem: null,
    notice: MESSAGES.stopped,
  });
});

test("Stop that comes too late shows the workbook and deletes nothing", async () => {
  const { api, s, answers } = await making();
  answers(finished());
  s.stop();
  await tick();
  assert.equal(s.state.phase, "done");
  assert.equal(s.state.documentId, RESULT.documentId);
  assert.equal(api.count("stopTableImport"), 0);
});

test("only an import that failed is said to have made nothing", async () => {
  const { s, answers } = await making();
  answers(failedWith("import-failed", "No.")());
  s.stop();
  await tick();
  assert.equal(s.state.notice, MESSAGES.stoppedUnmade);
});

test(
  "a stop the server does not confirm never says that nothing was made",
  SOON,
  async () => {
    for (const stop of [
      failing(refusal(404, "not-found")),
      failing(refusal(500, "internal")),
      never,
    ]) {
      const time = limits();
      const { s } = await making(
        { stopTableImport: stop },
        { limit: time.limit },
      );
      s.stop();
      await tick();
      await time.pass();
      assert.deepEqual(s.state, {
        phase: "choose",
        problem: MESSAGES.stopUnsure,
      });
    }
  },
);

test("closing while the workbook is made stops it, also during a Stop", async () => {
  const first = await making();
  assert.equal(first.s.busy(), true);
  first.s.close();
  await tick();
  assert.equal(first.api.count("stopTableImport"), 1);
  const second = await making();
  second.api.readTableImport = never;
  second.s.stop();
  second.s.close();
  await tick();
  assert.equal(second.api.count("stopTableImport"), 1);
  assert.deepEqual(second.s.state, { phase: "choose", problem: null });
});

test(
  "an unanswered Stop is said after a while and does not hold the next file back",
  SOON,
  async () => {
    const time = limits();
    const api = fake({ stopTableImport: never });
    const s = session(api, [], { limit: time.limit });
    await s.choose(fileOf("a.xlsx"));
    s.stop();
    await tick();
    assert.deepEqual(s.state, { phase: "choose", problem: null });
    await time.pass();
    assert.deepEqual(s.state, {
      phase: "choose",
      problem: MESSAGES.stopUnanswered,
    });
    // The next file, chosen while another stop hangs, starts once the limit is over.
    await s.choose(fileOf("b.xlsx"));
    s.stop();
    const next = s.choose(fileOf("c.xlsx"));
    await tick();
    assert.equal(api.count("startTableImport"), 2);
    await time.pass();
    await next;
    assert.equal(api.count("startTableImport"), 3);
    assert.deepEqual([s.state.phase, s.state.fileName], ["ready", "c.xlsx"]);
    assert.equal(time.open.size, 0);
  },
);

test(
  "another import whose stop is not answered stays, with its action",
  SOON,
  async () => {
    const time = limits();
    const s = session(
      fake({
        stopTableImport: never,
        startTableImport: () => {
          throw new ManagedApiError(
            429,
            "capacity-exceeded",
            "Running.",
            null,
            [],
            null,
            null,
            OTHER,
          );
        },
      }),
      [],
      { limit: time.limit },
    );
    await s.choose(fileOf());
    const stopped = s.stopOther();
    assert.equal(s.state.stopping, true);
    await time.pass();
    await stopped;
    assert.deepEqual(
      [s.state.message, s.state.other, s.state.stopping],
      [MESSAGES.otherUnanswered, OTHER, undefined],
    );
  },
);

test("the size the window names is the server's", () => {
  assert.equal(FILE_BYTES_MAX, TABLE_IMPORT_LIMITS.fileBytes);
  assert.equal(FILE_LIMIT_TEXT, ".xlsx, .xlsm or .csv, at most 200 MiB.");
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

test("a file above this server's own limit is refused with the server's sentence", async () => {
  const words = "Atlas imports files of at most 50 MiB.";
  const { client, calls } = wired(() =>
    json(413, refused("request-too-large", words)),
  );
  const s = real(client);
  await s.choose(fileOf());
  assert.deepEqual([s.state.phase, s.state.message], ["failed", words]);
  // The same file again would be refused again.
  assert.ok(!s.state.retry);
  assert.equal(calls.length, 1);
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

test("a formula column can keep the values Excel saved, while its table is brought in", () => {
  const picks = choices.startingPicks(budget);
  const offers = (leftOut = []) =>
    choices
      .savedOffers(budget, new Set(leftOut))
      .map((f) => `${f.table}.${f.column}`);
  assert.deepEqual(offers().sort(), [
    "a.left",
    "a.ordered",
    "b.day_rate",
    "b.price",
  ]);
  assert.deepEqual(offers(["b"]).sort(), ["a.left", "a.ordered"]);
  const saved = new Set(
    choices.savedOffers(budget, new Set()).map(choices.savedId),
  );
  const sent = (leftOut) =>
    choices.buildChoices(budget, {
      ...picks,
      saved,
      leftOut: new Set(leftOut),
    }).savedValues;
  assert.equal(sent([]).length, 4);
  assert.deepEqual(
    sent(["b"])
      .map((v) => `${v.table}.${v.column}`)
      .sort(),
    ["a.left", "a.ordered"],
  );
  assert.deepEqual(Object.keys(sent([])[0]), ["table", "column"]);
  assert.equal(sent(["a", "b"]), undefined);
});

/** The budget with a list of tables too short for c and d, and `allTables` naming them. */
const shortened = {
  ...budget,
  tables: { count: 4, items: budget.tables.items.slice(0, 2) },
};
/** The same, kept before a plan had `allTables`. */
const { allTables: _allTables, ...clipped } = shortened;

test("tables a shortened plan does not list are found and can be left out", () => {
  const unlisted = view.unlistedTables(clipped);
  assert.deepEqual(unlisted.map((t) => [t.key, t.sheet]).sort(), [
    ["c", "Suppliers"],
    ["d", "Suppliers"],
  ]);
  for (const { where } of unlisted) assert.match(where, /^the table [A-Z]+\d+/);
  assert.deepEqual(view.unlistedTables(budget), []);
  const picks = {
    ...choices.startingPicks(clipped),
    leftOut: new Set(["d", "a"]),
  };
  assert.deepEqual(choices.buildChoices(clipped, picks).leftOut, ["a", "d"]);
  assert.equal(view.keptTables(clipped, picks.leftOut), 2);
  assert.equal(view.keptRows(clipped, new Set()), null);
  assert.equal(view.keptRows(clipped, new Set(["c", "d"])), 12);
  assert.match(view.summaryLine(clipped, new Set(), 0), /at least 12 rows/);
});

test("every table a shortened plan names in short is known with its rows", () => {
  const [a, b, c, d] = budget.tables.items;
  assert.deepEqual(
    view.unlistedTables(shortened).map((t) => t.short),
    [c, d].map(({ key, sheet, range, title, rows }) => ({
      key,
      sheet,
      range,
      title,
      rows,
    })),
  );
  assert.deepEqual(view.unlistedTables(budget), []);
  assert.equal(view.tableTitle(shortened, "d"), d.title);
  const all = a.rows + b.rows + c.rows + d.rows;
  assert.equal(view.keptRows(shortened, new Set()), all);
  assert.equal(view.keptRows(shortened, new Set(["d"])), all - d.rows);
  const line = view.summaryLine(shortened, new Set(["d"]), 0);
  assert.ok(line.startsWith(`3 tables, ${all - d.rows} rows, `), line);
  const picks = {
    ...choices.startingPicks(shortened),
    leftOut: new Set(["d", "a"]),
  };
  assert.deepEqual(choices.buildChoices(shortened, picks).leftOut, ["a", "d"]);
});

test("marked values are said as at least while a table or column is not listed", () => {
  const marked = (plan, change = (table) => table) => {
    const copy = structuredClone(plan);
    for (const table of copy.tables.items)
      for (const column of table.columns.items) delete column.unfit;
    copy.tables.items[0].columns.items[0].unfit = { count: 3 };
    change(copy.tables.items[0]);
    return copy;
  };
  const line = (plan, off = []) => view.summaryLine(plan, new Set(off), 0);
  const exact = /, 3 marked values kept as typed$/;
  const least = /, at least 3 marked values kept as typed$/;
  assert.match(line(marked(budget)), exact);
  assert.match(line(marked(shortened)), least);
  assert.match(line(marked(shortened), ["c", "d"]), exact);
  assert.match(
    line(marked(budget, (table) => void (table.columns.count += 1))),
    least,
  );
});

test("a table named in none of the plan's lists is still named in short", () => {
  const e = { key: "e", sheet: "Far", range: "A1:B9", title: "Far", rows: 8 };
  const plan = {
    ...shortened,
    tables: { ...shortened.tables, count: 5 },
    allTables: { count: 5, items: [...budget.allTables.items, e] },
  };
  assert.deepEqual(
    view.unlistedTables(plan).map((t) => t.key),
    ["c", "d", "e"],
  );
  assert.equal(
    view.keptRows(plan, new Set()) - view.keptRows(plan, new Set(["e"])),
    8,
  );
});

const limitOf = (code, over = {}) => ({
  code,
  table: null,
  sheet: null,
  column: null,
  letter: null,
  words: "Too much.",
  ...over,
});
const limited = (plan, ...items) => ({
  ...plan,
  limits: { count: items.length, items },
});

test("two tables only limits name have a switch name each", () => {
  const sheets = {
    ...clipped.sheets,
    items: clipped.sheets.items.map((sheet) => ({
      ...sheet,
      regions: { count: 0, items: [] },
    })),
  };
  const none = { count: 0, items: [] };
  const bare = { ...clipped, sheets, formulas: none, suggestions: none };
  const wheres = (...words) =>
    view
      .unlistedTables(
        limited(
          bare,
          ...words.map((said, at) =>
            limitOf("rows", {
              table: ["c", "d"][at],
              sheet: "Suppliers",
              words: said,
            }),
          ),
        ),
      )
      .map((t) => t.where);
  assert.deepEqual(wheres("Orders has 9 rows.", "Parts has 8 rows."), [
    "the table over a limit (Orders has 9 rows.)",
    "the table over a limit (Parts has 8 rows.)",
  ]);
  assert.deepEqual(wheres("Too much.", "Too much."), [
    "the table over a limit (Too much.)",
    "the table over a limit (Too much.), number 2",
  ]);
});

test("a connection whose names the plan leaves out is told without its keys", () => {
  const cut = (plan, ...from) =>
    view.cutConnections(
      {
        ...plan,
        connections: {
          count: from.length,
          items: from.map((key) => ({
            ...budget.connections.items[0],
            from: key,
            column: "supplier_key",
            to: "c",
          })),
        },
      },
      "c",
      new Set(["c"]),
    );
  const title = budget.tables.items[3].title;
  assert.equal(
    cut(shortened, "d"),
    `The connection from a column in ${title} becomes text.`,
  );
  assert.equal(
    cut(clipped, "d"),
    "The connection from a column in another table becomes text.",
  );
  assert.equal(
    cut(clipped, "a", "d", "e"),
    `The connections from a column in ${budget.tables.items[0].title} and 2 columns in other tables become text.`,
  );
});

test("limits saved values may lift do not block once one is chosen", () => {
  const blocks = (code, saved, leftOut = []) => {
    const now = view.limitsNow(
      limited(budget, limitOf(code)),
      new Set(leftOut),
      saved,
    );
    return [now.items.length, now.later.length];
  };
  for (const code of ["links", "link-depth", "chain", "columns"]) {
    assert.deepEqual(blocks(code, 0), [1, 0], code);
    assert.deepEqual(blocks(code, 1), [0, 1], code);
    assert.deepEqual(blocks(code, 0, ["d"]), [0, 1], code);
  }
  assert.deepEqual(blocks("rows", 1), [1, 0]);
  const hidden = { ...budget, limits: { count: 2, items: [] } };
  assert.equal(view.limitsNow(hidden, new Set(), 0).hidden, 2);
  assert.equal(view.limitsNow(hidden, new Set(), 1).hidden, 0);
  assert.equal(view.limitsNow(hidden, new Set(), 1).laterHidden, 2);
  assert.equal(view.savedCanLift(limited(budget, limitOf("chain")), 1), true);
  assert.equal(view.savedCanLift(limited(budget, limitOf("rows")), 1), false);
});

test("leaving out an unlisted table counts against a limit of the whole file", () => {
  const tables = limited(clipped, limitOf("tables", { count: 4, most: 3 }));
  assert.equal(view.limitsNow(tables, new Set()).items.length, 1);
  assert.equal(view.limitsNow(tables, new Set(["d"])).items.length, 0);
  const rows = (most) =>
    limited(clipped, limitOf("workspace-rows", { count: 20, most }));
  // How many rows d takes away is not known, so the server decides.
  const now = view.limitsNow(rows(17), new Set(["d"]));
  assert.deepEqual([now.items.length, now.later.length], [0, 1]);
  assert.equal(view.limitsNow(rows(11), new Set(["d"])).items.length, 1);
});

test("the rows of a table named in short count exactly against a limit", () => {
  const all = budget.tables.items.reduce((sum, t) => sum + t.rows, 0);
  const d = budget.tables.items[3];
  const rows = (most) =>
    limited(shortened, limitOf("workspace-rows", { count: all, most }));
  const blocked = (most) => {
    const now = view.limitsNow(rows(most), new Set(["d"]));
    return [now.items.length, now.later.length];
  };
  assert.deepEqual(blocked(all - d.rows), [0, 0]);
  assert.deepEqual(blocked(all - d.rows - 1), [1, 0]);
  const least = Math.min(...budget.tables.items.map((t) => t.rows));
  assert.equal(view.canLiftLimits(rows(least)), true);
  assert.equal(view.canLiftLimits(rows(least - 1)), false);
  const tables = limited(shortened, limitOf("tables", { count: 4, most: 3 }));
  assert.equal(view.limitsNow(tables, new Set(["d"])).items.length, 0);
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
      "A chart, not brought in",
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

test("the guard takes a plan with and without allTables, and refuses a wrong one", () => {
  const read = (plan) =>
    parseTableImport(JSON.parse(JSON.stringify(ready(plan)))).plan;
  assert.deepEqual(read(shortened).allTables, budget.allTables);
  assert.equal("allTables" in read(clipped), false);
  const [one] = budget.allTables.items;
  const { rows: _rows, ...rowless } = one;
  for (const allTables of [
    null,
    [],
    { items: [one] },
    { count: 1, items: [rowless] },
    { count: 1, items: [{ ...one, rows: "3" }] },
    { count: 1, items: [{ ...one, title: null }] },
    { count: 1, items: [{ ...one, more: 1 }] },
  ])
    assert.throws(
      () => read({ ...budget, allTables }),
      undefined,
      JSON.stringify(allTables),
    );
});

test("the six calls name their address, headers and body", async () => {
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
  await client.commitTableImport(FOLDER, ID, CHOICES, key);
  await client.stopTableImport(FOLDER, ID);
  assert.deepEqual(
    seen.map(([method, path]) => [method, path]),
    [
      ["POST", at],
      ["PUT", `${at}/${ID}/parts/2`],
      ["POST", `${at}/${ID}/finish`],
      ["GET", `${at}/${ID}`],
      ["POST", `${at}/${ID}/commit`],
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
  assert.equal(header(4, "Idempotency-Key"), key);
  assert.deepEqual(JSON.parse(seen[4][3]), CHOICES);
});

test("one place outside the window's folder imports the window, and only when it is needed", () => {
  const src = fileURLToPath(new URL("../../src/", import.meta.url));
  const lines = readdirSync(src, { recursive: true })
    .filter((file) => /\.(ts|tsx|mjs|js)$/.test(file))
    .filter((file) => !file.startsWith("managed/table-import/"))
    .flatMap((file) =>
      readFileSync(`${src}${file}`, "utf8")
        .split("\n")
        .filter((line) => /["'][^"']*table-import\//.test(line))
        .map((line) => [file, line.trim()]),
    );
  // The host loads the window lazily, so neither Home nor the sidebar carries it. Everyone
  // else takes types only.
  const [loaded, typed] = [false, true].map((types) =>
    lines.filter(([, line]) => line.startsWith("import type ") === types),
  );
  assert.deepEqual(
    loaded.map(([file]) => file),
    ["managed/workbook-import-host.tsx"],
  );
  assert.match(
    readFileSync(`${src}${loaded[0][0]}`, "utf8"),
    /lazy\(\(\) =>\s*import\("\.\/table-import\/import-window"\)/,
  );
  assert.deepEqual([...new Set(typed.map(([file]) => file))].sort(), [
    "managed/client.ts",
    "managed/guards.ts",
    "managed/workbook-import-host.tsx",
  ]);
  for (const [file, line] of typed)
    if (file !== "managed/workbook-import-host.tsx")
      assert.match(line, /table-import\/import-model";$/);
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
