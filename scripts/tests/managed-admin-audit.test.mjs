/**
 * DG-499 UI: Settings → Administration → Audit. The strict guards accept exactly the bodies
 * the contract (schema/managed-api.v1.json `AuditRecordPage`) describes; the form's filters map
 * to the route's query; a download pages with the same filters, stops at its page cap and
 * saves NDJSON (never CSV); the client sends the query the route reads. No network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage ??= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window ??= {
  location: { hash: "#home", pathname: "/", search: "", origin: "" },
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
  await runnerImport(`${root}/scripts/tests/helpers/admin-audit-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const ACTOR = uuid(7001);
function record(n, overrides = {}) {
  return {
    id: uuid(7100 + n),
    createdAt: `2026-11-2${n % 10}T08:00:00.123456Z`,
    action: "admin.user.suspend",
    actor: { id: ACTOR, displayName: "Dana Example" },
    resourceId: uuid(7200 + n),
    resourceVersion: 3,
    requestId: `req-${n}`,
    apiKeyId: null,
    details: { reason: "Left the team", ticket: "=HYPERLINK(1)" },
    ...overrides,
  };
}
const TO = "2026-12-01T09:55:00.000Z";
const pageOf = (items, nextCursor = null, to = TO) => ({
  items,
  nextCursor,
  to,
});

function accepted(body) {
  const validate = managedValidator("AuditRecordPage");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  return ui.parseAuditRecordPage(body);
}
function refused(body, { contract = true } = {}) {
  if (contract)
    assert.equal(
      managedValidator("AuditRecordPage")(body),
      false,
      "the contract accepts it",
    );
  assert.throws(
    () => ui.parseAuditRecordPage(body),
    /Unexpected managed response/,
  );
}

test("the guard accepts the contract's AuditRecordPage and refuses what it refuses", () => {
  const body = pageOf(
    [record(1), record(2, { apiKeyId: uuid(7300), resourceVersion: null })],
    "c1",
  );
  assert.deepEqual(accepted(body), body);
  assert.deepEqual(accepted(pageOf([])), pageOf([]));

  refused({ items: [], nextCursor: null }); // no `to`
  refused({ ...pageOf([]), extra: 1 });
  refused(pageOf([{ ...record(1), extra: true }]));
  refused(pageOf([record(1, { id: "not-a-uuid" })]));
  // The server writes lowercase IDs; the guard is stricter than the schema's `uuid` format.
  refused(pageOf([record(1, { id: uuid(0xabc).toUpperCase() })]), {
    contract: false,
  });
  refused(pageOf([record(1, { details: ["a"] })]));
  refused(pageOf([record(1, { details: null })]));
  refused(pageOf([record(1, { action: "" })]));
  refused(pageOf([record(1, { createdAt: "yesterday" })]));
  refused(pageOf([record(1, { actor: { id: ACTOR } })]));
  refused(pageOf([record(1, { resourceVersion: -1 })]));
  refused(pageOf([], ""), { contract: false });
  refused(
    pageOf(Array.from({ length: ui.AUDIT_PAGE_MAX + 1 }, (_, i) => record(i))),
  );
});

test("the guard reads a missing display name (null) as the subject ID in the table", () => {
  const read = ui.parseAuditRecordPage(
    pageOf([record(1, { actor: { id: ACTOR, displayName: null } })]),
  );
  assert.equal(ui.actorLabel(read.items[0].actor), ACTOR);
  assert.equal(ui.actorLabel({ id: ACTOR, displayName: "  Dana  " }), "Dana");
  assert.equal(ui.actorLabel({ id: ACTOR, displayName: " " }), ACTOR);
});

test("the form's days map to the route's query: local midnights, `to` exclusive, trimmed prefix", () => {
  const local = (y, m, d) => new Date(y, m - 1, d).toISOString();
  assert.deepEqual(
    ui.auditQueryFrom({ from: "2026-11-24", to: "", action: "" }),
    { ok: true, query: { from: local(2026, 11, 24) } },
  );
  assert.deepEqual(
    ui.auditQueryFrom({
      from: "2026-11-24",
      to: "2026-11-30",
      action: "  admin. ",
    }),
    {
      ok: true,
      query: {
        from: local(2026, 11, 24),
        to: local(2026, 12, 1),
        action: "admin.",
      },
    },
  );
  // The same day as first and last: the whole day.
  assert.deepEqual(
    ui.auditQueryFrom({ from: "2026-02-28", to: "2026-02-28", action: "" })
      .query,
    { from: local(2026, 2, 28), to: local(2026, 3, 1) },
  );
});

test("the form refuses what the route would refuse, on the field it belongs to", () => {
  const errors = ui.AUDIT_FILTER_ERRORS;
  const refusal = (input) => {
    const result = ui.auditQueryFrom({
      from: "",
      to: "",
      action: "",
      ...input,
    });
    assert.equal(result.ok, false);
    return [result.field, result.error];
  };
  assert.deepEqual(refusal({}), ["from", errors.fromRequired]);
  assert.deepEqual(refusal({ from: "2026-02-31" }), [
    "from",
    errors.fromInvalid,
  ]);
  assert.deepEqual(refusal({ from: "24.11.2026" }), [
    "from",
    errors.fromInvalid,
  ]);
  assert.deepEqual(refusal({ from: "2026-11-24", to: "2026-13-01" }), [
    "to",
    errors.toInvalid,
  ]);
  assert.deepEqual(refusal({ from: "2026-11-24", to: "2026-11-23" }), [
    "to",
    errors.order,
  ]);
  assert.deepEqual(refusal({ from: "2026-11-24", action: "admin.\nuser" }), [
    "action",
    errors.actionControl,
  ]);
  assert.deepEqual(
    refusal({
      from: "2026-11-24",
      action: "a".repeat(ui.AUDIT_ACTION_MAX + 1),
    }),
    ["action", errors.actionTooLong],
  );
  assert.equal(
    ui.auditQueryFrom({
      from: "2026-11-24",
      to: "",
      action: "a".repeat(ui.AUDIT_ACTION_MAX),
    }).ok,
    true,
  );
});

test("the tab opens on the last seven days, up to now, every action", () => {
  const now = new Date(2026, 11, 1, 10, 30);
  assert.deepEqual(ui.defaultAuditFilters(now), {
    from: "2026-11-24",
    to: "",
    action: "",
  });
  // Across a month and a year.
  assert.equal(ui.defaultAuditFilters(new Date(2026, 0, 3)).from, "2025-12-27");
  assert.equal(ui.dateInputValue(new Date(2026, 1, 5)), "2026-02-05");
});

test("NDJSON: one JSON object per line, each row as the server sent it, ending in a line break", () => {
  const rows = [
    record(1),
    record(2, { details: { note: 'say "hi",\nthen go' } }),
  ];
  const text = ui.ndjsonText(rows);
  assert.ok(text.endsWith("\n"));
  const lines = text.split("\n");
  assert.equal(lines.pop(), "");
  assert.equal(lines.length, 2);
  assert.deepEqual(
    lines.map((line) => JSON.parse(line)),
    rows,
  );
  // A line break inside a value stays escaped: one row is one line.
  assert.ok(lines.every((line) => line.startsWith("{") && line.endsWith("}")));
  assert.equal(ui.ndjsonText([]), "");
  assert.equal(ui.AUDIT_FILE_TYPE, "application/x-ndjson");
});

test("the file name carries the range, without colons", () => {
  assert.equal(
    ui.auditFileName("2026-11-23T23:00:00.000Z", "2026-12-01T09:55:00.123456Z"),
    "atlas-audit-2026-11-23T230000Z-2026-12-01T095500Z.ndjson",
  );
  assert.doesNotMatch(ui.auditFileName(TO, TO), /[:/\\]/);
});

test("a download pages with each cursor in turn and stops when the server has no more", async () => {
  const cursors = [];
  const progress = [];
  const pages = [
    pageOf([record(1), record(2)], "c1", TO),
    pageOf([record(3)], "c2", "2026-12-01T09:59:00.000Z"),
    pageOf([record(4)], null, "2026-12-01T10:00:00.000Z"),
  ];
  const result = await ui.collectAuditRecords(
    async (cursor) => {
      cursors.push(cursor);
      return pages[cursors.length - 1];
    },
    { onProgress: (rows) => progress.push(rows) },
  );
  assert.deepEqual(cursors, [null, "c1", "c2"]);
  assert.deepEqual(progress, [2, 3, 4]);
  assert.deepEqual(
    result.records.map((r) => r.requestId),
    ["req-1", "req-2", "req-3", "req-4"],
  );
  // The first page's bound names the file: the cursor binds it for every later page.
  assert.equal(result.to, TO);
  assert.equal(result.pages, 3);
  assert.equal(result.more, false);

  const empty = await ui.collectAuditRecords(async () => pageOf([]));
  assert.deepEqual(empty, { records: [], to: TO, pages: 1, more: false });
});

test("a download stops at its page cap and says that rows remain", async () => {
  assert.equal(ui.AUDIT_DOWNLOAD_MAX_PAGES, 100);
  assert.equal(ui.AUDIT_DOWNLOAD_LIMIT, 100);
  let reads = 0;
  const endless = async (cursor) => {
    reads += 1;
    assert.equal(cursor, reads === 1 ? null : `c${reads - 1}`);
    return pageOf([record(reads)], `c${reads}`);
  };
  const capped = await ui.collectAuditRecords(endless);
  assert.equal(reads, 100);
  assert.equal(capped.pages, 100);
  assert.equal(capped.records.length, 100);
  assert.equal(capped.more, true);

  reads = 0;
  const small = await ui.collectAuditRecords(endless, { maxPages: 3 });
  assert.equal(reads, 3);
  assert.equal(small.more, true);

  // Exactly at the cap with no more: nothing remains.
  let left = 2;
  const exact = await ui.collectAuditRecords(
    async () => pageOf([record(left)], --left > 0 ? "c" : null),
    { maxPages: 2 },
  );
  assert.equal(exact.more, false);

  // A failing page fails the whole download: nothing partial is returned.
  await assert.rejects(
    ui.collectAuditRecords(async (cursor) => {
      if (cursor) throw new Error("gone");
      return pageOf([record(1)], "c1");
    }),
    /gone/,
  );
});

test("the client sends the route's query, the same filters with each cursor", async () => {
  const from = "2026-11-23T23:00:00.000Z";
  const base = `/api/v1/admin/audit?from=${encodeURIComponent(from)}&action=admin.`;
  const body = pageOf([record(1)], "next/+=");
  const scripted = scriptedFetch({
    [`GET ${base}&limit=100`]: () => respond(200, body),
    [`GET ${base}&cursor=${encodeURIComponent("next/+=")}&limit=100`]: () =>
      respond(200, pageOf([])),
    [`GET /api/v1/admin/audit?from=${encodeURIComponent(from)}&to=${encodeURIComponent(TO)}&actorId=${ACTOR}`]:
      () => respond(200, pageOf([])),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  const query = { from, to: null, action: "admin.", actorId: undefined };
  assert.deepEqual(
    await client.listAuditRecords({ ...query, limit: 100 }),
    body,
  );
  assert.deepEqual(
    await client.listAuditRecords({ ...query, cursor: "next/+=", limit: 100 }),
    pageOf([]),
  );
  await client.listAuditRecords({ from, to: TO, action: "", actorId: ACTOR });
  assert.equal(scripted.calls.length, 3);
});

test("the client refuses a body that is not an AuditRecordPage", async () => {
  const scripted = scriptedFetch({
    "GET /api/v1/admin/audit?from=x": () =>
      respond(200, { items: [], nextCursor: null }),
  });
  const client = ui.createManagedClient(scripted.fetcher);
  await assert.rejects(
    client.listAuditRecords({ from: "x" }),
    /unexpected response/,
  );
});

test("Administration lists Audit after Sign-in, which follows Announcements", () => {
  const tabs = [...ui.ADMIN_TABS];
  assert.equal(tabs.indexOf("sign-in"), tabs.indexOf("announcements") + 1);
  assert.equal(tabs.indexOf("audit"), tabs.indexOf("sign-in") + 1);
  assert.equal(ui.SETTINGS_TAB_LABELS.audit, "Audit");
});

test("the tab opens idle: its fields are labelled, nothing is read, and there is no CSV", () => {
  const html = renderToStaticMarkup(h(ui.AdminAuditTab));
  assert.match(html, /data-settings-section="admin-audit"/);
  assert.match(html, /data-slot="admin-audit-idle"/);
  for (const label of ["From", "To", "Action starts with"])
    assert.match(
      html,
      new RegExp(`<label[^>]*for="[^"]+"[^>]*>${label}</label>`),
    );
  assert.match(html, /type="date"/);
  assert.match(html, /data-slot="admin-audit-show"/);
  assert.match(html, /data-slot="admin-audit-download"/);
  // Opening the tab reads nothing: no table, no alert, no error text.
  assert.doesNotMatch(html, /data-slot="admin-audit-table"/);
  assert.doesNotMatch(html, /role="alert"/);
  assert.doesNotMatch(html, /text-destructive/);
  assert.doesNotMatch(html, /\bCSV\b/i);
  assert.doesNotMatch(JSON.stringify(ui.AUDIT_LABELS), /\bCSV\b/i);
  assert.match(
    ui.AUDIT_LABELS.more(10000),
    /More rows remain: narrow the range\./,
  );
  assert.equal(ui.AUDIT_LABELS.empty, "No audit rows in this range.");
  assert.match(
    ui.AUDIT_LABELS.until("1 Dec 2026, 09:55:00"),
    /^Rows up to 1 Dec 2026, 09:55:00; the last five minutes are not shown yet\.$/,
  );
});
