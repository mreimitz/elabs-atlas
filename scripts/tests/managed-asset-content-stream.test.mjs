import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { assetRoutes } from "../../server/managed/routes/assets.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

// DG-151: the image content route streams the service's `body` and frees the
// person's read slot when the response ends or the client goes away. The
// PostgreSQL suite (scripts/integration/managed-document-assets.test.mjs)
// reads the same route through the real app.

const SESSION = "S".repeat(43);
const actor = Object.freeze({ id: randomUUID(), sessionId: randomUUID() });
const HASH = `sha256:${"a".repeat(64)}`;
const PATH = `/api/v1/assets/${randomUUID()}/content`;

const identity = {
  authenticate: async ({ sessionToken }) => {
    assert.equal(sessionToken, SESSION);
    return actor;
  },
};

/** A fake content service over `parts`, recording reads and releases. */
function fakeAssets(parts, { hold } = {}) {
  const state = { yielded: 0, released: 0, finished: false, signal: null };
  const byteLength = parts.reduce((sum, part) => sum + part.length, 0);
  state.assets = {
    async content({ signal }) {
      state.signal = signal;
      async function* body() {
        try {
          for (const part of parts) {
            if (hold && state.yielded === 1) await hold;
            state.yielded++;
            yield part;
          }
          state.finished = true;
        } finally {
          state.released++;
        }
      }
      return {
        contentType: "image/png",
        contentHash: HASH,
        byteLength,
        body: body(),
        release: () => state.released++,
      };
    },
  };
  return state;
}

async function running(t, dependencies) {
  const match = compileRoutes([assetRoutes]);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const route = match(requestPath(req.url), req.method);
    if (!route) return failure(req, res, 404, "not-found", "No.", requestId);
    try {
      await route.handler({ req, res, requestId, dependencies });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      failure(req, res, mapped.status, mapped.code, mapped.message, requestId);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

const headers = { cookie: `__Host-atlas_session=${SESSION}` };

test("DG-151: an image read streams every chunk and frees its slot", async (t) => {
  const parts = [Buffer.from("abc"), Buffer.from("defg"), Buffer.from("h")];
  const state = fakeAssets(parts);
  const port = await running(t, { identity, assets: state.assets });
  const response = await new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path: PATH, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ res, body: Buffer.concat(chunks).toString() }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(response.res.statusCode, 200);
  assert.equal(response.res.headers["content-type"], "image/png");
  assert.equal(response.res.headers["content-length"], "8");
  assert.equal(response.body, "abcdefgh");
  assert.ok(state.finished);
  assert.ok(state.released >= 1, "the slot is released");
  assert.ok(state.signal instanceof AbortSignal);
});

test("DG-151: a client that goes away mid-image stops the reads and frees the slot", async (t) => {
  let resume;
  const hold = new Promise((resolve) => (resume = resolve));
  const parts = [Buffer.alloc(16, 1), Buffer.alloc(16, 2), Buffer.alloc(16, 3)];
  const state = fakeAssets(parts, { hold });
  const port = await running(t, { identity, assets: state.assets });
  await new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path: PATH, headers, agent: false },
      (res) => {
        res.once("data", () => req.destroy());
        res.on("error", () => {});
      },
    );
    req.on("error", () => {});
    req.on("close", resolve);
    setTimeout(() => reject(new Error("no response")), 5000).unref();
    req.end();
  });
  // Wait until the server has seen the client go away.
  for (let i = 0; i < 100 && !state.signal?.aborted; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(state.signal?.aborted, "the read's signal aborts");
  assert.ok(state.released >= 1, "the slot is released before the body ends");
  resume();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(state.yielded < parts.length, "no chunk is read for nobody");
  assert.equal(state.finished, false);
});

test("DG-151: a read the limit cannot place is 429 capacity-exceeded", async (t) => {
  const assets = {
    async content() {
      throw new StoreError("capacity-exceeded");
    },
  };
  const port = await running(t, { identity, assets });
  const status = await new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path: PATH, headers, agent: false },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(status, 429);
});
