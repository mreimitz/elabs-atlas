// DG-592 slice D3: the early sign-in check. An assistant's call that starts or continues an import
// asks the directory about its person before the usual time, so that the import does not end with
// a check that had little time left. The key authentication, the import services, their
// authentication and policy are the real ones; the directory and the store are the test's
// (helpers/table-import-world.mjs; scripts/integration/managed-api-keys.test.mjs has the
// PostgreSQL side).
//
// "Reverts" above each test names what must be taken back for it to fail; without a file it is in
// server/managed/api-keys.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  API_KEY_EARLY_CHECK,
  apiKeyEvidenceTiming,
  createApiKeyAuthentication,
  generateApiKeySecret,
  hashApiKeySecret,
  registerApiKeyRevocation,
  statusCallAdvice,
} from "../../server/managed/api-keys.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { mcpEarlyCheck } from "../../server/managed/mcp/connect.mjs";
import { MCP_CALL_BUDGET_MS } from "../../server/managed/mcp/protocol.mjs";
import { INTERRUPTED } from "../../server/managed/table-import-services.mjs";
import { configInput, groupId } from "./helpers/identity-harness.mjs";
import { importWorld } from "./helpers/table-import-world.mjs";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const OTHER_GROUP = "9f1d2c3b-4a5e-4f60-8a7b-1c2d3e4f5a6b";
const BYTES = Buffer.from("name\nSecret\n");
const PLAN = {
  version: 1,
  csv: null,
  ...Object.fromEntries(
    ["suggestions", "connections", "limits"].map((one) => [
      one,
      { count: 0, items: [] },
    ]),
  ),
  tables: {
    count: 1,
    items: [
      {
        key: "a",
        title: "a",
        rows: 2,
        columns: {
          count: 1,
          items: [{ key: "name", label: "Name", type: "text", letter: "A" }],
        },
      },
    ],
  },
};
const COUNTS = { tables: 1, rows: 1, kept: 0, missing: 0, twice: 0 };
const refused = { code: "authentication-required" };

/** An assistant of `bob`, whose key was checked just now; times are counted from there. */
function assistant({ lifetimeMs = 5 * MINUTE, config: more = {} } = {}) {
  const w = importWorld();
  const config = validateIdentityConfig({
    ...configInput,
    tenantId: w.ids.T,
    evidenceMaxAgeMs: lifetimeMs,
    ...more,
  });
  const pepper = Buffer.alloc(32, 7);
  const began = w.clock.now;
  const issue = (name) => {
    const { sessionId, objectId } = w.withKey(name, { groupIds: [groupId] });
    const row = w.db.apiKeys.get(sessionId);
    const secret = generateApiKeySecret(row.id);
    Object.assign(row, {
      secretHash: hashApiKeySecret(pepper, secret),
      revokedAt: null,
      lastUsedAt: null,
      eligibilityCheckedAt: w.iso(began),
      eligibilityIdentityVersion: eligibilityVersion(config, objectId, [
        groupId,
      ]),
      subjectTenantId: w.ids.T,
      subjectObjectId: objectId,
      subjectDisplayName: name,
      subjectInvited: false,
    });
    return { row, secret };
  };
  const { row: key, secret } = issue("bob");
  const directory = {
    calls: 0,
    groupIds: [groupId],
    /** `lost`, `down`, `profile`, or words of the answer that are not as they should be. */
    says: null,
    /** Holds every answer back until it is resolved. */
    wait: null,
    /** People for whom it is down, whatever it says to the others. */
    downFor: new Set(),
    async inspect(id) {
      directory.calls += 1;
      await directory.wait;
      if (directory.downFor.has(id)) throw new Error("no answer");
      if (directory.says === "lost")
        throw new IdentityError("authentication-required");
      if (directory.says === "down") throw new Error("no answer");
      if (directory.says === "profile") return { profileOnly: true };
      return {
        tenantId: w.ids.T,
        objectId: id,
        displayName: "Bob",
        groupIds: directory.groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(config, id, directory.groupIds),
        verifiedAt: w.clock.now,
        expiresAt: w.clock.now + lifetimeMs,
        ...directory.says,
      };
    },
  };
  const { authenticateApiKey, refreshEarly } = createApiKeyAuthentication({
    store: w.store,
    config,
    principals: directory,
    pepper,
    credentialRevocations: registerApiKeyRevocation(
      createCredentialRevocations(),
    ),
    clock: () => w.clock.now,
  });
  const connected = [];
  const check = mcpEarlyCheck({
    refreshEarly,
    connect: async ({ actor }) => void connected.push(actor),
  });
  const requestId = "one-request";
  /** Any call with the key. */
  const ordinary = () => authenticateApiKey(secret, { requestId });
  /** A call of the tool for spreadsheets: its actor, asked for early. */
  const call = async () => check(await ordinary(), { requestId });
  /** One more key, of `name`, checked when the first was. */
  const another = (name) => {
    const made = issue(name);
    const own = () => authenticateApiKey(made.secret, { requestId });
    return {
      key: made.row,
      ordinary: own,
      call: async () => check(await own(), { requestId }),
    };
  };
  const at = (actor, one) => ({
    actor,
    folderId: one.folderId,
    importId: one.importId,
  });
  return {
    ...{ w, key, directory, connected, check, refreshEarly, ordinary, call },
    another,
    /** Until `ms` after the key's first check. */
    until: (ms) => w.advance(began + ms - w.clock.now),
    now: () => w.clock.now - began,
    left: (actor) => actor.writableUntil - w.clock.now,
    /** An import whose file is there. */
    async sent() {
      const actor = await ordinary();
      const one = await w.imports.start({
        actor,
        folderId: w.ids.team,
        fileName: "Plans.csv",
        bytes: BYTES.length,
        idempotencyKey: randomUUID(),
      });
      await w.imports.part({ ...at(actor, one), number: 1, bytes: BYTES });
      return one;
    },
    finish: async (one) => w.imports.finish(at(await call(), one)),
    link: async (one) => w.imports.uploadLink(at(await call(), one)),
    /** One status call as the tool makes it, and the minutes its `next` names. */
    async status(one) {
      const actor = await call();
      const said = await w.imports.read(at(actor, one));
      return {
        ...said,
        next: statusCallAdvice(actor.writableUntil - w.clock.now),
      };
    },
    /** A status call as any other tool would make it. */
    ordinaryStatus: async (one) => w.imports.read(at(await ordinary(), one)),
    /** Makes the workbook of an import whose plan is there, up to its first page. */
    async writing(one) {
      await w.imports.commit({
        ...at(await call(), one),
        choices: { name: "Budget 2027" },
        idempotencyKey: randomUUID(),
      });
      const worker = w.workers.at(-1);
      const stores = await worker.options.onAsk({
        made: { tables: [{ key: "a", yaml: "a" }] },
      });
      const page = () =>
        worker.options.onAsk({
          page: {
            storeId: stores.a,
            count: 1,
            rows: JSON.stringify([
              { id: randomUUID(), cells: { name: "Secret" } },
            ]),
            links: "[]",
          },
        });
      await page();
      return { worker, page };
    },
    async planned(one) {
      w.workers.at(-1).end({ view: PLAN });
      await w.imports.idle();
      return w.db.imports.get(one.importId).state;
    },
  };
}

// Reverts: the `earlyMs` question of refreshEarly (asks always, or never); `credential` in it.
test("at minute 3 an ordinary call asks nobody and a call for an import asks the directory", async () => {
  const a = assistant();
  await a.until(3 * MINUTE);
  const before = await a.ordinary();
  assert.equal(a.directory.calls, 0);
  assert.equal(a.left(before), 2 * MINUTE);
  const fresh = await a.call();
  assert.equal(a.directory.calls, 1);
  assert.equal(a.left(fresh), 5 * MINUTE);
  assert.equal(a.key.eligibilityCheckedAt, a.w.iso(a.w.clock.now));
  // The answer serves the ordinary calls after it, as any other check does.
  await a.until(6 * MINUTE);
  assert.equal(a.left(await a.ordinary()), 2 * MINUTE);
  assert.equal(a.directory.calls, 1);
  // A person in the browser has their own check: nothing is asked for a session.
  const session = a.w.person("bob", MINUTE);
  assert.equal(await a.check(session, { requestId: "one" }), session);
  assert.equal(a.directory.calls, 1);
});

// Reverts: as above (no early check).
test("an upload link made at minute 3 lasts as long as the fresh check; one made before is not longer", async () => {
  const a = assistant();
  const one = await a.sent();
  const first = await a.link(one);
  assert.equal(Date.parse(first.expiresAt), a.w.clock.now + 5 * MINUTE);
  const stored = () => +new Date([...a.w.db.importLinks.values()][0].expiresAt);
  await a.until(3 * MINUTE);
  await a.status(one);
  assert.equal(a.directory.calls, 1);
  assert.equal(stored(), Date.parse(first.expiresAt));
  await a.until(6 * MINUTE);
  const second = await a.link(one);
  assert.equal(a.directory.calls, 2);
  assert.equal(Date.parse(second.expiresAt), a.w.clock.now + 5 * MINUTE);
  assert.equal(stored(), Date.parse(second.expiresAt));
});

// Reverts: the shared `entry.check`; the copy of its answer; the stored check in checkEarly.
test("calls at the same time share one check, and a check stored meanwhile is used without asking", async () => {
  const a = assistant();
  await a.until(3 * MINUTE);
  const old = await a.ordinary();
  let answer;
  a.directory.wait = new Promise((resolve) => (answer = resolve));
  const both = [a.call(), a.call(), a.call()];
  await new Promise(setImmediate);
  answer();
  const actors = await Promise.all(both);
  assert.equal(a.directory.calls, 1);
  assert.deepEqual(
    actors.map(a.left),
    [5, 5, 5].map((n) => n * MINUTE),
  );
  assert.equal(new Set(actors.map(({ groupIds }) => groupIds)).size, 3);
  // A request that had begun before that check was stored.
  const late = await a.refreshEarly(old, { requestId: "late" });
  assert.equal(a.left(late), 5 * MINUTE);
  assert.equal(a.directory.calls, 1);
});

// Reverts: `until` of the pause (no pause; a pause that never ends).
test("a directory that does not answer is asked again after 30 seconds, not before", async () => {
  const a = assistant();
  await a.until(3 * MINUTE);
  a.directory.says = "down";
  const held = await a.call();
  assert.equal(a.left(held), 2 * MINUTE);
  await a.call();
  await a.until(3 * MINUTE + API_KEY_EARLY_CHECK.pauseMs - 1);
  await a.call();
  assert.equal(a.directory.calls, 1);
  a.directory.says = null;
  await a.until(3 * MINUTE + API_KEY_EARLY_CHECK.pauseMs);
  assert.equal(a.left(await a.call()), 5 * MINUTE);
  assert.equal(a.directory.calls, 2);
});

/** Lets everything go on that waits for no timer and no held answer. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise(setImmediate);
};
/** At minute 3: two calls that wait for a directory which does not answer until `answer()`. */
async function hanging(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = assistant();
  await a.until(3 * MINUTE);
  const before = await a.ordinary();
  let answer;
  a.directory.wait = new Promise((resolve) => (answer = resolve));
  const ask = () => {
    const one = { actor: null };
    one.done = a
      .check(before, { requestId: "one-request" })
      .then((actor) => (one.actor = actor));
    return one;
  };
  const first = ask();
  await settle();
  t.mock.timers.tick(API_KEY_EARLY_CHECK.waitMs - 1000);
  // It joins the check that runs, and has its own 3 seconds.
  const second = ask();
  await settle();
  t.mock.timers.tick(999);
  await settle();
  assert.equal(first.actor, null);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(first.actor, before);
  assert.equal(second.actor, null);
  t.mock.timers.tick(API_KEY_EARLY_CHECK.waitMs - 1000);
  await settle();
  assert.equal(second.actor, before);
  assert.equal(a.directory.calls, 1);
  return { ...a, before, ask, answer };
}

// Reverts: the race against `waitMs` (the calls wait for the directory); the shared check.
test("a call waits 3 seconds for a hanging directory and goes on; the late answer is stored", async (t) => {
  assert.ok(API_KEY_EARLY_CHECK.waitMs < MCP_CALL_BUDGET_MS / 2);
  const a = await hanging(t);
  // While it runs there is no pause and no second check.
  const third = a.ask();
  await settle();
  a.answer();
  await third.done;
  assert.equal(a.left(third.actor), 5 * MINUTE);
  assert.equal(a.left(await a.ordinary()), 5 * MINUTE);
  assert.equal(a.directory.calls, 1);
});

// Reverts: the race; the second handler of `entry.check.then` (an unhandled rejection).
test("a loss that comes after the calls went on still ends the key", async (t) => {
  const a = await hanging(t);
  a.directory.says = "lost";
  assert.equal(a.key.revokedAt, null);
  a.answer();
  await settle();
  assert.ok(a.key.revokedAt);
  assert.ok(a.w.db.revoked.has(a.before.id));
  assert.equal(a.w.db.outbox.length, 1);
  await assert.rejects(a.ordinary(), refused);
});

// Reverts: the race; the pause after `null`.
test("a failure that comes after the calls went on starts the pause", async (t) => {
  const a = await hanging(t);
  a.directory.says = "down";
  a.answer();
  await settle();
  assert.equal(a.key.revokedAt, null);
  assert.equal(await a.check(a.before, { requestId: "one" }), a.before);
  assert.equal(a.directory.calls, 1);
  a.directory.says = null;
  await a.w.advance(API_KEY_EARLY_CHECK.pauseMs);
  assert.equal(a.left(await a.call()), 5 * MINUTE);
  assert.equal(a.directory.calls, 2);
});

// Reverts: clearTimeout in refreshEarly.
test("an answer in time leaves no timer behind", async () => {
  const timers = () =>
    process.getActiveResourcesInfo().filter((one) => one === "Timeout").length;
  const a = assistant();
  await a.until(3 * MINUTE);
  const before = timers();
  await a.call();
  assert.equal(a.directory.calls, 1);
  assert.equal(timers(), before);
});

// Reverts: `key` in refreshEarly to a constant.
test("two people's checks at the same time are their own, and a pause is for one key", async () => {
  const a = assistant();
  const other = a.another("carol");
  await a.until(3 * MINUTE);
  const mine = await a.ordinary();
  const theirs = await other.ordinary();
  assert.notEqual(mine.id, theirs.id);
  let answer;
  a.directory.wait = new Promise((resolve) => (answer = resolve));
  const both = [a.call(), other.call()];
  await settle();
  assert.equal(a.directory.calls, 2);
  answer();
  const who = ({ id, objectId, sessionId }) => ({ id, objectId, sessionId });
  const fresh = await Promise.all(both);
  assert.deepEqual(fresh.map(who), [mine, theirs].map(who));
  assert.deepEqual(fresh.map(a.left), [5 * MINUTE, 5 * MINUTE]);

  await a.w.advance(3 * MINUTE);
  a.directory.downFor.add(mine.objectId);
  assert.equal(a.left(await a.call()), 2 * MINUTE);
  const next = await other.call();
  assert.deepEqual(who(next), who(theirs));
  assert.equal(a.left(next), 5 * MINUTE);
  await a.call();
  assert.equal(a.directory.calls, 4);
});

// Reverts: `share` (a fixed 10 minutes asks at every call).
test("within 2 minutes of a check no call for an import asks again; with a 30-second check, within 12 seconds", async () => {
  for (const [lifetimeMs, quiet] of [
    [5 * MINUTE, 2 * MINUTE],
    [30 * SECOND, 12 * SECOND],
  ]) {
    const a = assistant({ lifetimeMs });
    await a.until(lifetimeMs - SECOND);
    await a.call();
    assert.equal(a.directory.calls, 1);
    const checked = a.now();
    await a.until(checked + quiet / 2);
    await a.call();
    await a.until(checked + quiet);
    await a.call();
    assert.equal(a.directory.calls, 1);
    await a.until(checked + quiet + 1);
    await a.call();
    assert.equal(a.directory.calls, 2);
  }
});

// Reverts: the throw after the revocation in askDirectory (the old check goes on); the revocation.
test("a fresh 'no longer allowed' ends the key at once, though its check had 2 minutes left", async () => {
  const a = assistant();
  const one = await a.sent();
  await a.finish(one);
  await a.until(3 * MINUTE);
  const before = await a.ordinary();
  a.directory.says = "lost";
  // Refused by the check itself, not only by the next step of the import.
  await assert.rejects(a.check(before, { requestId: "one-request" }), refused);
  assert.ok(a.key.revokedAt);
  assert.ok(a.w.db.revoked.has(before.id));
  assert.deepEqual(a.w.db.outbox, [
    {
      type: "access.revoked",
      resourceId: before.id,
      requestId: "one-request",
    },
  ]);
  await assert.rejects(a.ordinary(), refused);
  // The running import writes nothing more as them.
  await a.w.advance(20 * SECOND);
  assert.equal(a.w.workers.at(-1).stopped, true);
});

// Reverts: the null for an outage (an error, or more time than the check had).
test("without an answer of the directory the check there was goes on, to its own end and no longer", async () => {
  for (const [says, config] of [
    ["down", {}],
    ["profile", { directoryAccess: "delegated" }],
  ]) {
    const a = assistant({ config });
    await a.until(3 * MINUTE);
    const before = await a.ordinary();
    a.directory.says = says;
    const held = await a.check(before, { requestId: "one" });
    assert.equal(held, before);
    assert.equal(held.expiresAt, a.w.clock.now + 2 * MINUTE);
    assert.equal(a.key.revokedAt, null);
    const one = await a.sent();
    const at = { folderId: one.folderId, importId: one.importId };
    await a.w.imports.read({ ...at, actor: held });
    await a.until(5 * MINUTE);
    await assert.rejects(a.w.imports.read({ ...at, actor: held }), refused);
  }
});

// Reverts: liveEvidence in checkEarly for `null` or the old actor (falls back to the old check).
test("an incomplete or contradictory answer refuses the call, revokes nothing and is no outage", async () => {
  for (const says of [
    { complete: false },
    { eligible: false },
    { objectId: randomUUID() },
    { verifiedAt: Number.NaN },
  ]) {
    const a = assistant();
    await a.until(3 * MINUTE);
    a.directory.says = says;
    await assert.rejects(a.call(), refused);
    assert.equal(a.key.revokedAt, null);
    assert.equal(a.w.db.outbox.length, 0);
    // An ordinary call still has what was checked before; the next early one asks again.
    assert.equal(a.left(await a.ordinary()), 2 * MINUTE);
    await assert.rejects(a.call(), refused);
    assert.equal(a.directory.calls, 2);
    a.directory.says = null;
    assert.equal(a.left(await a.call()), 5 * MINUTE);
  }
});

// Reverts: each of the four comparisons in checkEarly.
test("an early check is for the key, version and person the call came with", async () => {
  const a = assistant();
  await a.until(3 * MINUTE);
  const actor = await a.ordinary();
  for (const other of [
    { sessionId: randomUUID() },
    { sessionVersion: "2" },
    { id: randomUUID() },
    { objectId: randomUUID() },
  ])
    await assert.rejects(
      a.refreshEarly({ ...actor, ...other }, { requestId: "one" }),
      refused,
    );
  a.key.revokedAt = a.w.iso(a.w.clock.now);
  await assert.rejects(a.refreshEarly(actor, { requestId: "one" }), refused);
  assert.equal(a.directory.calls, 0);
});

// Reverts: `mcp.connect` for the fresh actor in mcpEarlyCheck (mcp/connect.mjs).
test("a newer actor passes the connect decision again; the call's own is not asked twice", async () => {
  const a = assistant();
  const own = await a.ordinary();
  assert.equal(await a.check(own, { requestId: "one" }), own);
  assert.equal(a.connected.length, 0);
  await a.until(3 * MINUTE);
  const fresh = await a.call();
  assert.deepEqual(a.connected, [fresh]);
  const refusing = mcpEarlyCheck({
    refreshEarly: async () => ({ ...fresh }),
    connect: async () => {
      throw new IdentityError("authentication-required");
    },
  });
  await assert.rejects(refusing(own, { requestId: "one" }), refused);
  for (const wrong of [{}, { refreshEarly: () => {} }, { connect: () => {} }])
    assert.throws(() => mcpEarlyCheck(wrong), /early check configuration/);
});

// Reverts: the new actor for the job in `read` (table-import-services.mjs).
test("an import runs past its first check with status calls as often as `next` says, and finishes", async () => {
  const a = assistant();
  const one = await a.sent();
  await a.until(110 * SECOND);
  await a.finish(one);
  let next = statusCallAdvice(a.left(await a.ordinary()));
  let calls = 0;
  while (a.now() < 12 * MINUTE) {
    await a.w.advance(next.minutes * MINUTE);
    const said = await a.status(one);
    assert.equal(said.state, "planning");
    next = said.next;
    calls += 1;
  }
  assert.ok(calls <= 5, `${calls} calls`);
  assert.equal(await a.planned(one), "ready");

  const silent = assistant();
  const other = await silent.sent();
  await silent.until(110 * SECOND);
  await silent.finish(other);
  await silent.until(12 * MINUTE);
  assert.equal(silent.w.workers.at(-1).stopped, true);
  const said = await silent.status(other);
  assert.equal(said.state, "failed");
  assert.deepEqual(said.error, INTERRUPTED);
});

// Reverts: the early check itself (`refreshEarly` answers its actor).
test("one status call is enough for an import that fits into the one extension it brings", async () => {
  const a = assistant();
  const one = await a.sent();
  await a.until(MINUTE);
  await a.finish(one);
  await a.until(3.5 * MINUTE);
  await a.status(one);
  await a.until(8 * MINUTE);
  assert.equal(await a.planned(one), "ready");
});

// Reverts: `writableUntil` in `brings` back to `expiresAt` (table-import-services.mjs).
test("after an outage, work goes on with the next check though the one of the outage names a later end", async () => {
  const a = assistant();
  const one = await a.sent();
  await a.until(4.5 * MINUTE);
  a.directory.says = "down";
  await a.finish(one);
  const outage = await a.ordinary();
  assert.ok(outage.expiresAt > outage.writableUntil);
  a.directory.says = null;
  // Writes until 17:00, the outage's until 15:00; that one may read for an hour more.
  await a.until(12 * MINUTE);
  const healthy = await a.ordinary();
  assert.ok(healthy.writableUntil > outage.writableUntil);
  assert.ok(healthy.expiresAt < outage.expiresAt);
  await a.status(one);
  await a.until(16.5 * MINUTE);
  assert.equal((await a.status(one)).state, "planning");
  assert.equal(a.w.workers.at(-1).stopped, false);
});

/** What an import comes to when its person's groups changed and a step is worked on first. */
async function groupGap(phase, way) {
  const a = assistant();
  const one = await a.sent();
  // Begun with a check that is renewed early at 3:00, and in the usual way at 4:00.
  await a.finish(one);
  let work = null;
  if (phase === "commit") {
    await a.planned(one);
    work = await a.writing(one);
  }
  await a.until(way === "early" ? 3 * MINUTE : 4 * MINUTE + 10 * SECOND);
  a.directory.groupIds = [groupId, OTHER_GROUP];
  // The check is stored; the status call it was for has not reached the import yet.
  const actor = await (way === "early" ? a.call() : a.ordinary());
  assert.deepEqual(actor.groupIds, [groupId, OTHER_GROUP]);
  const failed = [];
  if (work) await work.page().catch((error) => failed.push(error.code));
  await a.w.advance(20 * SECOND);
  const { stopped } = a.w.workers.at(-1);
  await a.w.imports.idle();
  const during = await a.status(one);
  await a.w.advance(MINUTE);
  const after = await a.status(one);
  await a.w.imports.idle();
  const stores = a.w.db.stores.size;
  // The person starts again, with the same file and nothing in the way.
  const again = await a.sent();
  await a.finish(again);
  return {
    failed,
    stopped,
    states: [during.state, after.state, await a.planned(again)],
    error: after.error,
    result: after.result,
    workbooks: a.w.db.workbooks.length,
    stores,
  };
}

// Reverts: the lease's end in `read` (the import says `planning` for good); `sweep` after it.
test("changed groups: a step before the status call ends the import as `interrupted`, never half a workbook", async () => {
  for (const phase of ["plan", "commit"]) {
    const early = await groupGap(phase, "early");
    assert.deepEqual(early, {
      failed: phase === "commit" ? ["authentication-required"] : [],
      stopped: true,
      states: [
        phase === "commit" ? "committing" : "planning",
        "failed",
        "ready",
      ],
      error: INTERRUPTED,
      result: null,
      workbooks: 0,
      stores: 0,
    });
    // Exactly as when an ordinary call renews the check.
    assert.deepEqual(await groupGap(phase, "ordinary"), early);
  }
});

// Reverts: the newer check with other groups in `brings` (table-import-services.mjs).
test("changed groups: when the status call comes first, the work goes on with the new ones", async () => {
  const a = assistant();
  const one = await a.sent();
  await a.finish(one);
  await a.planned(one);
  const work = await a.writing(one);
  await a.until(3 * MINUTE);
  a.directory.groupIds = [groupId, OTHER_GROUP];
  await a.status(one);
  await work.page();
  await a.w.advance(4 * MINUTE);
  work.worker.end({ counts: COUNTS });
  await a.w.imports.idle();
  assert.equal((await a.status(one)).state, "done");
  assert.equal(a.w.db.workbooks.length, 1);
});

// Reverts: as above. The one of an outage may write until later than the newer one.
test("changed groups: a newer check counts though the earlier one would have lasted longer", async () => {
  const a = assistant();
  const one = await a.sent();
  await a.until(4.5 * MINUTE);
  a.directory.says = "down";
  await a.finish(one);
  a.directory.says = null;
  a.directory.groupIds = [groupId, OTHER_GROUP];
  await a.until(5 * MINUTE);
  await a.status(one);
  await a.w.advance(30 * SECOND);
  assert.equal(a.w.workers.at(-1).stopped, false);
});

// Reverts: `brings` to `writableUntil` alone for checks with different groups.
test("changed groups: an older check of another key, in an outage, does not replace the newer one", async () => {
  const a = assistant();
  const other = a.another("bob");
  await a.until(4.5 * MINUTE);
  a.directory.groupIds = [groupId, OTHER_GROUP];
  const one = await a.sent();
  await a.finish(one);
  const newer = await a.ordinary();
  assert.deepEqual(newer.groupIds, [groupId, OTHER_GROUP]);
  a.directory.says = "down";
  await a.until(5 * MINUTE);
  const older = await other.ordinary();
  assert.deepEqual(older.groupIds, [groupId]);
  assert.ok(older.verifiedAt < newer.verifiedAt);
  assert.ok(older.writableUntil > newer.writableUntil);
  const at = { folderId: one.folderId, importId: one.importId };
  await a.w.imports.read({ ...at, actor: older });
  // The work is still the newer check's: the end of the other key does not touch it.
  a.w.db.revoked.add(other.key.id);
  await a.w.advance(30 * SECOND);
  assert.equal(a.w.workers.at(-1).stopped, false);
});

// Reverts: the reserve of a minute; `Math.max(1, …)`; the other words below two minutes.
test("`next` counts the minutes the call's check really has left, one of them in reserve", async () => {
  const every = (n) =>
    `Call status at least every ${n} until the import has ended, or it may stop.`;
  const little =
    "Little time is left before the import may stop. Call status again now, then at least every minute until it has ended.";
  for (const [left, minutes, text] of [
    [15 * MINUTE, 14, every("14 minutes")],
    [5 * MINUTE, 4, every("4 minutes")],
    [5 * MINUTE - 1, 3, every("3 minutes")],
    [2 * MINUTE, 1, every("minute")],
    [2 * MINUTE - 1, 1, little],
    [30 * SECOND, 1, little],
    [0, 1, little],
  ])
    assert.deepEqual(statusCallAdvice(left), { minutes, text });
  // Before any call, from the setting: no call goes on with less than this.
  const a = assistant();
  const { earlyMs } = apiKeyEvidenceTiming(
    validateIdentityConfig({ ...configInput, evidenceMaxAgeMs: 5 * MINUTE }),
  );
  assert.equal(statusCallAdvice(earlyMs).text, every("2 minutes"));
  const one = await a.sent();
  await a.finish(one);
  await a.until(3.5 * MINUTE);
  a.directory.says = "down";
  assert.equal((await a.status(one)).next.text, little);
  // Delegated access without the person's sign-in: nobody can be asked, and it says so.
  const b = assistant({ config: { directoryAccess: "delegated" } });
  const other = await b.sent();
  await b.finish(other);
  await b.until(3.5 * MINUTE);
  b.directory.says = "profile";
  const said = await b.status(other);
  assert.equal(said.next.text, little);
  assert.equal(said.state, "planning");
});
