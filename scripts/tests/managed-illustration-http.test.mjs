import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { Worker } from "node:worker_threads";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { mcpAdapter, mcpRoutes } from "../../server/managed/routes/mcp.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { createIllustrationBuildServices } from "../../server/managed/illustration-build-services.mjs";
import { recheckApiKey } from "../../server/managed/service-context.mjs";
import { buildIllustration } from "../../src/illustration/authoring/index.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const secret = `atlas_${"k".repeat(64)}`;
const input = {
  schemaVersion: "atlas-illustration-build/1",
  toolkitVersion: "1.0.0",
  themeProfile: "atlas-legacy/1",
  title: "Processor",
  source: "hosted-builder",
  parts: [{ id: "cpu", recipe: "processor", version: 1, at: [0, 0, 0] }],
};
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail("condition did not settle within 1s");
}
async function fixture(t) {
  const now = Date.now();
  const actor = {
    id: id(1),
    tenantId: id(2),
    objectId: id(3),
    sessionId: id(4),
    sessionVersion: "1",
    identityVersion: "1",
    credential: "api-key",
    verifiedAt: now - 1,
    expiresAt: now + 60000,
    writableUntil: now + 60000,
    eligible: true,
    complete: true,
    groupIds: [],
  };
  let revoked = false,
    reads = 0,
    writes = 0;
  const tx = {
    canWrite() {
      return false;
    },
    write() {
      throw Object.assign(Error(), { code: "read-only-transaction" });
    },
    apiKeys: {
      getValid: async () => {
        reads++;
        return revoked
          ? null
          : {
              id: actor.sessionId,
              version: "1",
              subjectId: actor.id,
              tenantId: actor.tenantId,
              createdAt: new Date(now - 1000).toISOString(),
              expiresAt: null,
              eligibilityIdentityVersion: "1",
              eligibilityCheckedAt: new Date(now).toISOString(),
            };
      },
    },
    subjects: { get: async () => actor },
  };
  const authorize = async ({ actor }) => recheckApiKey(tx, actor);
  let worker,
    allocations = 0;
  const service = createIllustrationBuildServices({
    authorize,
    workerFactory: () => {
      allocations++;
      worker = new Worker(
        new URL(
          'data:text/javascript,import {parentPort} from "node:worker_threads";parentPort.once("message", result=>parentPort.postMessage({result}));',
        ),
      );
      return worker;
    },
  });
  // Unrelated domain adapters are tripwires; the real HTTP/protocol/tool/worker
  // path must never call a document write. Credential rows are in-memory here.
  const groups = {
    reads:
      "listFolders getFolder listDocuments getDocument listRevisions getRevision",
    writes:
      "createFolder setFolderGrants listFolderGrants getAssetGrants setAssetGrants unreadableParts deleteFolder renameFolder renameDocument createDocument saveRevision",
    history: "compareRevisions revisionSnapshot restoreRevision",
    deletions: "softDelete getDeleted listDeleted restoreDeleted",
    personal: "personal listShared",
    proposals:
      "listProposals submitProposal getProposal decideProposal approveProposal getReview listPublications getPublishedDocument getPublicationSnapshot listLibrary",
    moves: "previewMove commitMove",
  };
  const adapters = Object.fromEntries(
    Object.entries(groups).map(([group, names]) => [
      group,
      {
        tenantId: actor.tenantId,
        pagination: { begin() {}, page() {} },
        ...Object.fromEntries(
          names.split(" ").map((name) => [
            name,
            async () => {
              if (group === "writes") writes++;
              throw Error(`Unexpected ${name}`);
            },
          ]),
        ),
      },
    ]),
  );
  const mcp = mcpAdapter({
    ...adapters,
    illustrationBuild: service,
    authenticateBearer: async (token) => {
      assert.equal(token, secret);
      await authorize({ actor });
      return actor;
    },
  });
  const server = createServer((req, res) =>
    mcpRoutes[0].handler({
      req,
      res,
      requestId: initializeResponse(req, res),
      dependencies: { mcp },
      logger: () => {},
    }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    service.dispose();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  function call() {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "illustration_build", arguments: { input } },
    });
    let req;
    const response = new Promise((resolve, reject) => {
      req = request(
        {
          hostname: "127.0.0.1",
          port: server.address().port,
          path: "/mcp",
          method: "POST",
          agent: false,
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
          },
        },
        (res) => {
          let text = "";
          res.on("data", (d) => (text += d));
          res.on("end", () =>
            resolve({ status: res.statusCode, text, json: JSON.parse(text) }),
          );
        },
      );
      req.on("error", reject);
      req.end(body);
    });
    return { req, response };
  }
  return {
    call,
    service,
    actor,
    worker: () => worker,
    allocations: () => allocations,
    revoke: () => {
      revoked = true;
    },
    reads: () => reads,
    writes: () => writes,
  };
}
test(
  "authenticated HTTP disconnect terminates held real worker and releases person slot before timeout",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const first = f.call();
    const disconnected = assert.rejects(first.response);
    await until(() => f.allocations() === 1);
    const worker = f.worker();
    const exit = once(worker, "exit");
    const start = Date.now();
    first.req.destroy();
    await disconnected;
    await Promise.race([
      exit,
      delay(1200).then(() =>
        assert.fail("disconnect did not terminate before timeout"),
      ),
    ]);
    assert.equal(worker.threadId, -1);
    assert.ok(Date.now() - start < 1200);
    // Termination resolves before capacity is released in the service's finally.
    await delay(10);
    const second = f.call();
    await until(() => f.allocations() === 2);
    f.worker().postMessage(buildIllustration(input));
    const response = await second.response;
    assert.equal(response.status, 200);
    assert.equal(response.json.result.isError, undefined);
    assert.ok(response.text.includes("<svg"));
    assert.equal(f.writes(), 0);
  },
);
test(
  "credential revoked while HTTP worker is held discards SVG at the real credential recheck",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const pending = f.call();
    await until(() => f.allocations() === 1);
    f.revoke();
    f.worker().postMessage(buildIllustration(input));
    const response = await pending.response;
    assert.equal(response.status, 200);
    assert.equal(response.json.result.isError, true);
    assert.ok(response.text.includes("authentication-required"));
    assert.ok(!response.text.includes("<svg"));
    assert.ok(f.reads() >= 3);
    assert.equal(f.writes(), 0);
    assert.equal(f.worker().threadId, -1);
  },
);
