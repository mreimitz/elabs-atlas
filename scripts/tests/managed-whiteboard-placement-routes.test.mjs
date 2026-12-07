/**
 * DG-537: GET /api/v1/documents/{documentId}/placements as an HTTP route: the service's answer
 * unchanged, not-found for a board the caller may not read, and no query keys. The states
 * themselves are proved against PostgreSQL in
 * scripts/integration/managed-whiteboard-placement.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const BOARD = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const actor = { id: "caller" };

async function get(path, { whiteboards, cookie = true } = {}) {
  const route = managedRoute(path.split("?")[0], "GET");
  assert.ok(route, path);
  const sent = { headers: {} };
  const res = {
    setHeader: (name, value) => (sent.headers[name.toLowerCase()] = value),
    getHeader: (name) => sent.headers[name.toLowerCase()],
    writeHead(status, headers = {}) {
      sent.status = status;
      for (const [name, value] of Object.entries(headers))
        sent.headers[name.toLowerCase()] = value;
      return res;
    },
    end: (body) => (sent.body = body?.toString()),
  };
  try {
    await route.handler({
      req: {
        url: path,
        method: "GET",
        headers: {},
        headersDistinct: cookie ? { cookie: ["__Host-atlas_session=s"] } : {},
      },
      res,
      params: route.params,
      requestId: "r",
      dependencies: {
        identity: { authenticate: async () => actor },
        whiteboards,
      },
    });
  } catch (error) {
    return { status: publicError(error).status, code: publicError(error).code };
  }
  return { status: sent.status, body: JSON.parse(sent.body) };
}

test("the placements route answers the service's states for the caller, and refuses like a document read", async () => {
  const answer = {
    revisionId: BOARD,
    placements: [{ id: "p1", access: "restricted" }],
  };
  const calls = [];
  const whiteboards = {
    async placements(args) {
      calls.push(args);
      return answer;
    },
  };
  const path = `/api/v1/documents/${BOARD}/placements`;
  assert.deepEqual(await get(path, { whiteboards }), {
    status: 200,
    body: answer,
  });
  assert.deepEqual(calls, [{ actor, documentId: BOARD }]);
  assert.equal((await get(`${path}?asset=1`, { whiteboards })).status, 400);
  assert.equal(
    (await get("/api/v1/documents/nope/placements", { whiteboards })).status,
    400,
  );
  assert.equal((await get(path, { whiteboards, cookie: false })).status, 401);
  assert.equal((await get(path, {})).status, 503);
  assert.equal(calls.length, 1);
  for (const [code, status] of [
    ["not-found", 404],
    ["capacity-exceeded", 429],
  ])
    assert.equal(
      (
        await get(path, {
          whiteboards: {
            placements: async () => Promise.reject(new StoreError(code)),
          },
        })
      ).status,
      status,
      code,
    );
});
