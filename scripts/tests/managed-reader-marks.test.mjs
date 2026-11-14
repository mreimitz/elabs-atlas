/**
 * DG-143 step 6: reader marks in the hosted UI. The change model (sentences, Compare or Open,
 * the marked parts), the strict visit parser and client call, the visit trigger (once per source,
 * never without a hosted session), the "What changed" list and the "Updated" marker. Static
 * rendering, no browser, no server.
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
  managedSession,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/managed-reader-marks-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const DOC = uuid(601);
const PART = uuid(602);
const OTHER_PART = uuid(603);
const REV_1 = uuid(611);
const REV_2 = uuid(612);
const PUB_1 = uuid(621);
const PUB_2 = uuid(622);

const version = (over = {}) => ({
  status: "published",
  revisionId: REV_1,
  publicationId: PUB_1,
  publicationNumber: 2,
  ...over,
});
const change = (over = {}) => ({
  documentId: PART,
  kind: "component",
  title: "Card gateway",
  from: version(),
  to: version({
    revisionId: REV_2,
    publicationId: PUB_2,
    publicationNumber: 3,
  }),
  compare: true,
  ...over,
});
const draft = { status: "draft", publicationId: null, publicationNumber: null };
const later = (changes) => ({ first: false, changes });

// ── Model ───────────────────────────────────────────────────────────────────────────────

test("each kind of change reads as one short sentence", () => {
  assert.equal(ui.changeLine(change()), "Card gateway: version 2 to version 3");
  assert.equal(
    ui.changeLine(change({ to: version({ status: "withdrawn" }) })),
    "Card gateway was withdrawn",
  );
  assert.equal(
    ui.changeLine(
      change({
        from: version({ status: "withdrawn", publicationNumber: 2 }),
        to: version({ status: "withdrawn", publicationNumber: null }),
      }),
    ),
    "Card gateway was withdrawn",
    "withdrawn, with or without numbers",
  );
  assert.equal(
    ui.changeLine(change({ from: version(draft) })),
    "Card gateway was published as version 3",
    "a draft before, published now: the inbox's sentence",
  );
  assert.equal(
    ui.changeLine(change({ to: version(draft) })),
    "Card gateway was updated",
    "a draft now: no numbers",
  );
  assert.equal(
    ui.changeLine(change({ from: version(draft), to: version(draft) })),
    "Card gateway was updated",
  );
  assert.equal(
    ui.changeLine(change({ to: version({ publicationNumber: null }) })),
    "Card gateway was updated",
    "no publication number to name",
  );
  assert.equal(
    ui.changeLine(change({ to: version({ revisionId: REV_2 }) })),
    "Card gateway was updated",
    "the same publication number twice is not a version change",
  );
});

test("Compare when the reader may read the part's history and both revisions are named; else Open", () => {
  assert.deepEqual(ui.changeAction(change()), {
    kind: "compare",
    documentId: PART,
    documentKind: "component",
    fromRevisionId: REV_1,
    toRevisionId: REV_2,
  });
  assert.deepEqual(ui.changeAction(change({ compare: false })), {
    kind: "open",
    href: `#m/doc/${PART}`,
  });
  assert.deepEqual(
    ui.changeAction(change({ from: version({ revisionId: "" }) })),
    { kind: "open", href: `#m/doc/${PART}` },
    "a missing revision cannot be compared",
  );
  assert.deepEqual(
    ui.changeAction(
      change({ kind: "doc", to: version({ status: "withdrawn" }) }),
    ),
    { kind: "open", href: `#m/doc/${PART}` },
    "a withdrawal keeps its revision: nothing to compare",
  );
  assert.deepEqual(
    ui.changeAction(
      change({
        kind: "doc",
        to: version({ status: "withdrawn", revisionId: REV_2 }),
      }),
    ),
    {
      kind: "compare",
      documentId: PART,
      documentKind: "doc",
      fromRevisionId: REV_1,
      toRevisionId: REV_2,
    },
  );
});

test("a first visit marks nothing and lists nothing", () => {
  const first = { first: true, changes: [change()] };
  assert.equal(ui.changedPartIds(first).size, 0);
  assert.deepEqual(ui.whatChangedRows(first), []);
  assert.equal(ui.changedPartIds({ first: true, changes: [] }).size, 0);
  assert.equal(
    ui.changedPartIds(null).size,
    0,
    "before an answer, or after a failed visit",
  );
  assert.deepEqual(ui.whatChangedRows(null), []);
  assert.deepEqual(ui.whatChangedRows(later([])), [], "nothing changed");
});

test("only the parts the server lists are marked; one it withheld (restricted) never is", () => {
  const marked = ui.changedPartIds(later([change()]));
  assert.equal(marked.has(PART), true);
  assert.equal(marked.has(OTHER_PART), false);
  assert.equal(marked.has(DOC), false, "the document itself is not a part");
  const rows = ui.whatChangedRows(
    later([
      change(),
      change({ documentId: OTHER_PART, compare: false, title: "Ledger" }),
    ]),
  );
  assert.deepEqual(
    rows.map((row) => [row.line, row.action.kind]),
    [
      ["Card gateway: version 2 to version 3", "compare"],
      ["Ledger: version 2 to version 3", "open"],
    ],
  );
});

test("the page visits only with a hosted session, for the source its references read uses", () => {
  const shown = { documentId: DOC, revisionId: REV_1, publicationId: null };
  assert.equal(
    ui.pageVisit(null, shown),
    null,
    "local mode, a published page, nobody signed in",
  );
  assert.equal(ui.pageVisit(managedSession(), null), null, "nothing shown yet");
  assert.deepEqual(ui.pageVisit(managedSession(), shown), {
    documentId: DOC,
    revisionId: REV_1,
  });
  assert.deepEqual(
    ui.pageVisit(managedSession(), { ...shown, publicationId: PUB_1 }),
    { documentId: DOC, publicationId: PUB_1 },
    "a publication reader names the publication only",
  );
  assert.deepEqual(ui.visitSource({ documentId: DOC, revisionId: REV_1 }), {
    revisionId: REV_1,
  });
  assert.deepEqual(ui.visitSource({ documentId: DOC, publicationId: PUB_1 }), {
    publicationId: PUB_1,
  });
  assert.equal(
    ui.pageVisitKey({ documentId: DOC, revisionId: REV_1 }),
    ui.pageVisitKey({ documentId: DOC, revisionId: REV_2 }),
    "a save (a new head revision) is the same source",
  );
  assert.notEqual(
    ui.pageVisitKey({ documentId: DOC, publicationId: PUB_1 }),
    ui.pageVisitKey({ documentId: DOC, publicationId: PUB_2 }),
  );
  assert.equal(ui.pageVisitKey(null), null);
});

// ── Parser ──────────────────────────────────────────────────────────────────────────────

test("the visit parser accepts the contract", () => {
  assert.deepEqual(ui.parseDocumentVisit({ first: true, changes: [] }), {
    first: true,
    changes: [],
  });
  const answer = later([
    change(),
    change({
      documentId: OTHER_PART,
      kind: "catalog-entry",
      from: version(draft),
      to: version({ status: "withdrawn" }),
      compare: false,
    }),
  ]);
  assert.deepEqual(ui.parseDocumentVisit(answer), answer);
  for (const kind of ["diagram", "component", "catalog-entry", "doc"])
    assert.equal(
      ui.parseDocumentVisit(later([change({ kind })])).changes[0].kind,
      kind,
    );
  assert.equal(
    ui.parseDocumentVisit(later([change({ title: "x".repeat(512) })])).changes
      .length,
    1,
  );
});

test("the visit parser refuses every other shape", () => {
  const bad = [
    null,
    [],
    {},
    { first: false },
    { changes: [] },
    { first: "no", changes: [] },
    { first: false, changes: {} },
    { first: false, changes: [], extra: 1 },
    { first: true, changes: [change()] },
    later([{ ...change(), extra: 1 }]),
    later([(({ compare: _compare, ...rest }) => rest)(change())]),
    later([change({ documentId: "nope" })]),
    later([change({ kind: "folder" })]),
    later([change({ title: "" })]),
    later([change({ title: "x".repeat(513) })]),
    later([change({ title: "a\u0000b" })]),
    later([change({ title: 7 })]),
    later([change({ compare: "yes" })]),
    later([change({ from: null })]),
    later([change({ to: version({ status: "archived" }) })]),
    later([change({ to: version({ publicationNumber: 0 }) })]),
    later([change({ to: version({ publicationNumber: 1.5 }) })]),
    later([change({ to: version({ publicationNumber: "3" }) })]),
    later([change({ to: version({ revisionId: null }) })]),
    later([change({ to: version({ publicationId: "nope" }) })]),
    later([change({ to: { ...version(), extra: true } })]),
    later([
      change({ to: (({ status: _status, ...rest }) => rest)(version()) }),
    ]),
    later(Array.from({ length: 2001 }, () => change())),
  ];
  for (const value of bad)
    assert.throws(
      () => ui.parseDocumentVisit(value),
      { name: "ManagedResponseError" },
      JSON.stringify(value)?.slice(0, 120),
    );
});

// ── Client ──────────────────────────────────────────────────────────────────────────────

test("visiting posts exactly one id with the CSRF token and parses the answer", async () => {
  const path = `/api/v1/documents/${DOC}/visit`;
  const answers = [
    respond(200, later([change()])),
    respond(200, { first: true, changes: [] }),
    respond(200, { first: true, changes: [] }),
    respond(404, errorBody("not-found")),
    respond(200, { first: false }),
  ];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST ${path}`]: () => answers.shift(),
  });
  const client = ui.createManagedClient(fetcher);
  assert.deepEqual(
    await client.visitDocument(DOC, { revisionId: REV_1 }),
    later([change()]),
  );
  assert.deepEqual(await client.visitDocument(DOC, { publicationId: PUB_1 }), {
    first: true,
    changes: [],
  });
  // A caller naming both still sends one: the publication the page shows.
  await client.visitDocument(DOC, { publicationId: PUB_2, revisionId: REV_2 });
  await assert.rejects(client.visitDocument(DOC, { revisionId: REV_1 }), {
    code: "not-found",
  });
  await assert.rejects(client.visitDocument(DOC, { revisionId: REV_1 }), {
    code: "invalid-response",
  });
  // A malformed id is never sent.
  await assert.rejects(client.visitDocument("nope", { revisionId: REV_1 }), {
    code: "invalid-request",
  });
  await assert.rejects(client.visitDocument(DOC, { publicationId: "nope" }), {
    code: "invalid-request",
  });
  const writes = calls.filter((call) => call.key !== "GET /api/auth/csrf");
  assert.deepEqual(
    writes.map((call) => call.key),
    Array(5).fill(`POST ${path}`),
  );
  for (const call of writes) {
    assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
    assert.equal(call.headers.get("Content-Type"), "application/json");
  }
  assert.deepEqual(
    writes.map((call) => JSON.parse(call.body)),
    [
      { revisionId: REV_1 },
      { publicationId: PUB_1 },
      { publicationId: PUB_2 },
      { revisionId: REV_1 },
      { revisionId: REV_1 },
    ],
  );
  for (const call of writes)
    assert.equal(
      call.init.signal,
      undefined,
      "not abortable: the server records it on arrival",
    );
});

// ── Visit trigger ───────────────────────────────────────────────────────────────────────

/** A fake client: scripted answers (a value, an Error, or a promise), every call recorded. */
function fakeClient(answers = []) {
  const calls = [];
  const queue = [...answers];
  return {
    calls,
    client: {
      async visitDocument(documentId, source, ...rest) {
        calls.push({ documentId, source, rest });
        const next = queue.shift() ?? { first: true, changes: [] };
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const head = (revisionId) => ({ documentId: DOC, revisionId });
const publication = (publicationId) => ({ documentId: DOC, publicationId });

test("the page visits once per source: not on a render, a save, a loading gap or presenting", async () => {
  const fake = fakeClient();
  const visits = ui.createReaderVisits(() => fake.client);
  visits.show(null);
  assert.equal(fake.calls.length, 0, "nothing shown yet");
  visits.show(head(REV_1));
  visits.show(head(REV_1));
  visits.show(head(REV_2));
  visits.show(null);
  visits.show(head(REV_2));
  assert.deepEqual(
    fake.calls.map((call) => [call.documentId, call.source]),
    [[DOC, { revisionId: REV_1 }]],
    "a re-render, a save (new head) and a gap are the same source",
  );
  visits.show(publication(PUB_1));
  visits.show(publication(PUB_1));
  visits.show(publication(PUB_2));
  assert.deepEqual(
    fake.calls.map((call) => call.source),
    [{ revisionId: REV_1 }, { publicationId: PUB_1 }, { publicationId: PUB_2 }],
    "a different publication opens: visit again",
  );
  visits.leave();
  visits.show(publication(PUB_2));
  visits.show(head(REV_2));
  assert.equal(
    fake.calls.length,
    3,
    "coming back to a page is not a new visit",
  );
  visits.show({ documentId: uuid(698), revisionId: REV_1 });
  assert.equal(fake.calls.length, 4, "another document is");
  assert.deepEqual(
    fake.calls.map((call) => call.rest),
    [[], [], [], []],
    "no abort signal: a visit the page left still counts",
  );
  await settle();
});

test("without a hosted session the page never visits (local mode, a published page, nobody signed in)", async () => {
  const fake = fakeClient();
  const visits = ui.createReaderVisits(() => fake.client);
  const shown = { documentId: DOC, revisionId: REV_1, publicationId: PUB_1 };
  visits.show(ui.pageVisit(null, shown));
  visits.show(ui.pageVisit(null, { ...shown, publicationId: null }));
  await settle();
  assert.equal(fake.calls.length, 0);
  assert.equal(visits.store.get().visit, null);
});

test("the answer feeds the marks; a failed visit shows nothing and says nothing", async () => {
  const fake = fakeClient([later([change()]), new Error("down")]);
  const visits = ui.createReaderVisits(() => fake.client);
  visits.show(head(REV_1));
  await settle();
  assert.equal(visits.store.get().documentId, DOC);
  assert.equal(visits.store.get().changed.has(PART), true);
  visits.show(publication(PUB_1));
  await settle();
  assert.equal(
    visits.store.get().visit,
    null,
    "the failed visit's page has no list",
  );
  assert.equal(visits.store.get().changed.size, 0, "and no marker");
  visits.leave();
  assert.equal(visits.store.get().documentId, null);
  visits.show(publication(PUB_1));
  await settle();
  assert.equal(fake.calls.length, 2, "not sent again in this page load");
  assert.equal(visits.store.get().visit, null);
});

test("a late answer for a page no longer shown is kept, not shown, until the page is back", async () => {
  let release;
  const pending = new Promise((resolve) => (release = resolve));
  const fake = fakeClient([pending, { first: true, changes: [] }]);
  const visits = ui.createReaderVisits(() => fake.client);
  visits.show(head(REV_1));
  visits.show(publication(PUB_1));
  release(later([change()]));
  await settle();
  assert.equal(visits.store.get().changed.size, 0);
  assert.deepEqual(visits.store.get().visit, { first: true, changes: [] });
  visits.show(head(REV_1));
  await settle();
  assert.equal(fake.calls.length, 2);
  assert.equal(visits.store.get().changed.has(PART), true);
  assert.deepEqual(visits.store.get().visit, later([change()]));
});

// ── Rendering ───────────────────────────────────────────────────────────────────────────

const list = (visit) => renderToStaticMarkup(h(ui.WhatChanged, { visit }));

test("What changed lists each change with Compare or Open", () => {
  const html = list(
    later([
      change(),
      change({
        documentId: OTHER_PART,
        title: "Ledger",
        compare: false,
        to: version({ status: "withdrawn" }),
      }),
    ]),
  );
  assert.match(html, /data-slot="managed-what-changed"/);
  assert.match(html, /role="status"/);
  assert.match(html, />What changed</);
  assert.match(html, />Since your last visit</);
  assert.equal(
    (html.match(/data-slot="managed-what-changed-entry"/g) ?? []).length,
    2,
  );
  assert.match(html, />Card gateway: version 2 to version 3</);
  assert.match(html, />Ledger was withdrawn</);
  assert.match(
    html,
    /<button[^>]*aria-haspopup="dialog"[^>]*aria-label="Compare: Card gateway: version 2 to version 3"[^>]*>Compare<\/button>/,
  );
  assert.match(
    html,
    new RegExp(
      `<a[^>]*href="#m/doc/${OTHER_PART}"[^>]*aria-label="Open: Ledger was withdrawn"[^>]*>Open</a>`,
    ),
  );
  assert.equal((html.match(/>Compare</g) ?? []).length, 1);
  assert.equal((html.match(/>Open</g) ?? []).length, 1);
  // GitHub #19: the notice closes with an X, the panels' icon button, after its rows.
  const close = html.match(
    /<button[^>]*data-slot="managed-what-changed-close"[^>]*>/,
  )?.[0];
  assert.ok(close, "an X closes the notice");
  assert.match(close, /aria-label="Close what changed"/);
  assert.ok(html.indexOf(close) > html.indexOf("</ul>"), "right of the rows");
  assert.equal((html.match(/managed-what-changed-close/g) ?? []).length, 1);
});

test("What changed shows nothing on a first visit, when nothing changed, or without an answer", () => {
  assert.equal(list({ first: true, changes: [change()] }), "");
  assert.equal(list({ first: true, changes: [] }), "");
  assert.equal(list(later([])), "");
  assert.equal(list(null), "");
});

test("the header notice and the marker read the page's own answer", async () => {
  const fake = fakeClient([later([change()])]);
  const visits = ui.resetSharedReaderVisits(() => fake.client);
  try {
    const notice = (documentId) =>
      renderToStaticMarkup(h(ui.WhatChangedNotice, { documentId }));
    const marker = (documentId) =>
      renderToStaticMarkup(h(ui.UpdatedMarker, { documentId }));
    assert.equal(notice(DOC), "", "before the answer");
    assert.equal(marker(PART), "");
    visits.show(head(REV_1));
    await settle();
    assert.match(notice(DOC), />Card gateway: version 2 to version 3</);
    assert.equal(
      notice(uuid(699)),
      "",
      "another document's page shows none of it",
    );
    const html = marker(PART);
    assert.match(html, /Updated/);
    assert.doesNotMatch(html, /<button|<a /, "a label, not a control");
    assert.equal(marker(OTHER_PART), "", "a part that did not change");
    assert.equal(
      marker(undefined),
      "",
      "an embed without a readable part (restricted)",
    );
    visits.leave();
    assert.equal(marker(PART), "", "the page went away");
    assert.equal(notice(DOC), "");
  } finally {
    ui.resetSharedReaderVisits();
  }
});

test("a first visit leaves the embeds unmarked", async () => {
  const fake = fakeClient([{ first: true, changes: [] }]);
  const visits = ui.resetSharedReaderVisits(() => fake.client);
  try {
    visits.show(head(REV_1));
    await settle();
    assert.equal(fake.calls.length, 1, "the first visit is still recorded");
    assert.equal(
      renderToStaticMarkup(h(ui.UpdatedMarker, { documentId: PART })),
      "",
    );
    assert.equal(
      renderToStaticMarkup(h(ui.WhatChangedNotice, { documentId: DOC })),
      "",
    );
  } finally {
    ui.resetSharedReaderVisits();
  }
});

test("coming back to a page (its page remounts) sends no second visit and shows the same changes", async () => {
  const fake = fakeClient([
    later([change()]),
    later([change({ documentId: OTHER_PART, title: "Ledger" })]),
  ]);
  const visits = ui.resetSharedReaderVisits(() => fake.client);
  try {
    const notice = (documentId) =>
      renderToStaticMarkup(h(ui.WhatChangedNotice, { documentId }));
    const marker = (documentId) =>
      renderToStaticMarkup(h(ui.UpdatedMarker, { documentId }));
    // Mounted while loading, then shown.
    visits.show(null);
    visits.show(head(REV_1));
    await settle();
    const first = notice(DOC);
    assert.match(first, />Card gateway: version 2 to version 3</);
    // Another page, then Back: the page unmounts and mounts again, loading first.
    visits.leave();
    assert.equal(notice(DOC), "");
    visits.show(null);
    visits.show(head(REV_2));
    await settle();
    assert.equal(fake.calls.length, 1, "no second visit");
    assert.equal(notice(DOC), first, "the same changes, still listed");
    assert.match(marker(PART), /Updated/);
    // A different document is a new source: it is visited.
    const OTHER_DOC = uuid(697);
    visits.leave();
    visits.show({ documentId: OTHER_DOC, revisionId: REV_1 });
    await settle();
    assert.equal(fake.calls.length, 2);
    assert.deepEqual(fake.calls[1].source, { revisionId: REV_1 });
    assert.match(notice(OTHER_DOC), />Ledger: version 2 to version 3</);
    assert.equal(notice(DOC), "");
    assert.equal(marker(PART), "");
    assert.match(marker(OTHER_PART), /Updated/);
  } finally {
    ui.resetSharedReaderVisits();
  }
});

test("GitHub #19: a reviewed change leaves the notice and its marker, also on coming back; the last one takes the notice with it", async () => {
  const fake = fakeClient([
    later([
      change(),
      change({ documentId: OTHER_PART, compare: false, title: "Ledger" }),
    ]),
  ]);
  const visits = ui.resetSharedReaderVisits(() => fake.client);
  try {
    const notice = () =>
      renderToStaticMarkup(h(ui.WhatChangedNotice, { documentId: DOC }));
    const marker = (documentId) =>
      renderToStaticMarkup(h(ui.UpdatedMarker, { documentId }));
    visits.show(head(REV_1));
    await settle();
    assert.match(notice(), />Card gateway: version 2 to version 3</);
    visits.seen(PART);
    assert.doesNotMatch(notice(), /Card gateway/, "the reviewed row goes");
    assert.match(notice(), />Ledger: version 2 to version 3</);
    assert.equal(marker(PART), "", "and its part's marker");
    assert.match(marker(OTHER_PART), /Updated/);
    // Another page, then Back: the change stays seen, and no second visit is sent.
    visits.leave();
    visits.show(head(REV_1));
    await settle();
    assert.equal(fake.calls.length, 1);
    assert.doesNotMatch(notice(), /Card gateway/);
    assert.match(notice(), />Ledger: version 2 to version 3</);
    visits.seen(OTHER_PART);
    assert.equal(notice(), "", "no change left: no notice");
    assert.equal(marker(OTHER_PART), "");
  } finally {
    ui.resetSharedReaderVisits();
  }
});

test("GitHub #19: closing the notice counts every change as seen, for the rest of the page load", async () => {
  const fake = fakeClient([
    later([
      change(),
      change({ documentId: OTHER_PART, compare: false, title: "Ledger" }),
    ]),
  ]);
  const visits = ui.resetSharedReaderVisits(() => fake.client);
  try {
    const notice = () =>
      renderToStaticMarkup(h(ui.WhatChangedNotice, { documentId: DOC }));
    visits.show(head(REV_1));
    await settle();
    assert.match(notice(), /What changed/);
    visits.seen();
    assert.equal(notice(), "");
    assert.equal(visits.store.get().changed.size, 0, "no marker either");
    visits.leave();
    visits.show(head(REV_1));
    await settle();
    assert.equal(notice(), "", "coming back shows it no more");
    assert.equal(fake.calls.length, 1);
    // Seen with nothing shown (after leaving) changes nothing.
    visits.leave();
    visits.seen();
    assert.equal(visits.store.get().documentId, null);
  } finally {
    ui.resetSharedReaderVisits();
  }
});
