/**
 * DG-615 milestones 3 and 4: My answers (list, export, erase) and the administrator's Answers
 * section. The server routes are another builder's; the client is checked against a scripted
 * fetch shaped like the design's HTTP API, and the screens against stubbed state.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
};
const m = (
  await runnerImport(`${root}/scripts/tests/helpers/my-answers-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const counts = {
  answers: 3,
  tables: 2,
  changes: 5,
  links: 1,
  threads: 0,
  pictures: 2,
  uncounted: 0,
};
const table = {
  tableId: "t1",
  title: "Lunch survey",
  columns: [{ key: "c1", label: "Favourite dish" }],
  answers: [
    {
      rowId: "r1",
      answeredAt: "2026-12-01T10:00:00Z",
      private: true,
      cells: { c1: "Soup" },
    },
  ],
};
const view = (state, extra = {}) =>
  renderToStaticMarkup(
    h(m.MyAnswersView, {
      state,
      selection: new Set(),
      paused: false,
      downloading: false,
      onRetry() {},
      onDownload() {},
      onErase() {},
      onToggle() {},
      onMore() {},
      ...extra,
    }),
  );
const ready = (erasure, tables = [table]) => ({
  status: "ready",
  erasure,
  deletedKeptDays: 120,
  tables,
  nextCursor: null,
});

test("while erasure is off the erase controls are disabled with the one line", () => {
  const html = view(ready("off"));
  assert.match(html, /Erasing answers is switched off on this server\./);
  for (const slot of ["my-answers-erase-all", "my-answers-erase-selected"])
    assert.match(
      html,
      new RegExp(`<button[^>]*data-slot="${slot}"[^>]*disabled`),
    );
  // Download and the list stay usable.
  assert.doesNotMatch(
    html,
    /<button[^>]*data-slot="my-answers-download"[^>]*disabled/,
  );
  assert.match(html, /Lunch survey/);
  assert.deepEqual(m.eraseState("off"), {
    disabled: true,
    line: "Erasing answers is switched off on this server.",
  });
  assert.deepEqual(m.eraseState("on"), { disabled: false, line: null });
});

test("while erasure is on, erase all is enabled and the line is absent", () => {
  const html = view(ready("on"));
  assert.doesNotMatch(html, /switched off/);
  assert.doesNotMatch(
    html,
    /<button[^>]*data-slot="my-answers-erase-all"[^>]*disabled/,
  );
});

const KEPT =
  /data-slot="my-answers-deleted-kept"[^>]*>[^<]*up to 120 days, until a daily clean-up after that removes them\./;

test("with an empty list, erase all is offered while erasure is on, and nothing but the empty text while it is off", () => {
  const eraseAll = /<button[^>]*data-slot="my-answers-erase-all"/;
  const disabled = /<button[^>]*data-slot="my-answers-erase-all"[^>]*disabled/;
  const on = view(ready("on", []));
  assert.match(on, /You have not sent any answers yet\./);
  assert.match(on, eraseAll);
  assert.doesNotMatch(on, disabled);
  assert.match(on, KEPT);
  // The rest of the page needs an answer to work on.
  assert.doesNotMatch(on, /my-answers-(download|erase-selected)/);
  // Directory-outage grace: no write is offered.
  assert.match(view(ready("on", []), { paused: true }), disabled);

  const off = view(ready("off", []));
  assert.match(off, /You have not sent any answers yet\./);
  assert.doesNotMatch(off, /<button/);
  assert.doesNotMatch(off, /deleted|switched off/);
});

test("the page says how long deleted answers can be kept, with the days the server sent, only while they can be erased", () => {
  assert.match(view(ready("on")), KEPT);
  assert.match(
    view({ ...ready("on"), deletedKeptDays: 90 }),
    /up to 90 days, until/,
  );
  assert.doesNotMatch(view(ready("off")), /my-answers-deleted-kept/);
});

test("a dry run that counts nothing says there is nothing to erase, and nothing else", () => {
  const zero = Object.fromEntries(Object.keys(counts).map((key) => [key, 0]));
  const html = renderToStaticMarkup(
    h(m.ErasureSummary, { counts: zero, error: null, all: true }),
  );
  assert.match(html, /There is nothing to erase\./);
  assert.doesNotMatch(html, /<li|cannot be undone|deleted answers|0 answers/);
  // An error still shows as one.
  assert.doesNotMatch(
    renderToStaticMarkup(
      h(m.ErasureSummary, { counts: zero, error: "Refused.", all: true }),
    ),
    /There is nothing to erase/,
  );
});

test("a page without the days deleted answers are kept is refused", () => {
  const sent = { erasure: "on", tables: [], nextCursor: null };
  assert.equal(
    m.parseMyAnswers({ ...sent, deletedKeptDays: 90 }).deletedKeptDays,
    90,
  );
  for (const bad of [{}, { deletedKeptDays: "90" }, { deletedKeptDays: -1 }])
    assert.throws(() => m.parseMyAnswers({ ...sent, ...bad }));
});

// Revert note: drop the `answer.changed` line in my-answers-page.tsx, or the key in
// `parseMyAnswers`, and this fails.
test("DG-590: an answer changed in the table says so, and never who changed it", () => {
  const page = (answer) =>
    m.parseMyAnswers({
      erasure: "on",
      deletedKeptDays: 90,
      tables: [{ ...table, answers: [{ ...table.answers[0], ...answer }] }],
      nextCursor: null,
    }).tables;
  assert.match(
    view(ready("on", page({ changed: true }))),
    /Changed in the table/,
  );
  for (const answer of [{}, { changed: false }, { changed: "yes" }])
    assert.doesNotMatch(
      view(ready("on", page(answer))),
      /Changed in the table/,
      JSON.stringify(answer),
    );
  const [read] = page({ changed: true, changedBy: "Ann Example" });
  assert.doesNotMatch(JSON.stringify(read), /Ann Example/);
});

test("the erase dialog shows the dry-run counts and the three warnings", () => {
  const html = renderToStaticMarkup(
    h(m.ErasureSummary, { counts, error: null }),
  );
  assert.match(html, /3 answers in 2 tables/);
  assert.match(html, /5 recorded changes/);
  assert.match(html, /1 link entry/);
  assert.match(html, /0 comment threads/);
  assert.match(html, /2 pictures/);
  assert.match(html, /This cannot be undone\./);
  assert.match(
    html,
    /Downloads and copies other people made are out of reach\./,
  );
  assert.match(html, /Backups keep the data until the backup window ends\./);
  assert.match(
    renderToStaticMarkup(h(m.ErasureSummary, { counts: null, error: null })),
    /Counting what will be erased/,
  );
});

test("a count of all answers always says that deleted ones are in it", () => {
  const says = /This includes deleted answers that are still kept\./;
  const summary = (more) =>
    renderToStaticMarkup(h(m.ErasureSummary, { counts, error: null, ...more }));
  assert.match(summary({ all: true }), says);
  assert.match(summary({ all: true, counts: null }), says);
  // Picked answers are living ones.
  assert.doesNotMatch(summary({}), says);
  for (const answers of [0, 1, 4])
    assert.match(
      renderToStaticMarkup(
        h(m.AnswersSummary, {
          view: { erasure: "on", answers, tables: 1 },
          failure: null,
          paused: false,
          onErase() {},
        }),
      ),
      says,
      `${answers} answers`,
    );
});

test("the administrator section shows numbers only and never a title, id or cell", async () => {
  const sent = {
    erasure: "on",
    answers: 4,
    tables: 2,
    title: "Secret table",
    tableId: "t-secret",
    rows: [{ rowId: "r-secret", cells: { c1: "private words" } }],
  };
  const parsed = m.parseAdminAnswers(sent);
  assert.deepEqual(Object.keys(parsed).sort(), [
    "answers",
    "erasure",
    "tables",
  ]);
  for (const key of ["answers", "tables"])
    assert.equal(typeof parsed[key], "number");
  const html = renderToStaticMarkup(
    h(m.AnswersSummary, {
      view: parsed,
      failure: null,
      paused: false,
      onErase() {},
    }),
  );
  assert.match(html, /4 answers in 2 tables/);
  assert.doesNotMatch(html, /Secret|t-secret|r-secret|private words/);
  assert.match(html, /Erase this person&#x27;s answers…/);
});

test("the administrator erase is disabled with the line while off", () => {
  const html = renderToStaticMarkup(
    h(m.AnswersSummary, {
      view: { erasure: "off", answers: 4, tables: 2 },
      failure: null,
      paused: false,
      onErase() {},
    }),
  );
  assert.match(html, /Erasing answers is switched off on this server\./);
  assert.match(
    html,
    /<button[^>]*data-slot="admin-answers-erase"[^>]*disabled/,
  );
});

test("the erase loop repeats while remaining > 0 and sums what was erased", async () => {
  const rounds = [
    { erased: 2000, remaining: 1500 },
    { erased: 1500, remaining: 0 },
  ];
  let calls = 0;
  const seen = [];
  const run = await m.eraseUntilDone(
    async () => rounds[calls++],
    (n) => seen.push(n),
  );
  assert.equal(calls, 2);
  assert.deepEqual(run, { erased: 3500, error: null });
  assert.deepEqual(seen, [2000, 3500]);
});

test("the erase loop stops on an error and keeps what was erased", async () => {
  let calls = 0;
  const failure = new Error("boom");
  const run = await m.eraseUntilDone(async () => {
    calls += 1;
    if (calls === 2) throw failure;
    return { erased: 10, remaining: 5 };
  });
  assert.equal(calls, 2);
  assert.equal(run.erased, 10);
  assert.equal(run.error, failure);
});

test("the erase loop stops when a round erases nothing while answers remain", async () => {
  let calls = 0;
  const run = await m.eraseUntilDone(async () => {
    calls += 1;
    return { erased: 0, remaining: 3 };
  });
  assert.equal(calls, 1);
  assert.ok(run.error);
});

test("export downloads the file from the export endpoint, also while erasure is off", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/v1/me/answers/export": () =>
      respond(200, { exportedAt: "2026-12-20T10:00:00Z", tables: [] }),
  });
  const client = m.createAnswersClient(fetcher);
  const saved = [];
  await m.downloadMyAnswers(client, (text, name) => saved.push([text, name]));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].key, "GET /api/v1/me/answers/export");
  assert.equal(saved.length, 1);
  assert.equal(saved[0][1], "my-answers.json");
  assert.deepEqual(JSON.parse(saved[0][0]).tables, []);
});

test("the client sends the design's requests and checks responses", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/me/answers?limit=50": () =>
      respond(200, {
        erasure: "on",
        deletedKeptDays: 120,
        tables: [table],
        nextCursor: "n1",
      }),
    "POST /api/v1/me/answers/erase": ({ body }) => {
      const sent = JSON.parse(body);
      return sent.dryRun
        ? respond(200, { dryRun: true, counts })
        : respond(200, { erased: 1, remaining: 0 });
    },
    "GET /api/v1/admin/users/s1/answers": () =>
      respond(200, { erasure: "off", answers: 2, tables: 1 }),
    "POST /api/v1/admin/users/s1/answers/erase": ({ body }) =>
      JSON.parse(body).dryRun
        ? respond(200, { dryRun: true, counts })
        : respond(200, { erased: 2, remaining: 0 }),
  });
  const client = m.createAnswersClient(fetcher);
  const page = await client.listMine({ limit: 50 });
  assert.equal(page.nextCursor, "n1");
  assert.equal(page.deletedKeptDays, 120);
  assert.equal(page.tables[0].answers[0].cells.c1, "Soup");
  const body = { answers: [{ tableId: "t1", rowId: "r1" }] };
  assert.deepEqual(await client.previewMyErase(body), counts);
  assert.deepEqual(await client.eraseMine(body), { erased: 1, remaining: 0 });
  assert.deepEqual(await client.adminAnswers("s1"), {
    erasure: "off",
    answers: 2,
    tables: 1,
  });
  assert.deepEqual(await client.previewAdminErase("s1"), counts);
  assert.deepEqual(await client.eraseAdmin("s1"), { erased: 2, remaining: 0 });
  const posts = calls.filter((c) => c.key.startsWith("POST"));
  assert.ok(posts.every((c) => c.headers.get("X-CSRF-Token") === CSRF));
  assert.equal(JSON.parse(posts[0].body).dryRun, true);
  assert.deepEqual(JSON.parse(posts[0].body).answers, body.answers);
  assert.equal("dryRun" in JSON.parse(posts[1].body), false);
});

test("a refusal reads as a plain sentence", async () => {
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/me/answers/erase": () =>
      respond(409, errorBody("erasure-off")),
  });
  const client = m.createAnswersClient(fetcher);
  await assert.rejects(
    client.eraseMine({ all: true }),
    (error) =>
      m.answersErrorMessage(error) ===
      "Erasing answers is switched off on this server.",
  );
});

test("selection and merging", () => {
  const key = m.answerKey("t1", "r1");
  const picked = m.toggleAnswer(new Set(), key, true);
  assert.deepEqual(m.selectedBody([table], picked), {
    answers: [{ tableId: "t1", rowId: "r1" }],
  });
  assert.equal(
    m.selectedBody([table], m.toggleAnswer(picked, key, false)),
    null,
  );
  const second = {
    ...table,
    answers: [{ ...table.answers[0], rowId: "r2" }],
  };
  const merged = m.mergePages([table], { tables: [second] });
  assert.equal(merged.length, 1);
  assert.equal(m.totalAnswers(merged), 2);
});

const answerOf = (rowId) => ({ ...table.answers[0], rowId });
const tableWith = (tableId, ids) => ({
  ...table,
  tableId,
  answers: ids.map(answerOf),
});

test("Show more asks for the next page with its cursor, merges a shared table and stops at the end", async () => {
  const pages = {
    "GET /api/v1/me/answers?cursor=n1": () =>
      respond(200, {
        erasure: "on",
        deletedKeptDays: 120,
        tables: [tableWith("t1", ["r2"]), tableWith("t2", ["r3"])],
        nextCursor: null,
      }),
  };
  const { fetcher, calls } = scriptedFetch(pages);
  const client = m.createAnswersClient(fetcher);
  const held = {
    erasure: "on",
    deletedKeptDays: 120,
    tables: [tableWith("t1", ["r1"])],
    nextCursor: "n1",
  };
  const next = await m.loadNextPage(client, held);
  assert.deepEqual(
    calls.map((call) => call.key),
    ["GET /api/v1/me/answers?cursor=n1"],
  );
  assert.deepEqual(
    next.tables.map((t) => [t.tableId, t.answers.map((a) => a.rowId)]),
    [
      ["t1", ["r1", "r2"]],
      ["t2", ["r3"]],
    ],
  );
  assert.equal(next.nextCursor, null);
  assert.equal(next.deletedKeptDays, 120);
  // At the end nothing is asked.
  assert.equal(await m.loadNextPage(client, next), null);
  assert.equal(calls.length, 1);
  // The page shows the button only while there is a next page.
  const withMore = view({ ...ready("on"), nextCursor: "n1" });
  assert.match(withMore, /Show more/);
  assert.doesNotMatch(view(ready("on")), /Show more/);
});

test("a selection of more than 500 answers is erased in requests of at most 500, repeated until done", async () => {
  const ids = Array.from({ length: 1201 }, (_, i) => `r${i}`);
  const selection = new Set(ids.map((id) => m.answerKey("t1", id)));
  const body = m.selectedBody([tableWith("t1", ids)], selection);
  const parts = m.splitBody(body);
  assert.deepEqual(
    parts.map((part) => part.answers.length),
    [500, 500, 201],
  );
  assert.deepEqual(
    parts.flatMap((part) => part.answers.map((a) => a.rowId)),
    ids,
  );
  assert.deepEqual(m.splitBody({ all: true }), [{ all: true }]);

  const sizes = [];
  const client = {
    async eraseMine(part) {
      sizes.push(part.answers.length);
      return { erased: part.answers.length, remaining: 0 };
    },
    async previewMyErase(part) {
      return { ...counts, answers: part.answers.length, tables: 1 };
    },
  };
  assert.equal((await m.previewBodies(client, parts)).answers, 1201);
  assert.deepEqual(await m.eraseBodies(client, parts), {
    erased: 1201,
    error: null,
  });
  assert.deepEqual(sizes, [500, 500, 201]);

  // A refusal in the second request stops the rest and keeps what was erased.
  let n = 0;
  const failing = {
    async eraseMine(part) {
      n += 1;
      if (n === 2) throw new Error("refused");
      return { erased: part.answers.length, remaining: 0 };
    },
  };
  const stopped = await m.eraseBodies(failing, parts);
  assert.equal(stopped.erased, 500);
  assert.ok(stopped.error);
  assert.equal(n, 2);
});

// DG-615 review F3: an "erase all" dry run counts changes, links, threads and
// pictures for at most 2000 answers; the rest are named, never hidden.
test("the erase dialog names answers whose details the dry run did not count", () => {
  assert.equal(
    m.parseCounts({ dryRun: true, counts, remaining: 1 }).uncounted,
    1,
  );
  assert.equal(m.parseCounts({ dryRun: true, counts }).uncounted, 0);
  assert.equal(m.countLines(counts).length, 5);
  const lines = m.countLines({ ...counts, uncounted: 1 });
  assert.equal(lines.length, 6);
  assert.match(lines[5], /of 1 more answer are not counted here; they go too/);
});
