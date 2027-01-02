// Fork report 2026-11-25: a file import whose conversion ran longer than the server's 15 s idle
// limit lost the browser's connection ("socket hang up", an error in the browser) while the
// server went on and saved the draft, so the owner imported again and got a duplicate. A route
// that waits on a slow service with nothing sent (the file import's conversion, the story PDF's
// and the thumbnail's render) raises its own socket's idle limit to cover that service's
// deadline, and puts it back once it has answered. The server's idle limit is shrunk here
// (`idleTimeoutMs`) so the service answers after it without waiting 15 s.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Agent, request } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { holdForService } from "../../server/managed/http.mjs";
import { FILE_IMPORT_WAIT_MS } from "../../server/managed/routes/file-imports.mjs";
import { TABLE_ROWS_WAIT_MS } from "../../server/managed/routes/table-rows.mjs";
import { STORY_RENDER_WAIT_MS } from "../../server/managed/routes/story-exports.mjs";
import {
  CONVERT_SERVICE_TRANSFER_MARGIN_MS,
  DEFAULT_CONVERT_DEADLINE_MS,
} from "../../server/managed/convert-service-client.mjs";
import { DEFAULT_RENDER_DEADLINE_MS } from "../../server/managed/render-jobs.mjs";
import { RENDER_SERVICE_TRANSFER_MARGIN_MS } from "../../server/managed/render-service-client.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const IDLE_MS = 150;
const SLOW_MS = 600;
const actor = Object.freeze({ id: randomUUID() });
const later = (ms, value) =>
  new Promise((resolve) => setTimeout(() => resolve(value), ms));

const identity = {
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  assertUnsafe: async () => true,
  authenticate: async () => actor,
};

/** A managed server with a shrunk idle limit; `sockets` are its accepted connections. */
async function running(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-slow-service-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
    idleTimeoutMs: IDLE_MS,
  });
  const sockets = [];
  server.on("connection", (socket) => sockets.push(socket));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { port: server.address().port, sockets };
}

/** One request over `agent`; answers `{ status, body }` or rejects (a cut socket). */
function send(port, agent, { method, path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        agent,
        headers: {
          Cookie: `__Host-atlas_session=${SESSION}`,
          Origin: ORIGIN,
          "X-CSRF-Token": CSRF,
          ...(body === undefined
            ? {}
            : { "Content-Length": Buffer.byteLength(body) }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks) }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function multipart(fileName, bytes) {
  const boundary = "atlas-slow-service";
  return {
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/pdf\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

/**
 * The idle limit left on the connection that answered last, once its response has finished:
 * never the raised one (Node then applies the server's own idle or keep-alive limit).
 */
async function assertLimitPutBack(sockets, raised) {
  await later(20);
  const socket = sockets.at(-1);
  assert.equal(socket.destroyed, false, "the keep-alive connection stays open");
  assert.notEqual(socket.timeout, raised);
  assert.ok(
    socket.timeout > 0 && socket.timeout < 10_000,
    String(socket.timeout),
  );
}

test("the waits cover each service's own cut", () => {
  // Rows: past the 15 s idle limit, under the minute a client waits by default.
  assert.ok(TABLE_ROWS_WAIT_MS > 15_000 && TABLE_ROWS_WAIT_MS < 60_000);
  assert.ok(
    FILE_IMPORT_WAIT_MS >
      DEFAULT_CONVERT_DEADLINE_MS + CONVERT_SERVICE_TRANSFER_MARGIN_MS,
  );
  assert.ok(
    STORY_RENDER_WAIT_MS >
      DEFAULT_RENDER_DEADLINE_MS + RENDER_SERVICE_TRANSFER_MARGIN_MS,
  );
});

test("a file import whose conversion outlasts the idle limit is answered 201, and only once", async (t) => {
  let imported = 0;
  const { port } = await running(t, {
    identity,
    fileImports: {
      authorize: async () => {},
      importFile: async ({ fileName }) => {
        imported++;
        return later(SLOW_MS, { id: randomUUID(), title: fileName });
      },
    },
  });
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const form = multipart("long.pdf", Buffer.from("%PDF-1.7\n%%EOF\n"));
  const answer = await send(port, agent, {
    method: "POST",
    path: `/api/v1/folders/${randomUUID()}/file-imports`,
    ...form,
  });
  assert.equal(answer.status, 201, answer.body.toString());
  assert.equal(JSON.parse(answer.body).title, "long.pdf");
  // Exactly one import: the browser saw the answer, so it has no reason to send the file again.
  assert.equal(imported, 1);
});

test("a story PDF and a thumbnail whose render outlasts the idle limit are answered, and the thumbnail's keep-alive socket loses the raised limit", async (t) => {
  const pdf = Buffer.from("%PDF-1.7\n%%EOF\n");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const { port, sockets } = await running(t, {
    identity,
    storyExports: {
      configured: true,
      pdf: () =>
        later(SLOW_MS, {
          pdf,
          filename: "story.pdf",
          record: { id: randomUUID() },
        }),
      thumbnail: () => later(SLOW_MS, { png }),
    },
  });
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const storyId = randomUUID();
  const printed = await send(port, agent, {
    method: "POST",
    path: `/api/v1/stories/${storyId}/pdf`,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acknowledgeUngoverned: true }),
  });
  assert.equal(printed.status, 200, printed.body.toString());
  assert.deepEqual(printed.body, pdf);
  const thumbnail = await send(port, agent, {
    method: "GET",
    path: `/api/v1/stories/${storyId}/thumbnail?scene=s-open`,
  });
  assert.equal(thumbnail.status, 200, thumbnail.body.toString());
  assert.deepEqual(thumbnail.body, png);
  await assertLimitPutBack(sockets, STORY_RENDER_WAIT_MS);
});

test("a slow rows list and rows query are answered 200 past the idle limit with the limit held at TABLE_ROWS_WAIT_MS, then put back", async (t) => {
  const seen = [];
  const holder = { sockets: [] };
  const answer = async (name) => {
    seen.push([name, holder.sockets.at(-1).timeout]);
    await later(SLOW_MS);
    return { rows: [], nextCursor: null };
  };
  const refused = async () => {
    throw new Error("not under test");
  };
  const { port, sockets } = await running(t, {
    identity,
    tableRows: {
      list: () => answer("list"),
      query: () => answer("query"),
      findRows: refused,
      add: refused,
      change: refused,
      remove: refused,
      people: refused,
      offers: refused,
      linkedFrom: refused,
      linkGaps: refused,
      dismissOffer: refused,
      hiddenColumns: refused,
      rowsRight: refused,
    },
  });
  holder.sockets = sockets;
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const tableId = randomUUID();
  const listed = await send(port, agent, {
    method: "GET",
    path: `/api/v1/tables/${tableId}/rows`,
  });
  assert.equal(listed.status, 200, listed.body.toString());
  await assertLimitPutBack(sockets, TABLE_ROWS_WAIT_MS);
  const queried = await send(port, agent, {
    method: "POST",
    path: `/api/v1/tables/${tableId}/rows/query`,
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(queried.status, 200, queried.body.toString());
  assert.deepEqual(seen, [
    ["list", TABLE_ROWS_WAIT_MS],
    ["query", TABLE_ROWS_WAIT_MS],
  ]);
  // A request with a body closes its connection (app.mjs), so the query's raised limit never
  // outlives it; the list above is the keep-alive proof of the put-back.
  await later(20);
  assert.equal(sockets.at(-1).destroyed, true);
});

test("the raised limit leaves alone a socket with no limit, a longer one, or one changed meanwhile", async () => {
  const socket = (timeout) => ({
    timeout,
    destroyed: false,
    setTimeout(ms) {
      this.timeout = ms;
    },
  });
  const response = () => {
    const listeners = {};
    return {
      once: (name, fn) => (listeners[name] = fn),
      emit: (name) => listeners[name]?.(),
    };
  };
  const unlimited = socket(0);
  holdForService({ socket: unlimited }, response(), 1000);
  assert.equal(unlimited.timeout, 0);
  const longer = socket(5000);
  holdForService({ socket: longer }, response(), 1000);
  assert.equal(longer.timeout, 5000);
  const changed = socket(100);
  const res = response();
  holdForService({ socket: changed }, res, 1000);
  assert.equal(changed.timeout, 1000);
  changed.setTimeout(250);
  res.emit("finish");
  assert.equal(changed.timeout, 250);
  const plain = socket(100);
  const done = response();
  holdForService({ socket: plain }, done, 1000);
  done.emit("close");
  assert.equal(plain.timeout, 100);
});
