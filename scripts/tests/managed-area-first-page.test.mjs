// DG-337: the personal adapter's first pages skip provisioning while a
// read has found the area complete. A namespace import of the read
// services, so a tree without `AREA_COMPLETE` fails the test instead of
// failing to load the file.
import test from "node:test";
import assert from "node:assert/strict";
import { personalAdapter } from "../../server/managed/routes/personal.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import * as readServices from "../../server/managed/read-services.mjs";
import * as starterServices from "../../server/managed/starter-content-services.mjs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = join(
  fileURLToPath(new URL("../../", import.meta.url)),
  "workspace",
);
// DG-337: the real starter services over a store double. Its own reads
// (`store.read`, the delivery reading its facts itself) are counted and
// answer "not complete" without running the callback (no session
// recheck), and can be held to keep a delivery in progress; the page's
// transaction double counts the facts read inside the page.
function starterRig() {
  const rig = { ownReads: 0, pageReads: 0, hold: null, reached: null };
  let reached = () => {};
  rig.reached = new Promise((done) => (reached = done));
  rig.services = starterServices.createStarterContentServices({
    store: {
      async read() {
        rig.ownReads++;
        reached();
        if (rig.hold) await rig.hold;
        return null;
      },
      async transaction() {
        throw new Error("no writes in this rig");
      },
    },
    tenantId: randomUUID(),
    root: workspaceRoot,
  });
  rig.pageTx = {
    starterContent: {
      async get() {
        rig.pageReads++;
        return { state: "running" };
      },
    },
  };
  return rig;
}

test("DG-337: a first page provisions until a read finds the area complete, and again once a read finds it not", async () => {
  const calls = [];
  // What each read reports: complete, incomplete (a fixed child gone in
  // a later epoch's tree), or missing (404).
  const state = {
    personal: false,
    public: false,
    catalog: false,
    design: false,
  };
  const page = (name) => {
    // A missing root's 404 is marked incomplete (read-services
    // `areaMissing`); a reader who may not see the root gets a plain 404.
    if (state[name] === "missing")
      throw Object.defineProperty(
        new StoreError("not-found"),
        readServices.AREA_COMPLETE,
        { value: false },
      );
    if (state[name] === "hidden") throw new StoreError("not-found");
    const result = { root: { name }, items: [] };
    Object.defineProperty(result, readServices.AREA_COMPLETE, {
      value: state[name],
    });
    return result;
  };
  const ensure = (name) => async (input) => {
    calls.push([`ensure-${name}`, input.actor.id, typeof input.requestId]);
    if (name !== "personal" && input.actor.id !== "admin")
      throw new StoreError("forbidden");
    state[name] = true;
    return {};
  };
  const reader = (name) => async (input) => {
    calls.push([name, input.actor.id, input.position]);
    return page(name);
  };
  const hook = (name) => async (actor) => calls.push([name, actor.id]);
  const adapter = personalAdapter({
    folderServices: {
      ensurePersonalArea: ensure("personal"),
      ensurePublicArea: ensure("public"),
      ensureCatalogArea: ensure("catalog"),
      ensureDesignArea: ensure("design"),
    },
    readServices: {
      personal: reader("personal"),
      shared: async () => ({ items: [] }),
      public: reader("public"),
      catalogArea: reader("catalog"),
      designArea: reader("design"),
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
    convertCatalog: hook("convert"),
    deliverStarters: hook("starters"),
    publishUnpublishedPublic: hook("publish"),
  });
  const first = (method, id) =>
    adapter[method]({ actor: { id }, position: null, limit: 5 });
  // A read that does not report a complete area keeps provisioning.
  state.public = undefined;
  await first("public", "a");
  await first("public", "a");
  assert.deepEqual(calls.splice(0), [
    ["ensure-public", "a", "string"],
    ["convert", "a"],
    ["starters", "a"],
    ["publish", "a"],
    ["public", "a", null],
    ["ensure-public", "a", "string"],
    ["convert", "a"],
    ["starters", "a"],
    ["publish", "a"],
    ["public", "a", null],
  ]);
  // A missing area is created, and its first complete read is remembered.
  state.public = false;
  await first("public", "admin");
  await first("public", "admin");
  await first("public", "b");
  assert.deepEqual(calls.splice(0), [
    ["ensure-public", "admin", "string"],
    ["convert", "admin"],
    ["starters", "admin"],
    ["publish", "admin"],
    ["public", "admin", null],
    // Steady state: no provisioning; the one-time steps still precede the
    // read, in order.
    ["convert", "admin"],
    ["starters", "admin"],
    ["publish", "admin"],
    ["public", "admin", null],
    ["convert", "b"],
    ["starters", "b"],
    ["publish", "b"],
    ["public", "b", null],
  ]);
  // A later epoch's read finds a fixed child gone: provisioning runs again
  // and the area is read again, without the one-time steps a second time.
  state.public = false;
  await first("public", "admin");
  assert.deepEqual(calls.splice(0), [
    ["convert", "admin"],
    ["starters", "admin"],
    ["publish", "admin"],
    ["public", "admin", null],
    ["ensure-public", "admin", "string"],
    ["public", "admin", null],
  ]);
  // So does a gone area (the marked 404 of a missing root).
  state.public = "missing";
  await assert.rejects(first("public", "c"), { code: "not-found" });
  assert.deepEqual(calls.splice(0), [
    ["convert", "c"],
    ["starters", "c"],
    ["publish", "c"],
    ["public", "c", null],
    ["ensure-public", "c", "string"],
    ["public", "c", null],
  ]);
  // A reader who may not see an existing root gets its plain 404: no
  // provisioning, and what is known stays for the next reader.
  state.public = false;
  await first("public", "admin");
  state.public = "hidden";
  await assert.rejects(first("public", "d"), { code: "not-found" });
  state.public = true;
  await first("public", "admin");
  assert.deepEqual(calls.splice(0), [
    ["ensure-public", "admin", "string"],
    ["convert", "admin"],
    ["starters", "admin"],
    ["publish", "admin"],
    ["public", "admin", null],
    ["convert", "d"],
    ["starters", "d"],
    ["publish", "d"],
    ["public", "d", null],
    ["convert", "admin"],
    ["starters", "admin"],
    ["publish", "admin"],
    ["public", "admin", null],
  ]);
  // Personal: remembered per person, never across people.
  await first("personal", "a");
  await first("personal", "a");
  state.personal = false;
  await first("personal", "b");
  await adapter.personal({ actor: { id: "a" }, position: "p", limit: 5 });
  assert.deepEqual(calls.splice(0), [
    ["ensure-personal", "a", "string"],
    ["personal", "a", null],
    ["personal", "a", null],
    ["ensure-personal", "b", "string"],
    ["personal", "b", null],
    ["personal", "a", "p"],
  ]);
  // Catalog and Design, likewise; the Catalog keeps its conversion step.
  await first("catalogArea", "admin");
  await first("catalogArea", "b");
  await first("designArea", "admin");
  await first("designArea", "b");
  assert.deepEqual(calls.splice(0), [
    ["ensure-catalog", "admin", "string"],
    ["convert", "admin"],
    ["catalog", "admin", null],
    ["convert", "b"],
    ["catalog", "b", null],
    ["ensure-design", "admin", "string"],
    ["design", "admin", null],
    ["design", "b", null],
  ]);
});

test("DG-337: with a pending starter delivery, the Public first page reads the delivery's facts in its own read, then delivers and publishes", async () => {
  const calls = [];
  let wrote = false,
    failRead = null,
    answers = 0;
  const adapter = personalAdapter({
    folderServices: {
      ensurePersonalArea: async () => ({}),
      ensurePublicArea: async () => calls.push(["ensure"]),
    },
    readServices: {
      personal: async () => ({ items: [] }),
      shared: async () => ({ items: [] }),
      async public(input, options) {
        calls.push(["public", input.actor.id, typeof options?.withinRead]);
        if (failRead) throw failRead;
        const result = { answer: ++answers };
        // The hook runs inside the read, after its answer is built.
        await options?.withinRead?.("page-tx");
        Object.defineProperty(result, readServices.AREA_COMPLETE, {
          value: true,
        });
        return result;
      },
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
    convertCatalog: async (actor) => calls.push(["convert", actor.id]),
    deliverStarters: async (actor) => calls.push(["starters", actor.id]),
    publishUnpublishedPublic: async (actor) =>
      calls.push(["publish", actor.id]),
    starterCheck: async () => ({
      async read(tx) {
        calls.push(["facts", tx]);
      },
      async deliver(actor) {
        calls.push(["deliver", actor.id]);
        return wrote;
      },
    }),
  });
  const first = (id) =>
    adapter.public({ actor: { id }, position: null, limit: 5 });
  // Nothing written: the page's one read answers; the old one-transaction
  // starter step (`deliverStarters`) is not called.
  assert.deepEqual(await first("a"), { answer: 1 });
  assert.deepEqual(calls.splice(0), [
    ["ensure"],
    ["convert", "a"],
    ["public", "a", "function"],
    ["facts", "page-tx"],
    ["deliver", "a"],
    ["publish", "a"],
  ]);
  // A delivery that may have written: the page is read again, plain,
  // after the delivery and the catch-up publication.
  wrote = true;
  assert.deepEqual(await first("admin"), { answer: 3 });
  assert.deepEqual(calls.splice(0), [
    ["convert", "admin"],
    ["public", "admin", "function"],
    ["facts", "page-tx"],
    ["deliver", "admin"],
    ["publish", "admin"],
    ["public", "admin", "undefined"],
  ]);
  // A failed read still delivers (from its own facts) and publishes, then
  // fails as before.
  wrote = false;
  failRead = new StoreError("store-unavailable");
  await assert.rejects(first("b"), { code: "store-unavailable" });
  assert.deepEqual(calls.splice(0), [
    ["convert", "b"],
    ["public", "b", "function"],
    ["deliver", "b"],
    ["publish", "b"],
  ]);
});

test("DG-337: the starter facts read in the page are used only while no delivery started or ended since; otherwise the delivery reads its own and reports the page stale", async () => {
  const notComplete = { added: 0, skipped: "not-complete" };
  // No delivery in between: the page's facts are used, nothing read again.
  let rig = starterRig();
  let check = await rig.services.deliveryCheck();
  await check.read(rig.pageTx);
  assert.deepEqual(await check.deliver({ actor: { id: "a" } }), {
    result: notComplete,
    administered: false,
    stale: false,
  });
  assert.deepEqual([rig.pageReads, rig.ownReads], [1, 0]);
  // A delivery started and ended in between: read again, and stale.
  rig = starterRig();
  check = await rig.services.deliveryCheck();
  await check.read(rig.pageTx);
  assert.deepEqual(
    await rig.services.deliverNew({ actor: { id: "b" } }),
    notComplete,
  );
  assert.deepEqual(await check.deliver({ actor: { id: "a" } }), {
    result: notComplete,
    administered: false,
    stale: true,
  });
  assert.deepEqual([rig.pageReads, rig.ownReads], [1, 2]);
  // The page's read did not run: the delivery reads its own, not stale.
  rig = starterRig();
  check = await rig.services.deliveryCheck();
  assert.deepEqual(await check.deliver({ actor: { id: "a" } }), {
    result: notComplete,
    administered: false,
    stale: false,
  });
  assert.deepEqual([rig.pageReads, rig.ownReads], [0, 1]);
});

test("DG-337: a Public first page that arrives while another request delivers is read again once that delivery has ended", async () => {
  const rig = starterRig();
  let release = () => {};
  rig.hold = new Promise((done) => (release = done));
  // Another request's delivery is in progress (its own facts read held).
  const other = rig.services.deliverNew({ actor: { id: "other" } });
  await rig.reached;
  const calls = [];
  let answers = 0;
  const adapter = personalAdapter({
    folderServices: {
      ensurePersonalArea: async () => ({}),
      ensurePublicArea: async () => ({}),
    },
    readServices: {
      personal: async () => ({ items: [] }),
      shared: async () => ({ items: [] }),
      async public(input, options) {
        calls.push(["public", typeof options?.withinRead]);
        const result = { answer: ++answers };
        await options?.withinRead?.(rig.pageTx);
        return result;
      },
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
    starterCheck: starterServices.publicStarterCheck(rig.services),
    publishUnpublishedPublic: async () => calls.push(["publish"]),
  });
  const page = adapter.public({
    actor: { id: "bob" },
    position: null,
    limit: 5,
  });
  // The page's read (with its facts) is done before the other delivery
  // ends; then the other delivery ends.
  while (rig.pageReads === 0) await new Promise((done) => setImmediate(done));
  release();
  await other;
  // As before the fold, the page shown follows the other delivery: it is
  // read again, plainly, after this request's delivery.
  assert.deepEqual(await page, { answer: 2 });
  assert.deepEqual(calls, [
    ["public", "function"],
    ["publish"],
    ["public", "undefined"],
  ]);
  assert.deepEqual([rig.pageReads, rig.ownReads], [1, 2]);
});

test("DG-337: a Public first page whose read began during another request's delivery is read again, even when that delivery ends before the page's starter check", async () => {
  const rig = starterRig();
  let release = () => {};
  rig.hold = new Promise((done) => (release = done));
  // Another request's delivery is in progress (its own facts read held).
  const other = rig.services.deliverNew({ actor: { id: "other" } });
  await rig.reached;
  const calls = [];
  let answers = 0;
  const adapter = personalAdapter({
    folderServices: {
      ensurePersonalArea: async () => ({}),
      ensurePublicArea: async () => ({}),
    },
    readServices: {
      personal: async () => ({ items: [] }),
      shared: async () => ({ items: [] }),
      async public(input, options) {
        calls.push(["public", typeof options?.withinRead]);
        // The answer is built while the other delivery runs; that delivery
        // ends before the starter check runs in the same read.
        const result = { answer: ++answers };
        if (options?.withinRead) {
          release();
          await other;
          await options.withinRead(rig.pageTx);
        }
        return result;
      },
    },
    pagination: { begin() {}, page() {} },
    tenantId: "T",
    starterCheck: starterServices.publicStarterCheck(rig.services),
    publishUnpublishedPublic: async () => calls.push(["publish"]),
  });
  assert.deepEqual(
    await adapter.public({ actor: { id: "bob" }, position: null, limit: 5 }),
    { answer: 2 },
  );
  assert.deepEqual(calls, [
    ["public", "function"],
    ["publish"],
    ["public", "undefined"],
  ]);
  assert.deepEqual([rig.pageReads, rig.ownReads], [1, 2]);
});
