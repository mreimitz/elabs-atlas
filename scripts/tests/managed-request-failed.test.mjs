/**
 * DG-61: a 5xx answer to a caught internal failure names its cause in one
 * `request-failed` log entry, without content, while the public answer stays
 * the generic `{error, code, requestId}`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { errorChain } from "../../server/managed/error-chain.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  StoreError,
  storeError,
  withBudget,
} from "../../server/managed/store-errors.mjs";
import { domainError } from "../../server/managed/routes/domain.mjs";
import { tableRowsError } from "../../server/managed/routes/table-rows.mjs";
import { runStatement } from "../../server/managed/table-rows.mjs";
import {
  OUTAGE_MESSAGES,
  outageKind,
  publicError,
} from "../../server/managed/routes/transport.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { unsafeThenAuthenticate } from "./helpers/unsafe-identity.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SECRET = "secret-token-ABC123 SELECT * FROM folders WHERE name='Payroll'";
const ORIGIN = "https://atlas.example.test";
const SESSION = "S".repeat(43);
const CSRF = "C".repeat(43);
const actor = Object.freeze({
  id: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  sessionVersion: "1",
  identityVersion: "1",
  expiresAt: Date.now() + 3600000,
});

/** A pg DatabaseError look-alike: a message with SQL and values, and a SQLSTATE. */
const pgError = (code) =>
  Object.assign(new Error(`canceling statement: ${SECRET}`), { code });

test("the cause chain keeps only allow-listed, validated fields", () => {
  const inner = pgError("55P03");
  inner.stack = [
    `error: ${inner.message}`,
    "    at Parser.parseErrorMessage (/opt/elsewhere/node_modules/pg-protocol/dist/parser.js:283:98)",
    `    at fn (${root}node_modules/pg/lib/client.js:12:3)`,
    "    at evil (/etc/outside-the-repo/evil.mjs:1:1)",
    `    at run (file://${root}server/managed/postgres.mjs:36:9)`,
  ].join("\n");
  const outer = Object.assign(new Error(SECRET, { cause: inner }), {
    name: "StoreError",
    code: "transaction-retry-required",
    stage: "policy-lock",
  });
  const chain = errorChain(outer);
  assert.equal(chain.length, 2);
  assert.equal(chain[0].name, "StoreError");
  assert.equal(chain[0].code, "transaction-retry-required");
  assert.equal(chain[0].stage, "policy-lock");
  assert.match(
    chain[0].frame,
    /^scripts\/tests\/managed-request-failed\.test\.mjs:\d+$/,
  );
  // Dependencies and paths outside the repository are skipped, never shown.
  assert.deepEqual(chain[1], {
    name: "Error",
    code: "55P03",
    frame: "server/managed/postgres.mjs:36",
  });
  const text = JSON.stringify(chain);
  for (const leak of ["secret", "SELECT", "Payroll", "/etc", "/opt", root])
    assert.ok(!text.includes(leak), `${leak} leaked: ${text}`);
});

test("a read-budget refusal keeps its counts, integers of the listed keys only", () => {
  // Production 2026-11-07: every Public head was refused for folder members
  // and the log could not say how many were read, or where.
  const error = withBudget(new StoreError("read-budget-exceeded"), {
    walkFolders: 2,
    walkMembers: 1004,
    walkLimit: 1000,
  });
  withBudget(error, {
    limit: 1000,
    charged: 0,
    folders: 12,
    documents: 3,
    secret: 7,
    revisions: -1,
    publications: 1.5,
    personalFolders: "4",
  });
  assert.equal(Object.keys(error).includes("budget"), false);
  assert.deepEqual(errorChain(error)[0].budget, {
    limit: 1000,
    charged: 0,
    folders: 12,
    documents: 3,
    walkFolders: 2,
    walkMembers: 1004,
    walkLimit: 1000,
  });
  assert.equal(
    errorChain(new StoreError("read-budget-exceeded"))[0].budget,
    undefined,
  );
});

test("the sanitizer drops over-long and non-matching codes, names and stages", () => {
  const link = (fields) => errorChain(Object.assign(new Error("m"), fields))[0];
  assert.equal(link({ code: "a".repeat(65) }).code, undefined);
  assert.equal(link({ code: "a".repeat(64) }).code, "a".repeat(64));
  for (const code of ["Bad code", "-x", "x_y", "E", "Ex", "E".repeat(65), 7])
    assert.equal(link({ code }).code, undefined, String(code));
  for (const code of ["57014", "ECONNREFUSED", "ERR_STREAM_PREMATURE_CLOSE"])
    assert.equal(link({ code }).code, code);
  assert.equal(link({ name: "N".repeat(65) }).name, undefined);
  assert.equal(link({ name: "Payroll export (secret)" }).name, undefined);
  assert.equal(link({ stage: "lunch" }).stage, undefined);
  assert.equal(link({ site: "policy.mjs:12 check; DROP" }).site, undefined);
  assert.equal(
    link({ site: "policy.mjs:12 check" }).site,
    "policy.mjs:12 check",
  );
  // A message that looks like a frame is never read as one.
  const forged = new Error(
    `x\n    at f (${root}server/managed/forged.mjs:9:9)`,
  );
  forged.stack = `Error: ${forged.message}`;
  assert.equal(errorChain(forged)[0].frame, undefined);
});

test("a provider answer keeps its OAuth code, status and Entra codes only", () => {
  const body = {
    error: "invalid_client",
    error_description: `AADSTS7000215: ${SECRET}`,
    error_codes: [7000215],
    trace_id: "00000000-0000-0000-0000-000000000000",
  };
  const answer = Object.assign(new Error(SECRET, { cause: body }), {
    name: "ResponseBodyError",
    code: "OAUTH_RESPONSE_BODY_ERROR",
    error: "invalid_client",
    error_description: body.error_description,
    status: 401,
  });
  const chain = errorChain(answer);
  assert.equal(chain[0].oauth, "invalid_client");
  assert.equal(chain[0].status, 401);
  assert.deepEqual(chain[1], { oauth: "invalid_client", entra: [7000215] });
  const text = JSON.stringify(chain);
  for (const leak of ["secret", "AADSTS", "trace", "000000-"])
    assert.ok(!text.includes(leak), `${leak} leaked: ${text}`);
  // Unknown OAuth codes, odd statuses and malformed code lists are dropped.
  const odd = errorChain(
    Object.assign(new Error("x", { cause: { error_codes: [1, "2"] } }), {
      error: "Payroll leaked",
      status: 401,
    }),
  );
  assert.equal(odd[0].oauth, undefined);
  assert.equal(odd[0].status, undefined);
  assert.equal(odd.length > 1 ? odd[1].entra : undefined, undefined);
  const many = errorChain({ error_codes: [1, 2, 3, 4, 5, 6] });
  assert.equal(many[0]?.entra, undefined);
});

test("the chain is bounded, survives cycles and hostile objects", () => {
  let error = new Error("0");
  for (let i = 1; i < 9; i++) error = new Error(String(i), { cause: error });
  assert.equal(errorChain(error).length, 5);
  const cyclic = new Error("c");
  cyclic.cause = cyclic;
  assert.equal(errorChain(cyclic).length, 1);
  const hostile = new Proxy(
    {},
    {
      get() {
        throw new Error(SECRET);
      },
    },
  );
  assert.deepEqual(errorChain(hostile), [{}]);
  assert.deepEqual(errorChain(undefined), []);
  assert.deepEqual(errorChain("text"), []);
});

const policyLines = readFileSync(
  join(root, "server/managed/policy.mjs"),
  "utf8",
).split("\n");
const decide = (facts, action = "folder.create") =>
  evaluatePolicy({
    actor,
    action,
    resource: { kind: "root" },
    facts,
    now: Date.now(),
  });

test("a policy-unavailable decision reports the site of the failing requireFact", () => {
  const decision = decide({ tenantId: "t", policyVersion: "1" });
  // Unchanged decision: same keys and values, the failure is non-enumerable.
  assert.deepEqual(decision, {
    allowed: false,
    code: "policy-unavailable",
    policyVersion: "1",
  });
  assert.deepEqual(Object.keys(decision), ["allowed", "code", "policyVersion"]);
  assert.equal(decision.failure.name, "PolicyDenial");
  const match = /^policy\.mjs:(\d+) context(?: < |$)/.exec(
    decision.failure.site,
  );
  assert.ok(match, decision.failure.site);
  assert.match(policyLines[Number(match[1]) - 1], /requireFact\(/);
  // Other denials stay cheap: no stack is formatted, nothing attached.
  const forbidden = decide({ tenantId: "t", policyVersion: "1" }, "nope");
  assert.equal(forbidden.code, "forbidden");
  assert.equal(Object.hasOwn(forbidden, "failure"), false);
});

test("a TypeError inside the policy reports its name, never its message", () => {
  const decision = decide({
    tenantId: "t",
    policyVersion: "1",
    get limits() {
      return null.maxFolderDepth;
    },
  });
  assert.equal(decision.code, "policy-unavailable");
  assert.equal(decision.failure.name, "TypeError");
  assert.match(decision.failure.site, /^policy\.mjs:\d+ context/);
  // requireDecision keeps the decision code and the site as the cause.
  assert.throws(() => requireDecision(decision), StoreError);
  try {
    requireDecision(decision);
  } catch (error) {
    assert.equal(error.code, "unavailable");
    const [store, cause] = errorChain(error);
    assert.equal(store.code, "unavailable");
    assert.doesNotMatch(store.frame, /service-context\.mjs/);
    assert.equal(cause.name, "TypeError");
    assert.equal(cause.code, "policy-unavailable");
    assert.equal(cause.site, decision.failure.site);
    assert.doesNotMatch(JSON.stringify(errorChain(error)), /null|reading/);
  }
});

test("storeError keeps the pg error as cause and the failed stage, non-enumerably", () => {
  const mapped = storeError(pgError("57014"), "callback");
  assert.equal(mapped.code, "transaction-retry-required");
  assert.deepEqual(Object.keys(mapped), ["name", "code"]);
  assert.equal(mapped.stage, "callback");
  assert.equal(mapped.cause.code, "57014");
  assert.equal(
    JSON.stringify(mapped),
    '{"name":"StoreError","code":"transaction-retry-required"}',
  );
  // A StoreError passes through unchanged; the innermost stage wins.
  const own = new StoreError("not-found");
  assert.equal(storeError(own, "policy-lock"), own);
  assert.equal(storeError(own, "commit").stage, "policy-lock");
  const frozen = Object.freeze(new StoreError("conflict"));
  assert.equal(storeError(frozen, "commit"), frozen);
});

test("an identity-unavailable keeps the failure it replaced, non-enumerably", async () => {
  const { principalInspection } =
    await import("../../server/managed/identity.mjs");
  const directory = principalInspection({
    inspect: async () => {
      throw storeError(pgError("55P03"), "policy-lock");
    },
  });
  const error = await directory.inspect("x").catch((e) => e);
  assert.ok(error instanceof IdentityError);
  assert.equal(error.code, "identity-unavailable");
  assert.equal(publicError(error).code, "service-unavailable");
  assert.ok(!Object.keys(error).includes("cause"));
  const chain = errorChain(error);
  assert.deepEqual(
    chain.map(({ name, code, stage }) => ({ name, code, stage })),
    [
      { name: "IdentityError", code: "identity-unavailable", stage: undefined },
      {
        name: "StoreError",
        code: "transaction-retry-required",
        stage: "policy-lock",
      },
      { name: "Error", code: "55P03", stage: undefined },
    ],
  );
  const text = JSON.stringify(chain);
  for (const leak of ["secret", "SELECT", "Payroll", "canceling"])
    assert.ok(!text.includes(leak), `${leak} leaked: ${text}`);
});

async function running(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-request-failed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const logs = [];
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: (entry) => logs.push(entry),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return { port: server.address().port, logs };
}

function post(port, path, { csrf = CSRF } = {}) {
  const body = JSON.stringify({ parentId: null, name: "Root" });
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "POST",
        agent: false,
        headers: {
          Cookie: `__Host-atlas_session=${SESSION}`,
          Origin: ORIGIN,
          "X-CSRF-Token": csrf,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            requestId: res.headers["x-request-id"],
            json: JSON.parse(Buffer.concat(chunks).toString()),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const identity = {
  authenticateUnsafe(input) {
    return unsafeThenAuthenticate(this, input);
  },
  assertUnsafe: async ({ csrfToken }) => {
    if (csrfToken !== CSRF) {
      const { IdentityError } =
        await import("../../server/managed/identity-errors.mjs");
      throw new IdentityError("csrf-invalid");
    }
    return true;
  },
  authenticate: async () => actor,
};

/** A real store whose pool hands out a client failing the policy lock with 55P03. */
function lockTimeoutStore(t) {
  const statements = [];
  t.mock.method(pg.Pool.prototype, "connect", async () => ({
    on() {},
    off() {},
    release() {},
    async query(sql) {
      const text = typeof sql === "string" ? sql : sql.text;
      statements.push(text);
      if (/FROM policy_state/.test(text)) throw pgError("55P03");
      return { rows: [], rowCount: 0 };
    },
  }));
  const store = createPostgresStore({
    connectionString: "postgres://atlas@127.0.0.1:1/atlas",
    ssl: false,
  });
  t.after(() => store.close?.());
  return { store, statements };
}

test("a policy-lock timeout on folder create logs one content-free request-failed entry", async (t) => {
  const { store, statements } = lockTimeoutStore(t);
  const writes = {
    createFolder: () =>
      store.transaction(async () => ({ value: {} }), { policyMutation: true }),
  };
  const { port, logs } = await running(t, { identity, writes });
  const response = await post(port, "/api/v1/folders");
  // The public answer keeps its code and names the failing part, never its
  // content (owner report 2026-10-21).
  assert.equal(response.status, 503);
  assert.deepEqual(response.json, {
    error: OUTAGE_MESSAGES.busy,
    code: "service-unavailable",
    requestId: response.requestId,
  });
  assert.ok(
    statements.some((s) => /FOR UPDATE/.test(s)),
    statements.join(),
  );
  const failed = logs.filter((entry) => entry.event === "request-failed");
  assert.equal(failed.length, 1, JSON.stringify(logs));
  const [entry] = failed;
  assert.deepEqual(Object.keys(entry), [
    "event",
    "requestId",
    "route",
    "status",
    "code",
    "cause",
  ]);
  assert.equal(entry.requestId, response.requestId);
  assert.equal(entry.route, "folders-create");
  assert.equal(entry.status, 503);
  assert.equal(entry.code, "service-unavailable");
  assert.equal(entry.cause[0].code, "service-unavailable");
  assert.ok(
    entry.cause.some(
      (link) =>
        link.code === "transaction-retry-required" &&
        link.stage === "policy-lock",
    ),
    JSON.stringify(entry.cause),
  );
  assert.ok(entry.cause.some((link) => link.code === "55P03"));
  for (const link of entry.cause)
    for (const key of Object.keys(link))
      assert.ok(["name", "code", "stage", "site", "frame"].includes(key), key);
  const text = JSON.stringify(entry);
  for (const leak of ["secret", "SELECT", "Payroll", "canceling", root])
    assert.ok(!text.includes(leak), `${leak} leaked: ${text}`);
});

test("owner 2026-10-21: a 503 names the part that failed, never its content", () => {
  const generic = "Managed services are unavailable.";
  const lock = storeError(pgError("55P03"), "policy-lock");
  const connect = storeError(
    Object.assign(new Error(SECRET), { code: "ECONNREFUSED" }),
    "connect",
  );
  const directory = new IdentityError("identity-unavailable");
  const cases = [
    // A lock timeout behind the domain route's TransportError.
    [domainError(lock), "busy"],
    // The database behind the identity error that wrapped it.
    [new IdentityError("identity-unavailable", { cause: connect }), "database"],
    // A read service's failure keeps the store error that caused it.
    [
      domainError(
        Object.assign(new StoreError("unavailable", { cause: connect }), {
          name: "ManagedReadError",
        }),
      ),
      "database",
    ],
    // The directory behind a folder service's StoreError (people search).
    [
      domainError(new StoreError("unavailable", { cause: directory })),
      "directory",
    ],
    [directory, "directory"],
    // Publishing an item whose icon this release no longer has.
    [domainError(new StoreError("catalog-icon-missing")), "icon"],
  ];
  for (const [error, kind] of cases) {
    assert.equal(outageKind(error), kind);
    const mapped = publicError(error);
    assert.equal(mapped.status, 503);
    assert.equal(mapped.code, "service-unavailable");
    assert.equal(mapped.message, OUTAGE_MESSAGES[kind]);
    for (const leak of ["secret", "SELECT", "Payroll"])
      assert.ok(!mapped.message.includes(leak));
  }
  // Nothing known: the generic sentence, as before.
  for (const error of [
    new Error(SECRET),
    domainError(new Error(SECRET)),
    domainError(new StoreError("unavailable")),
    null,
  ]) {
    assert.equal(outageKind(error), null);
    assert.equal(publicError(error).message, generic);
  }
  // A TransportError with its own sentence keeps it.
  assert.equal(
    publicError(domainError(new StoreError("capacity-exceeded"))).code,
    "capacity-exceeded",
  );
});

test("a statement timeout is told as too slow, never as a clash with another save", async () => {
  // M3 on main fb501e216: a table-rows-list read ran past its statement
  // timeout (57014); the store retries it as transaction-retry-required, and
  // the person was told another change was being saved at the same moment.
  const timeout = storeError(pgError("57014"), "callback");
  assert.equal(timeout.code, "transaction-retry-required");
  // A rows write: runStatement's TableRowsError, then the rows route mapper.
  let rowsTimeout;
  try {
    await runStatement(
      {
        query: async () => {
          throw pgError("57014");
        },
      },
      "SELECT 1",
      [],
    );
  } catch (error) {
    rowsTimeout = error;
  }
  assert.equal(rowsTimeout?.code, "transaction-retry-required");
  for (const error of [domainError(timeout), tableRowsError(rowsTimeout)]) {
    assert.equal(outageKind(error), "timeout");
    const mapped = publicError(error);
    // The public code and status stay those of a retryable outage.
    assert.equal(mapped.status, 503);
    assert.equal(mapped.code, "service-unavailable");
    assert.equal(
      mapped.message,
      "This took too long to answer. Try again, or narrow the request.",
    );
    assert.ok(!mapped.message.includes("secret"));
  }
  // A lock timeout, a deadlock and a serialization failure stay a clash.
  for (const sqlstate of ["55P03", "40P01", "40001"])
    assert.equal(
      outageKind(domainError(storeError(pgError(sqlstate), "callback"))),
      "busy",
      sqlstate,
    );
  // The timeout is looked for only within the chain's five links.
  let deep = pgError("57014");
  for (let n = 0; n < 4; n++) deep = new Error("wrap", { cause: deep });
  assert.equal(
    outageKind(
      domainError(
        new StoreError("transaction-retry-required", { cause: deep }),
      ),
    ),
    "busy",
  );
});

test("4xx answers log no request-failed entry", async (t) => {
  const writes = {
    createFolder: async () => {
      throw new StoreError("not-found");
    },
  };
  const { port, logs } = await running(t, { identity, writes });
  assert.equal((await post(port, "/api/v1/folders")).status, 404);
  assert.equal(
    (await post(port, "/api/v1/folders", { csrf: "D".repeat(43) })).status,
    403,
  );
  // Wait for the request-complete entries, then check nothing else came.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    logs.filter((entry) => entry.event === "request-complete").length,
    2,
  );
  assert.deepEqual(
    logs.filter((entry) => entry.event === "request-failed"),
    [],
  );
});

test("an MCP tool's 5xx failure logs request-failed; a 4xx one does not", async () => {
  const protocol = createMcpProtocol({
    tools: ["fail_store", "fail_missing"].map((name) => ({
      name,
      title: name,
      // DG-334: every tool belongs to a group.
      group: "core",
      description: "Fails.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      maxBodyBytes: 4096,
      mapError: domainError,
      run: async () => {
        throw name === "fail_store"
          ? storeError(pgError("55P03"), "policy-lock")
          : new StoreError("not-found");
      },
    })),
  });
  const logs = [];
  const call = async (name) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: {} },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: `req-${name}`,
      logger: (entry) => logs.push(entry),
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    return JSON.parse(response.result.content[0].text);
  };
  const failed = await call("fail_store");
  assert.equal(failed.code, "service-unavailable");
  assert.equal(failed.requestId, "req-fail_store");
  assert.equal((await call("fail_missing")).code, "not-found");
  const entries = logs.filter((entry) => entry.event === "request-failed");
  assert.equal(entries.length, 1, JSON.stringify(logs));
  assert.equal(entries[0].requestId, "req-fail_store");
  assert.equal(entries[0].route, "mcp");
  assert.equal(entries[0].status, 503);
  assert.deepEqual(
    entries[0].cause.map(({ name, code, stage }) => ({ name, code, stage })),
    [
      {
        name: "StoreError",
        code: "transaction-retry-required",
        stage: "policy-lock",
      },
      { name: "Error", code: "55P03", stage: undefined },
    ],
  );
  assert.ok(!JSON.stringify(entries).includes("secret"));
});
