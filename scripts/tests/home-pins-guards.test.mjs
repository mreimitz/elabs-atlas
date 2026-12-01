/**
 * DG-493: the client side of `GET` and `PUT /api/v1/me/pins`: the strict guard of a pin row and
 * list (a folder's kind is `folder`, a document's one of the document kinds, at most eight, no
 * stranger's field), and the two client calls (the whole ordered list in the PUT body, with the
 * CSRF token).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/home-pins-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const row = (over = {}) => ({
  type: "document",
  id: uuid(),
  title: "Payments platform",
  kind: "diagram",
  place: "Public/Products",
  ...over,
});

test("a pin row has the contract's fields and nothing else", () => {
  const ok = row();
  assert.deepEqual(ui.parsePinRow(ok), ok);
  const withOwner = row({ owner: { id: uuid(), displayName: "Bea Author" } });
  assert.equal(ui.parsePinRow(withOwner).owner.displayName, "Bea Author");
  assert.throws(() => ui.parsePinRow({ ...ok, extra: 1 }));
  assert.throws(() => ui.parsePinRow({ ...ok, type: "story" }));
  assert.throws(() => ui.parsePinRow({ ...ok, id: "not-a-uuid" }));
  assert.throws(() => ui.parsePinRow({ ...ok, title: "" }));
  const { place: _place, ...missing } = ok;
  assert.throws(() => ui.parsePinRow(missing));
});

test("a folder's kind is folder and a document's is not", () => {
  assert.equal(
    ui.parsePinRow(row({ type: "folder", kind: "folder" })).kind,
    "folder",
  );
  assert.throws(() => ui.parsePinRow(row({ type: "folder", kind: "diagram" })));
  assert.throws(() =>
    ui.parsePinRow(row({ type: "document", kind: "folder" })),
  );
});

test("a pin list is at most eight rows", () => {
  const eight = { items: Array.from({ length: 8 }, () => row()) };
  assert.equal(ui.parsePinList(eight).items.length, 8);
  assert.throws(() => ui.parsePinList({ items: [...eight.items, row()] }));
  assert.throws(() => ui.parsePinList({ items: [], total: 0 }));
});

test("getMyPins reads the list; setMyPins puts the whole ordered list with the CSRF token", async () => {
  const a = row();
  const b = row({ type: "folder", kind: "folder" });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/me/pins": () => respond(200, { items: [a, b] }),
    "PUT /api/v1/me/pins": () => respond(200, { items: [b] }),
  });
  const client = ui.createManagedClient(fetcher);
  assert.deepEqual((await client.getMyPins()).items, [a, b]);
  const saved = await client.setMyPins([
    { type: "folder", id: b.id, title: "ignored" },
  ]);
  assert.deepEqual(saved.items, [b]);
  const put = calls.find((c) => c.key === "PUT /api/v1/me/pins");
  assert.equal(put.headers.get("X-CSRF-Token"), CSRF);
  assert.deepEqual(JSON.parse(put.body), {
    items: [{ type: "folder", id: b.id }],
  });
});
