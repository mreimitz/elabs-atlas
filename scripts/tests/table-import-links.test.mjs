// DG-592 slice D3: the link that takes the parts of an Excel or CSV import, over the real managed
// server (its dispatch, body limits, error answers and log), route, services, authentication and
// policy; the store is in memory (helpers/table-import-world.mjs, the SQL is proven by
// scripts/integration/managed-table-imports.test.mjs).
//
// "Reverts" above each test names what must be taken back for it to fail; without a file it is in
// server/managed/table-import-links.mjs.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createRateLimiter } from "../../server/managed/mcp/rate-limit.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { tableImportTransfersAdapter } from "../../server/managed/routes/table-import-transfers.mjs";
import {
  IMPORT_LIFE_MS,
  IMPORT_PART_BYTES as PART,
} from "../../server/managed/table-import-limits.mjs";
import {
  LINK_MESSAGES,
  LINK_MS,
  LINK_RATE,
} from "../../server/managed/table-import-links.mjs";
import { importWorld } from "./helpers/table-import-world.mjs";

const REQUEST = "one-request";
const GROUP = "0d9a3f5e-7c41-4b52-8c1e-2f6a9b7d3e10";
const SIZE = 2 * PART + 10;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const bytesOf = (number, seed = 0) =>
  Buffer.alloc(number === 3 ? 10 : PART, number + seed);

/** An import `bob` began with his key, and the link for it. */
async function linked(w, { name = "bob", size = SIZE, actor } = {}) {
  const key = actor ?? w.withKey(name);
  const one = await w.imports.start({
    actor: key,
    folderId: w.ids.team,
    fileName: "Secret plans.xlsx",
    bytes: size,
    idempotencyKey: randomUUID(),
  });
  const at = {
    actor: key,
    folderId: one.folderId,
    importId: one.importId,
  };
  const link = await w.imports.uploadLink(at);
  return { at, link, token: tokenOf(link), importId: one.importId };
}
const tokenOf = ({ url }) =>
  /^https:\/\/atlas\.example\.test\/api\/v1\/table-import-transfers\/([A-Za-z0-9_-]{43})\/\{number\}$/.exec(
    url,
  )[1];
const received = (w, { importId }) => [
  ...(w.db.parts.get(importId)?.keys() ?? []),
];

/** The managed server over a world's import services. */
async function served(t, options) {
  const w = importWorld(options);
  const dir = await mkdtemp(join(tmpdir(), "atlas-import-links-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logged = [];
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: {
      tableImportTransfers: tableImportTransfersAdapter({ imports: w.imports }),
    },
    logger: (entry) => logged.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const { port } = server.address();
  /**
   * One request as it goes over the wire: `head` are header lines, `body` what is sent of it. The
   * whole answer as text (only its date taken out), which may come while the body is outstanding.
   */
  const raw = (method, path, { head = [], body = "" } = {}) =>
    new Promise((resolve, reject) => {
      const socket = connect(port, "127.0.0.1");
      const chunks = [];
      const late = setTimeout(() => {
        socket.destroy();
        reject(new Error("no answer"));
      }, 5000);
      const done = () => {
        clearTimeout(late);
        const text = Buffer.concat(chunks).toString();
        const [start] = text.split("\r\n\r\n");
        resolve({
          text: text.replace(/^Date: .*\r\n/m, ""),
          status: Number(text.split(" ")[1]),
          head: start.toLowerCase(),
          json: (() => {
            try {
              return JSON.parse(text.slice(start.length + 4));
            } catch {
              return null;
            }
          })(),
        });
      };
      socket.on("data", (chunk) => {
        chunks.push(chunk);
        const text = Buffer.concat(chunks).toString();
        const length = /content-length: (\d+)/i.exec(text)?.[1];
        const end = text.indexOf("\r\n\r\n");
        if (method === "HEAD" && end >= 0) {
          socket.destroy();
          return done();
        }
        if (end >= 0 && length && text.length >= end + 4 + Number(length)) {
          socket.destroy();
          done();
        }
      });
      socket.on("end", done);
      // A refusal may close the connection while the body is on its way.
      socket.on("error", () => {});
      socket.write(
        [
          `${method} ${path} HTTP/1.1`,
          "Host: atlas.example.test",
          `X-Request-Id: ${REQUEST}`,
          ...head,
          "",
          "",
        ].join("\r\n"),
      );
      if (body.length) socket.write(body);
    });
  const path = (token, number) =>
    `/api/v1/table-import-transfers/${token}/${number}`;
  const put = (token, number, body, head = []) =>
    raw("PUT", path(token, number), {
      head: [`Content-Length: ${body.length}`, ...head],
      body,
    });
  /** The headers only: what is answered before any of the body. */
  const ask = (token, number, length = PART) =>
    raw("PUT", path(token, number), { head: [`Content-Length: ${length}`] });
  return { w, raw, path, put, ask, logged };
}

async function refusedWith(run, code, status) {
  const error = await run().then(
    () => assert.fail("nothing refused"),
    (reason) => reason,
  );
  assert.equal(error.name, "StoreError", String(error?.stack));
  assert.equal(error.code, status ? "invalid-upload" : code);
  if (status) assert.equal(error.upload.status, status);
  return error;
}

// Reverts: in the contract TableImportPartReceipt; `storePart`; `missing`.
test("an assistant's key gets a link, and the whole file arrives over it", async (t) => {
  const { w, put } = await served(t);
  const { at, link, token, importId } = await linked(w);
  assert.deepEqual(link, {
    method: "PUT",
    url: `https://atlas.example.test/api/v1/table-import-transfers/${token}/{number}`,
    partBytes: PART,
    parts: 3,
    missing: [1, 2, 3],
    expiresAt: w.iso(w.clock.now + 10 * 60_000),
  });
  for (const number of [3, 1, 2]) {
    const answer = await put(token, number, bytesOf(number));
    assert.equal(answer.status, 200, answer.text);
    validateManagedModel("TableImportPartReceipt", answer.json);
    assert.deepEqual(answer.json, { number, replayed: false });
    assert.match(answer.head, /cache-control: no-store/);
  }
  assert.deepEqual((await put(token, 1, bytesOf(1))).json, {
    number: 1,
    replayed: true,
  });
  assert.equal(w.db.imports.get(importId).receivedBytes, SIZE);
  assert.equal((await w.imports.finish(at)).state, "planning");
});

// Reverts: the checks of uploadLink one by one (credential, own, state).
test("only the import's maker with a personal key gets a link, and only while parts are expected", async () => {
  const w = importWorld();
  const { at } = await linked(w);
  await refusedWith(
    () => w.imports.uploadLink({ ...at, actor: w.person("bob") }),
    "not-found",
  );
  for (const [name, code] of [
    ["dana", "not-found"],
    ["alice", "forbidden"],
  ])
    await refusedWith(
      () => w.imports.uploadLink({ ...at, actor: w.withKey(name) }),
      code,
    );
  w.db.imports.get(at.importId).state = "ready";
  await refusedWith(() => w.imports.uploadLink(at), "", 409);
  assert.equal(w.db.importLinks.size, 1);
});

// Condition 1. Reverts: `link?.importId` and `replace` (repositories/table-import-links.mjs keeps
// one row an import); `have` in uploadLink.
test("condition 1: a fresh link ends the one before, and what arrived stays", async (t) => {
  const { w, put, ask } = await served(t);
  const first = await linked(w);
  assert.equal((await put(first.token, 2, bytesOf(2))).status, 200);
  const fresh = await w.imports.uploadLink(first.at);
  assert.deepEqual(fresh.missing, [1, 3]);
  assert.equal(w.db.importLinks.size, 1);
  assert.equal((await ask(first.token, 1)).status, 404);
  assert.equal((await put(tokenOf(fresh), 1, bytesOf(1))).status, 200);
  assert.deepEqual(received(w, first), [2, 1]);
});

// Condition 2. Reverts: `openPart` before the body (routes/table-import-transfers.mjs).
test("condition 2: a wrong link, key, state or number is refused before any of the body", async (t) => {
  const { w, ask } = await served(t, { limits: { runningPerPerson: 9 } });
  const good = await linked(w);
  const before = w.db.transactions;
  assert.equal((await ask("T".repeat(43), 1)).status, 404);
  assert.equal(w.db.transactions, before + 1);
  assert.equal((await ask(good.token, 4)).status, 413);
  w.db.revoked.add(good.at.actor.sessionId);
  assert.equal((await ask(good.token, 1)).status, 404);
  const stopped = await linked(w);
  w.db.imports.get(stopped.importId).state = "planning";
  assert.equal((await ask(stopped.token, 1)).status, 404);
  assert.deepEqual(received(w, good), []);
});

// Condition 2. Reverts: `open.bytes` as the limit of readBodyBytes; `maxBodyBytes` of the route.
test("condition 2: reading ends at the part's own length, whatever the headers say", async (t) => {
  const { w, raw, path, put, ask } = await served(t);
  const one = await linked(w);
  const chunked = (token, number, size) =>
    raw("PUT", path(token, number), {
      head: ["Transfer-Encoding: chunked"],
      // No last chunk: an answer that waited for the end would never come.
      body: Buffer.concat([
        Buffer.from(`${size.toString(16)}\r\n`),
        Buffer.alloc(size, 7),
        Buffer.from("\r\n"),
      ]),
    });
  // The last part is 10 bytes long. Without a length, and with an honest but long one.
  assert.equal((await chunked(one.token, 3, 11)).status, 413);
  const long = await raw("PUT", path(one.token, 3), {
    head: [`Content-Length: ${PART}`],
    body: Buffer.alloc(11, 7),
  });
  assert.equal(long.status, 413);
  // A length larger than any part is refused alike with and without a link.
  const over = [
    await ask(one.token, 1, PART + 1),
    await ask("T".repeat(43), 1, PART + 1),
  ];
  assert.equal(over[0].status, 413);
  assert.equal(over[0].text, over[1].text);
  // Too short, and a length smaller than what is sent: its tenth byte is no part of the body.
  assert.equal((await put(one.token, 3, Buffer.alloc(9))).status, 422);
  const small = await raw("PUT", path(one.token, 3), {
    head: ["Content-Length: 9"],
    body: Buffer.alloc(10, 3),
  });
  assert.ok([400, 422].includes(small.status), small.text);
  // No body at all.
  assert.equal((await raw("PUT", path(one.token, 3))).status, 422);
  assert.deepEqual(received(w, one), []);
  const whole = await raw("PUT", path(one.token, 3), {
    head: ["Transfer-Encoding: chunked"],
    body: `a\r\n${"c".repeat(10)}\r\n0\r\n\r\n`,
  });
  assert.equal(whole.status, 200);
  assert.equal(
    (await put(one.token, 3, Buffer.from("c".repeat(10)))).status,
    200,
  );
});

// Condition 3. Reverts: in table-import-services.mjs `expected` and the lengths in `storePart`.
test("condition 3: no more arrives than was announced, and that counts in the workspace's limits", async (t) => {
  const { w, put } = await served(t, {
    limits: { runningPerPerson: 9, storedBytesPerPerson: SIZE },
  });
  const one = await linked(w);
  for (const number of [1, 2, 3, 1, 2, 3])
    assert.equal((await put(one.token, number, bytesOf(number))).status, 200);
  const past = await put(one.token, 4, Buffer.alloc(1));
  assert.equal(past.status, 413);
  assert.equal(w.db.imports.get(one.importId).receivedBytes, SIZE);
  // Also where the route's own limit on the body did not hold.
  const last = await w.imports.openPart({ token: one.token, number: "3" });
  await refusedWith(() => last.receive(Buffer.alloc(11, 3)), "", 413);
  last.close();
  // The announced size was taken from the limits at the start; a link gives no room of its own.
  const other = await linked(w, { size: 1, actor: one.at.actor }).then(
    () => null,
    (error) => error,
  );
  assert.equal(other?.code, "invalid-upload", String(other?.stack));
});

// Condition 4. Reverts: the one method in routes/table-import-transfers.mjs.
test("condition 4: a link takes parts and nothing else, and no other site may use it", async (t) => {
  const { w, raw, path } = await served(t);
  const one = await linked(w);
  const state = structuredClone(w.db.imports.get(one.importId));
  const origin = ["Origin: https://elsewhere.example.test"];
  for (const method of ["GET", "HEAD", "POST", "PATCH", "DELETE", "OPTIONS"])
    for (const at of [
      path(one.token, 1),
      `/api/v1/table-import-transfers/${one.token}`,
      path(one.token, "finish"),
      path(one.token, "commit"),
    ]) {
      const answer = await raw(method, at, {
        head: [...origin, "Access-Control-Request-Method: PUT"],
      });
      assert.ok(answer.status >= 400, `${method} ${at}: ${answer.status}`);
      assert.ok(!answer.head.includes("access-control-"), answer.head);
    }
  const sent = await raw("PUT", path(one.token, 3), {
    head: [...origin, "Content-Length: 10"],
    body: bytesOf(3),
  });
  assert.equal(sent.status, 200);
  assert.ok(!sent.head.includes("access-control-"), sent.head);
  assert.deepEqual(w.db.imports.get(one.importId), {
    ...state,
    receivedBytes: 10,
    expiresAt: w.iso(w.clock.now + IMPORT_LIFE_MS),
  });
});

// Condition 5. Reverts: `route: ` instead of a path in server/managed/app.mjs; `sha256(token)` in
// uploadLink; no-store (http.mjs).
test("condition 5: the token is in no log line, answer, stored row or error", async (t) => {
  const { w, raw, path, put, ask, logged } = await served(t);
  const one = await linked(w);
  const { token } = one;
  const answers = [
    await put(token, 3, bytesOf(3)),
    await put(token, 3, bytesOf(3, 1)),
    await put(token, 3, Buffer.alloc(1)),
    await put(token, 9, bytesOf(3)),
    await put(token, "x", bytesOf(3)),
    await raw("PUT", `${path(token, 1)}?a=1`),
    await raw("GET", path(token, 1)),
  ];
  // A failure of the server's own, which is logged with its cause.
  const { importLinks } = w.db;
  w.db.importLinks = null;
  answers.push(await ask(token, 1));
  w.db.importLinks = importLinks;
  assert.deepEqual(
    answers.map(({ status }) => status),
    [200, 409, 422, 413, 404, 400, answers[6].status, 503],
  );
  for (const { head, text } of answers) {
    assert.match(head, /cache-control: no-store/);
    assert.ok(!text.includes(token), text);
  }
  const lines = logged.filter(({ event }) => event === "request-complete");
  assert.equal(lines.length, answers.length);
  assert.equal(lines[0].status, 200);
  assert.ok(logged.some(({ event }) => event === "request-failed"));
  const written = JSON.stringify([logged, w.events]);
  for (const secret of [token, sha256(token), "/api/v1/table-import"])
    assert.ok(!written.includes(secret), written);
  const [row] = w.db.importLinks.values();
  assert.equal(row.tokenHash, sha256(token));
  assert.ok(!JSON.stringify([...w.db.importLinks]).includes(token));
  assert.equal("groupIds" in row.actor, false);
});

// Condition 5 on the paths that refuse or fail. Reverts: the fixed 404 text in
// routes/table-import-transfers.mjs; `LINK_MESSAGES.limited`; a message in error-chain.mjs.
test("condition 5: nor is it when a link is refused with 404 or 429, or storing fails with 503", async (t) => {
  const { w, put, ask, logged } = await served(t, {
    linkLimiter: createRateLimiter({
      ...LINK_RATE,
      capacity: 3,
      clock: () => 0,
    }),
  });
  const one = await linked(w);
  const fresh = tokenOf(await w.imports.uploadLink(one.at));
  const unknown = "Q".repeat(43);
  const answers = [await ask(one.token, 1), await ask(unknown, 1)];
  // The database fails while the part is stored, with an error that names the whole request.
  w.db.beforeLock = () => {
    throw new Error(`PUT /api/v1/table-import-transfers/${fresh}/1`);
  };
  answers.push(
    await put(fresh, 1, bytesOf(1)),
    await ask(unknown, 1),
    await ask(unknown, 1),
    await ask(one.token, 1),
  );
  assert.deepEqual(
    answers.map(({ status }) => status),
    [404, 404, 503, 404, 429, 429],
  );
  assert.deepEqual(
    logged
      .filter(({ event }) => event === "request-failed")
      .map(({ status, cause }) => [status, cause.length > 1]),
    [[503, true]],
  );
  const written = JSON.stringify([logged, w.events, answers]);
  for (const token of [one.token, fresh, unknown])
    for (const secret of [token, sha256(token)])
      assert.ok(!written.includes(secret), written);
  assert.ok(!written.includes("/api/v1/table-import"), written);
});

/** Each refuses the next part of a link that took one before. */
const LOSSES = {
  "a revoked key": (w, one) => w.db.revoked.add(one.at.actor.sessionId),
  "an expired key": (w, one) => {
    w.db.apiKeys.get(one.at.actor.sessionId).expiresAt = w.iso(w.clock.now);
  },
  "a lost folder right": (w) => w.role("bob", null),
  "a folder right that is for reading only": (w) => w.role("bob", "reader"),
  "a suspended person": (w, one) => {
    w.db.apiKeys.get(one.at.actor.sessionId).subjectSuspendedAt = w.iso(
      w.clock.now,
    );
  },
  "a sign-in check that ran out": (w, one) => {
    // The key was checked again since; the link keeps to the check it was made with.
    w.clock.now += 10 * 60_000;
    const key = w.db.apiKeys.get(one.at.actor.sessionId);
    key.eligibilityCheckedAt = w.iso(w.clock.now);
  },
};
for (const [what, lose] of Object.entries(LOSSES)) {
  // Condition 6. Reverts: `opened` (getValid, authenticate, own) for the first half, and
  // `authenticate` and `own` in `receive` for the second.
  test(`condition 6: ${what} refuses the next part, and the one whose body is on its way`, async () => {
    const w = importWorld();
    const one = await linked(w);
    const first = await w.imports.openPart({ token: one.token, number: "3" });
    await first.receive(bytesOf(3));
    first.close();
    const under = await w.imports.openPart({ token: one.token, number: "1" });
    lose(w, one);
    await refusedWith(() => under.receive(bytesOf(1)), "not-found");
    under.close();
    await refusedWith(
      () => w.imports.openPart({ token: one.token, number: "1" }),
      "not-found",
    );
    assert.deepEqual(received(w, one), [3]);
  });
}

// Condition 6. Reverts: `groupIds: key.eligibilityGroupIds` (the groups of the request that made it).
test("condition 6: a group the key no longer has gives no right to the next part", async () => {
  const w = importWorld();
  w.role("bob", null);
  w.facts.grants[w.ids.team].push({
    principal: { tenantId: w.ids.T, type: "group", objectId: GROUP },
    role: "contributor",
  });
  const actor = w.withKey("bob", { groupIds: [GROUP] });
  const one = await linked(w, { actor });
  const first = await w.imports.openPart({ token: one.token, number: "3" });
  await first.receive(bytesOf(3));
  first.close();
  w.db.apiKeys.get(actor.sessionId).eligibilityGroupIds = [];
  await refusedWith(
    () => w.imports.openPart({ token: one.token, number: "1" }),
    "not-found",
  );
});

/** Each is taken away after the link was decided and before the part is stored. */
const BETWEEN = {
  "a revoked key": LOSSES["a revoked key"],
  "a lost folder right": LOSSES["a lost folder right"],
  "a directory group taken from the key": (w, one) => {
    w.db.apiKeys.get(one.at.actor.sessionId).eligibilityGroupIds = [];
  },
};
for (const [what, lose] of Object.entries(BETWEEN)) {
  // Condition 6. Reverts, in `receive`: `authenticate` and `personOf`; `own`; `personOf`.
  test(`condition 6: ${what} between opening and storing stores nothing`, async () => {
    const w = importWorld();
    const group = what.includes("group");
    if (group) {
      w.role("bob", null);
      w.facts.grants[w.ids.team].push({
        principal: { tenantId: w.ids.T, type: "group", objectId: GROUP },
        role: "contributor",
      });
    }
    const one = await linked(w, {
      actor: w.withKey("bob", { groupIds: group ? [GROUP] : [] }),
    });
    const part = await w.imports.openPart({ token: one.token, number: "1" });
    lose(w, one);
    await refusedWith(() => part.receive(bytesOf(1)), "not-found");
    part.close();
    assert.deepEqual(received(w, one), []);
  });
}

// Condition 6. Reverts: `...link.actor` (the times of the key's newer check in its place).
test("condition 6: a newer sign-in check of the key gives an old link no more time", async () => {
  const w = importWorld();
  const one = await linked(w);
  const under = await w.imports.openPart({ token: one.token, number: "1" });
  w.clock.now += 10 * 60_000;
  w.db.apiKeys.get(one.at.actor.sessionId).eligibilityCheckedAt = w.iso(
    w.clock.now,
  );
  // Only the check the link was made with has run out, not the link's own time.
  w.db.importLinks.get(one.importId).expiresAt = new Date(w.clock.now + 60_000);
  await refusedWith(() => under.receive(bytesOf(1)), "not-found");
  under.close();
  await refusedWith(
    () => w.imports.openPart({ token: one.token, number: "1" }),
    "not-found",
  );
  assert.deepEqual(received(w, one), []);
});

// Condition 6. Reverts: each of the two times in `expiresAt`.
test("condition 6: a link ends with the sign-in check of its key, 15 minutes at most", async () => {
  const w = importWorld();
  const now = w.clock.now;
  const long = await linked(w, {
    actor: w.withKey("bob", { lasts: 60 * 60_000 }),
  });
  assert.equal(long.link.expiresAt, w.iso(now + LINK_MS));
  const short = { ...w.withKey("dana"), writableUntil: now + 60_000 };
  assert.equal(
    (await linked(w, { actor: short })).link.expiresAt,
    w.iso(now + 60_000),
  );
  const ends = w.withKey("erin", { lasts: 2 * 60_000 });
  w.role("erin", "contributor");
  assert.equal(
    (await linked(w, { actor: ends })).link.expiresAt,
    w.iso(now + 2 * 60_000),
  );
  // A part does not prolong it.
  const part = await w.imports.openPart({ token: long.token, number: "3" });
  await part.receive(bytesOf(3));
  part.close();
  w.clock.now = now + LINK_MS;
  await refusedWith(
    () => w.imports.openPart({ token: long.token, number: "1" }),
    "not-found",
  );
});

// Condition 7. Reverts: `asLink`, the fixed text in routes/table-import-transfers.mjs.
test("condition 7: every link that takes nothing gets the same whole answer", async (t) => {
  const { w, ask } = await served(t, { limits: { runningPerPerson: 20 } });
  const answers = {};
  const look = async (what, token, number = 1) => {
    answers[what] = await ask(token, number);
  };
  const spoiled = async (what, spoil) => {
    const one = await linked(w);
    await spoil(one);
    await look(what, one.token);
  };
  await look("unknown", "T".repeat(43));
  await look("malformed", "short");
  await look("malformed letters", `${"T".repeat(42)}.`);
  await look("unknown with no number", "T".repeat(43), "x");
  await spoiled("replaced", ({ at }) => w.imports.uploadLink(at));
  await spoiled("stopped", ({ at }) => w.imports.stop(at));
  await spoiled("expired", ({ importId }) => {
    w.db.importLinks.get(importId).expiresAt = new Date(w.clock.now);
  });
  await spoiled("another workspace", ({ importId }) => {
    w.db.importLinks.get(importId).tenantId = randomUUID();
  });
  await spoiled("another person's import", ({ importId }) => {
    w.db.importLinks.get(importId).subjectId = w.ids.dana;
  });
  await spoiled("another person's key", ({ at }) => {
    w.db.apiKeys.get(at.actor.sessionId).subjectId = w.ids.dana;
  });
  await spoiled("at work", ({ importId }) => {
    w.db.imports.get(importId).state = "planning";
  });
  for (const [what, lose] of Object.entries(LOSSES).filter(
    ([name]) => !name.includes("ran out"),
  )) {
    const { now } = w.clock;
    await spoiled(what, (one) => lose(w, one));
    w.clock.now = now;
    w.role("bob", "contributor");
  }
  const { text, status } = answers.unknown;
  assert.equal(status, 404);
  assert.match(text, /This link is not valid or has expired/);
  for (const [what, answer] of Object.entries(answers))
    assert.equal(answer.text, text, what);
});

// Condition 8. Reverts: `stranger()` before the lookup, `take(limiter.admit(…))`, the limits.
test("condition 8: made-up links share one budget, and a working link keeps its own", async (t) => {
  const { w, put, ask } = await served(t, {
    linkLimiter: createRateLimiter({
      ...LINK_RATE,
      capacity: 5,
      clock: () => 0,
    }),
  });
  const one = await linked(w);
  for (let at = 0; at < 5; at += 1)
    assert.equal((await ask(`${at}`.repeat(43), 1)).status, 404);
  const reads = w.db.transactions;
  const flooded = await ask("Z".repeat(43), 1);
  assert.equal(flooded.status, 429);
  assert.match(flooded.head, /retry-after: [1-9]/);
  assert.equal(flooded.json.error, LINK_MESSAGES.limited);
  assert.equal(w.db.transactions, reads, "the database is not asked");
  assert.equal((await put(one.token, 3, bytesOf(3))).status, 200);
});

// Condition 8. Reverts: LINK_RATE's capacities; `close()` and its releases.
test("condition 8: 200 parts pass in one go, 4 at a time", async () => {
  const w = importWorld({
    linkLimiter: createRateLimiter({ ...LINK_RATE, clock: () => 0 }),
  });
  const { token } = await linked(w, { size: 200 * PART });
  const open = (number) =>
    w.imports.openPart({ token, number: String(number) });
  for (let number = 1; number <= 200; number += 1) (await open(number)).close();
  const held = [await open(1), await open(2), await open(3), await open(4)];
  const fifth = await refusedWith(() => open(5), "", 429);
  assert.deepEqual(fifth.upload.details, { retryAfterSeconds: 1 });
  for (const one of held) one.close();
  (await open(5)).close();
});

// Condition 8. Reverts: `stranger()` after a refused lookup.
test("condition 8: a link that worked once uses up the shared budget when it does no more", async () => {
  const w = importWorld({
    linkLimiter: createRateLimiter({
      ...LINK_RATE,
      capacity: 3,
      clock: () => 0,
    }),
  });
  const one = await linked(w);
  await w.imports.stop(one.at);
  const open = (token) => w.imports.openPart({ token, number: "1" });
  for (const token of [one.token, one.token, "A".repeat(43)])
    await refusedWith(() => open(token), "not-found");
  await refusedWith(() => open("B".repeat(43)), "", 429);
});

// Condition 8. Reverts: `limiter.authentication()`, and its release.
test("condition 8: four unknown links are looked up at a time", async () => {
  const w = importWorld();
  const open = (letter) =>
    w.imports.openPart({ token: letter.repeat(43), number: "1" });
  const all = await Promise.allSettled([..."ABCDE"].map(open));
  assert.deepEqual(
    all.map(({ reason }) => reason.upload?.status ?? reason.code),
    [...Array(4).fill("not-found"), 429],
  );
  await refusedWith(() => open("F"), "not-found");
});

// Condition 8. Reverts: `busy()` after a refused lookup; `looking?.()` before it.
test("condition 8: while the look-ups are all taken, a dead link gets what an unknown one gets", async () => {
  const w = importWorld();
  const dead = await linked(w);
  await w.imports.stop(dead.at);
  const good = await linked(w, { name: "dana" });
  const open = (token) => w.imports.openPart({ token, number: "1" });
  const unknown = [..."ABCD"].map((letter) => open(letter.repeat(43)));
  const all = await Promise.allSettled([
    ...unknown,
    ...["E".repeat(43), dead.token, good.token].map(open),
  ]);
  assert.deepEqual(
    all.slice(4, 6).map(({ reason }) => reason.upload),
    [all[4].reason.upload, all[4].reason.upload],
  );
  assert.equal(all[4].reason.upload.status, 429);
  all[6].value.close();
  // A working link holds no place: with four of them open at once an unknown one is looked up.
  const four = [1, 2, 3].map((number) =>
    w.imports.openPart({ token: good.token, number: String(number) }),
  );
  four.push(open(good.token));
  await refusedWith(() => open("F".repeat(43)), "not-found");
  for (const part of await Promise.all(four)) part.close();
  await refusedWith(() => open(dead.token), "not-found");
});

// Condition 8. Reverts: `maxInFlight`, `limiter.person`, `limiter.process`, one by one.
test("condition 8: a link, a person and the server each have their own number at a time", async () => {
  for (const [most, over] of [
    [4, { maxInFlightPerPerson: 99 }],
    [4, { maxInFlight: 99 }],
    [32, { maxInFlight: 99, maxInFlightPerPerson: 99 }],
  ]) {
    const w = importWorld({
      linkLimiter: createRateLimiter({
        ...LINK_RATE,
        ...over,
        clock: () => 0,
      }),
    });
    const { token } = await linked(w, { size: 40 * PART });
    const open = (number) =>
      w.imports.openPart({ token, number: String(number) });
    const held = [];
    for (let number = 1; number <= most; number += 1)
      held.push(await open(number));
    await refusedWith(() => open(most + 1), "", 429);
    for (const one of held) one.close();
    (await open(most + 1)).close();
  }
});

// Condition 8. Reverts: the `catch` around the first transaction (slots of a refused part).
test("condition 8: refused parts hold nothing back", async () => {
  const w = importWorld();
  const one = await linked(w);
  for (let time = 0; time < 9; time += 1)
    await refusedWith(
      () => w.imports.openPart({ token: one.token, number: "4" }),
      "",
      413,
    );
  (await w.imports.openPart({ token: one.token, number: "1" })).close();
});

// Condition 10. Reverts: `otherBytes` in `receive`; the comparison in `storePart`.
test("condition 10: a stranger's part is never overwritten; the author is told to start again and can", async (t) => {
  const { w, put } = await served(t);
  const one = await linked(w);
  assert.equal((await put(one.token, 1, bytesOf(1, 9))).status, 200);
  const fresh = tokenOf(await w.imports.uploadLink(one.at));
  const told = await put(fresh, 1, bytesOf(1));
  assert.equal(told.status, 409);
  assert.equal(told.json.code, "conflict");
  assert.equal(told.json.error, LINK_MESSAGES.otherBytes);
  assert.match(told.json.error, /stop the import and start it again/);
  assert.ok(bytesOf(1, 9).equals(w.db.parts.get(one.importId).get(1).bytes));
  await w.imports.stop(one.at);
  const again = await linked(w, { actor: one.at.actor });
  assert.deepEqual(again.link.missing, [1, 2, 3]);
  assert.equal((await put(again.token, 1, bytesOf(1))).status, 200);
});

// Condition 11. Reverts: in table-import-services.mjs `tableImportLinks.end` in finish and in stop.
test("condition 11: finishing, stopping and expiry of the import end its link", async () => {
  const w = importWorld({ limits: { runningPerPerson: 9 } });
  const refused = (one) =>
    refusedWith(
      () => w.imports.openPart({ token: one.token, number: "1" }),
      "not-found",
    );
  const done = await linked(w, { size: 10 });
  const part = await w.imports.openPart({ token: done.token, number: "1" });
  await part.receive(bytesOf(3));
  part.close();
  await w.imports.finish(done.at);
  assert.equal(w.db.importLinks.has(done.importId), false);
  await refused(done);
  const stopped = await linked(w);
  // At once, not with the clean-up, which cannot delete this import.
  w.db.stuck.add(stopped.importId);
  await w.imports.stop(stopped.at);
  assert.equal(w.db.importLinks.has(stopped.importId), false);
  await refused(stopped);
  const over = await linked(w);
  w.db.imports.get(over.importId).expiresAt = w.iso(w.clock.now);
  await refused(over);
});

// Condition 11. Reverts: `since` in uploadLink (the SQL: the integration test).
test("condition 11: a new link removes those older than 15 minutes", async () => {
  const w = importWorld({ limits: { runningPerPerson: 9 } });
  const old = await linked(w);
  w.clock.now += LINK_MS - 1;
  const younger = await linked(w);
  assert.ok(w.db.importLinks.has(old.importId));
  w.clock.now += 1;
  await linked(w);
  assert.equal(w.db.importLinks.has(old.importId), false);
  assert.ok(w.db.importLinks.has(younger.importId));
});

// Condition 12. Reverts: the lock (`own(…, true)`) and the second `find` in `receive`.
test("condition 12: a part that waited for a fresh link, a stop or a finish stores nothing", async () => {
  const w = importWorld({ limits: { runningPerPerson: 9 } });
  const meanwhile = {
    "a fresh link": ({ importId }) => {
      w.db.importLinks.get(importId).tokenHash = sha256("another");
    },
    "a stop": ({ importId }) => {
      w.db.importLinks.delete(importId);
      w.db.imports.get(importId).expiresAt = w.iso(0);
    },
    "a finish": ({ importId }) => {
      w.db.importLinks.delete(importId);
      w.db.imports.get(importId).state = "planning";
    },
  };
  for (const [what, change] of Object.entries(meanwhile)) {
    const one = await linked(w);
    const part = await w.imports.openPart({ token: one.token, number: "1" });
    let waited = false;
    w.db.beforeLock = () => {
      waited = true;
      change(one);
    };
    await refusedWith(() => part.receive(bytesOf(1)), "not-found");
    part.close();
    assert.ok(waited, what);
    assert.deepEqual(received(w, one), [], what);
  }
});

// Condition 12. Reverts: `partHash` in `storePart` (table-import-services.mjs).
test("condition 12: of two requests for one part one stores it; the other is a repeat or refused", async (t) => {
  const { w, put } = await served(t);
  const one = await linked(w);
  const same = await Promise.all([
    put(one.token, 1, bytesOf(1)),
    put(one.token, 1, bytesOf(1)),
  ]);
  assert.deepEqual(
    same.map(({ status }) => status),
    [200, 200],
  );
  assert.deepEqual(same.map(({ json }) => json.replayed).sort(), [false, true]);
  const other = await Promise.all([
    put(one.token, 2, bytesOf(2)),
    put(one.token, 2, bytesOf(2, 1)),
  ]);
  assert.deepEqual(other.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(w.db.imports.get(one.importId).receivedBytes, 2 * PART);
});
