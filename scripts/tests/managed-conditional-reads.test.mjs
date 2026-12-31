/**
 * DG-338 deliverable A (conditional reads, owner decision 2026-11-12, "safe version"): the
 * revision, revision snapshot, published document, publication snapshot and proposal snapshot
 * reads carry the strong ETag of their exact JSON body and answer 304 with no body when
 * If-None-Match names it. The full permission check still runs on every request:
 *
 * - a 304 is answered only after the service authorized the reader and built their body;
 * - a reader without access gets the same refusal with or without any tag, never a 304;
 * - two readers who see different parts get different tags, and one reader's tag never
 *   answers 304 for another whose body differs;
 * - a changed body answers 200 under a new tag; Cache-Control stays no-store.
 * - snapshot tokens are fresh in every answer, so the tag numbers them by first appearance:
 *   an unchanged body behind new tokens is still 304.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  failure,
  initializeResponse,
  requestPath,
} from "../../server/managed/http.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { compileRoutes } from "../../server/managed/routes/table.mjs";
import { documentRoutes } from "../../server/managed/routes/documents.mjs";
import { historyRoutes } from "../../server/managed/routes/history.mjs";
import { proposalRoutes } from "../../server/managed/routes/proposals.mjs";

const session = (letter) => letter.repeat(43);
const actorOf = (name) =>
  Object.freeze({
    id: randomUUID(),
    name,
    tenantId: randomUUID(),
    sessionId: randomUUID(),
    sessionVersion: "1",
    identityVersion: "1",
    expiresAt: Date.now() + 600000,
    writableUntil: Date.now() + 600000,
  });
/** Ann sees every part, Ben one part only, Cy nothing (every read refused). */
const people = new Map([
  [session("A"), actorOf("ann")],
  [session("B"), actorOf("ben")],
  [session("C"), actorOf("cy")],
]);
const documentId = randomUUID();
const revisionId = randomUUID();
const publicationId = randomUUID();
const proposalId = randomUUID();
const partId = randomUUID();

const ROUTES = [
  {
    name: "getRevision",
    path: `/api/v1/documents/${documentId}/revisions/${revisionId}`,
    args: { documentId, revisionId },
  },
  {
    name: "revisionSnapshot",
    path: `/api/v1/documents/${documentId}/revisions/${revisionId}/snapshot`,
    args: { documentId, revisionId, partial: true },
  },
  {
    name: "getPublishedDocument",
    path: `/api/v1/documents/${documentId}/published`,
    args: { documentId, convertCharts: true },
  },
  {
    name: "getPublicationSnapshot",
    path: `/api/v1/publications/${publicationId}/snapshot`,
    args: { publicationId, convertCharts: true },
  },
  {
    name: "getProposalSnapshot",
    path: `/api/v1/proposals/${proposalId}/snapshot`,
    args: { proposalId, convertCharts: true },
  },
];

/** The body `name` builds for `actor`: Ben's part is unavailable to him; Cy is refused. */
function bodyFor(state, name, actor) {
  if (actor.name === "cy") throw new StoreError("not-found");
  const part =
    actor.name === "ann"
      ? { reference: "part", documentId: partId }
      : { reference: "part", unavailable: true };
  // A fresh opaque snapshot token in every answer, as the snapshot assembly writes them.
  const token = `snapshot:${randomBytes(24).toString("base64url")}`;
  return {
    route: name,
    root: { snapshotId: token },
    closure: { snapshotIds: [token] },
    text: `version ${state.version}`,
    // The author's display name: part of the revision body, so of its tag.
    author: { displayName: state.author },
    components: [part],
  };
}

function dependenciesFor(state) {
  const serve = (name) => async (input) => {
    state.calls.push({ name, ...input });
    return bodyFor(state, name, input.actor);
  };
  /** An adapter whose every method exists (the route checks them); only `names` answer. */
  const adapter = (names) =>
    new Proxy(
      {},
      {
        get: (_, key) =>
          typeof key === "string" && Object.hasOwn(names, key)
            ? names[key]
            : async () => assert.fail(`unexpected ${String(key)}`),
      },
    );
  return {
    identity: {
      authenticate: async ({ sessionToken }) => {
        state.calls.push({ name: "authenticate" });
        const actor = people.get(sessionToken);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    },
    reads: { getRevision: serve("getRevision") },
    history: adapter({ revisionSnapshot: serve("revisionSnapshot") }),
    proposals: adapter({
      getPublishedDocument: serve("getPublishedDocument"),
      getPublicationSnapshot: serve("getPublicationSnapshot"),
      // The adapter's proposal snapshot still returns the proposal ETag beside the value;
      // the route no longer sends it.
      getProposalSnapshot: async (input) => ({
        value: await serve("getProposalSnapshot")(input),
        etag: `"${"e".repeat(43)}"`,
      }),
    }),
  };
}

async function running(t, state) {
  const match = compileRoutes([documentRoutes, historyRoutes, proposalRoutes]);
  const dependencies = dependenciesFor(state);
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    const fail = (status, code, message) =>
      failure(req, res, status, code, message, requestId);
    const path = requestPath(req.url);
    const route = path === null ? null : match(path, req.method);
    if (!route) return fail(404, "not-found", "Not found.");
    try {
      await route.handler({
        req,
        res,
        requestId,
        params: route.params,
        dependencies,
      });
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const mapped = publicError(error);
      fail(mapped.status, mapped.code, mapped.message);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

function call(port, path, headers) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method: "GET", headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            raw,
            json: raw.length ? JSON.parse(raw.toString()) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}
const as = (letter, tag) => ({
  Cookie: `__Host-atlas_session=${session(letter)}`,
  ...(tag === undefined ? {} : { "If-None-Match": tag }),
});
/** The tag of a raw body: its bytes, each snapshot token numbered by first appearance. */
const tagOf = (raw) => {
  const order = new Map();
  const text = raw.toString().replace(/"snapshot:[A-Za-z0-9_-]+"/g, (token) => {
    if (!order.has(token)) order.set(token, order.size);
    return `"snapshot:#${order.get(token)}"`;
  });
  return `"${createHash("sha256").update(text).digest("hex")}"`;
};
/** The body without its per-answer snapshot tokens. */
const withoutTokens = ({ root, closure, ...rest }) => rest;
/** The refusal without its per-request id. */
const refusal = (response) => {
  assert.ok(response.json, "a refusal has a body");
  const { requestId, ...rest } = response.json;
  assert.equal(typeof requestId, "string");
  return {
    status: response.status,
    etag: response.headers.etag,
    body: rest,
  };
};

for (const route of ROUTES)
  test(`DG-338: ${route.name} answers 304 only for the tag of the body this reader may see`, async (t) => {
    const state = { calls: [], version: 1, author: "Ann Author" };
    const port = await running(t, state);
    const servedFor = (actor) =>
      state.calls.filter(
        (entry) => entry.name === route.name && entry.actor === actor,
      ).length;
    const ann = people.get(session("A"));

    // 200 with the strong tag of its exact body; no-store stays.
    const first = await call(port, route.path, as("A"));
    assert.equal(first.status, 200, first.raw.toString());
    assert.equal(first.headers.etag, tagOf(first.raw));
    assert.match(first.headers.etag, /^"[a-f0-9]{64}"$/);
    assert.equal(first.headers["cache-control"], "no-store");
    assert.deepEqual(
      withoutTokens(first.json),
      withoutTokens(bodyFor(state, route.name, ann)),
    );
    assert.equal(first.json.closure.snapshotIds[0], first.json.root.snapshotId);
    const call0 = state.calls.find((entry) => entry.name === route.name);
    assert.deepEqual(call0, { name: route.name, actor: ann, ...route.args });
    const tag = first.headers.etag;

    // The same tag: 304, no body, the same tag, and the service still ran (authorization).
    const before = servedFor(ann);
    const same = await call(port, route.path, as("A", tag));
    assert.equal(same.status, 304);
    assert.equal(same.raw.length, 0);
    assert.equal(same.headers.etag, tag);
    assert.equal(same.headers["cache-control"], "no-store");
    assert.equal(same.headers["content-type"], undefined);
    assert.equal(
      servedFor(ann),
      before + 1,
      "a 304 still authorizes and reads",
    );

    // Another or a weak tag: the full body.
    for (const other of ['"other"', `W/${tag}`, `${tag}, "other"`, "*"]) {
      const full = await call(port, route.path, as("A", other));
      assert.equal(full.status, 200, other);
      assert.equal(full.headers.etag, tag, other);
    }

    // Ben sees fewer parts: another body, another tag; Ann's tag is no 304 for him.
    const ben = await call(port, route.path, as("B"));
    assert.equal(ben.status, 200);
    assert.notDeepEqual(withoutTokens(ben.json), withoutTokens(first.json));
    assert.notEqual(ben.headers.etag, tag);
    const benWithAnnsTag = await call(port, route.path, as("B", tag));
    assert.equal(benWithAnnsTag.status, 200);
    assert.deepEqual(
      withoutTokens(benWithAnnsTag.json),
      withoutTokens(ben.json),
    );
    assert.equal(
      (await call(port, route.path, as("B", ben.headers.etag))).status,
      304,
    );

    // Cy may not read it: the same refusal with or without any tag, never 304.
    const plain = refusal(await call(port, route.path, as("C")));
    assert.equal(plain.status, 404);
    assert.equal(plain.etag, undefined);
    for (const sent of [tag, ben.headers.etag, "*"])
      assert.deepEqual(
        refusal(await call(port, route.path, as("C", sent))),
        plain,
      );

    // No session or an ended one: 401 whatever the tag.
    for (const headers of [{ "If-None-Match": tag }, as("Z", tag)])
      assert.equal((await call(port, route.path, headers)).status, 401);

    // A changed body (here the author's display name): 200 under a new tag.
    state.author = "Ann Renamed";
    const renamed = await call(port, route.path, as("A", tag));
    assert.equal(renamed.status, 200);
    assert.notEqual(renamed.headers.etag, tag);
    assert.equal(renamed.headers.etag, tagOf(renamed.raw));
  });
