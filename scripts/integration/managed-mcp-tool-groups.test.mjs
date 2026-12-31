// MCP tool groups stored per personal API key, on PostgreSQL (DG-334, owner
// decision 2026-11-11: "tool groups are remembered per personal API key").
// The composed server issues real keys through the API-key routes; MCP
// requests authenticate with them. Migration 086 gives every key that exists
// at release every group and every later key `core`; `tools_enable` saves a
// selection on the key the request acts as, and the next tools/list lists
// it; the Atlas-Tool-Groups header overrides per request; other keys keep
// their own selection; the save changes neither the key's version nor its
// eligibility binding, and it grants nothing. A revoked key cannot save
// (the service gate), nor can an expired key or a key in the read-only
// directory-outage grace, and the 086 check constraint refuses an unknown,
// repeated or core-less selection in SQL. Migration 131 (DG-533) admits
// whiteboards and gives it to every live key that listed every group;
// migrations 133 (DG-554, charts) and 152 (DG-584, tables) do the same.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  createApiKeyAuthentication,
  createApiKeyToolGroups,
} from "../../server/managed/api-keys.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { sessionAccess } from "../../server/managed/identity.mjs";
import { groupOf, TOOL_GROUPS } from "../../server/managed/mcp/groups.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import {
  configInput,
  groupId,
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 6).toString("base64url")}`;
const apiKeyPepper = Buffer.alloc(32, 9).toString("base64url");
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };
const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const MIGRATION_086 = new URL(
  "../../server/managed/migrations/086-api-key-tool-groups.sql",
  import.meta.url,
);
const MIGRATION_131 = new URL(
  "../../server/managed/migrations/131-api-key-whiteboards-group.sql",
  import.meta.url,
);
const MIGRATION_133 = new URL(
  "../../server/managed/migrations/133-api-key-charts-group.sql",
  import.meta.url,
);
const MIGRATION_152 = new URL(
  "../../server/managed/migrations/152-api-key-tables-group.sql",
  import.meta.url,
);
// What a save must leave alone: the key's identity, validity, revocation
// state, version (its bindings) and eligibility evidence binding.
const KEY_COLUMNS =
  "id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,revoked_at,revoked_by,revoke_reason,version,eligibility_identity_version,eligibility_group_ids";

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text.startsWith("{") ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("MCP tool groups are stored per API key on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_groups_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  // The identity harness reads `state.commits` to see that sign-in committed.
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn, options) => pgStore.read(fn, options),
    ready: () => pgStore.ready(),
    transaction: async (fn, options) => {
      const result = await pgStore.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
  const dir = await mkdtemp(join(tmpdir(), "atlas-mcp-groups-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: dir });
  const engine = await import(
    pathToFileURL(join(dir, "content-engine.mjs")).href
  );

  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map(),
    outages = new Set();
  // The server clock follows real time plus `skip` (the database's own
  // clock_timestamp() stays real time).
  let skip = 0;
  const clock = () => Date.now() + skip;
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      const person = people.get(id);
      if (!person) throw new IdentityError("authentication-required");
      if (outages.has(id)) throw new IdentityError("identity-unavailable");
      const groupIds = [...person.groupIds].sort(),
        verifiedAt = clock();
      return {
        tenantId,
        objectId: id,
        displayName: person.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new IdentityError("identity-unavailable");
    },
  };
  // The real key authentication; the test keeps the actor each secret
  // resolved to, so it can call the tool group service as that key.
  const actors = new Map();
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const composed = composeManagedServices({
    clock,
    logger: () => {},
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
      apiKeyPepper,
      mcpEnabled: true,
    },
    seams: {
      store,
      directory,
      loadEngine: () => engine,
      catalogVersionCheckMs: 0,
      administratorEvidence,
      createApiKeyAuthentication: (options) => {
        const real = createApiKeyAuthentication(options);
        return Object.freeze({
          async authenticateApiKey(secret, context) {
            const actor = await real.authenticateApiKey(secret, context);
            actors.set(secret, actor);
            return actor;
          },
        });
      },
      oidcConfigurationFactory: (config) =>
        oidc.discovery(
          new URL(config.issuer),
          config.clientId,
          {
            client_secret: config.clientSecret,
            id_token_signed_response_alg: "RS256",
          },
          oidc.ClientSecretPost(config.clientSecret),
          { [oidc.customFetch]: h.transport },
        ),
    },
  });
  t.after(() => composed.close());

  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: composed.dependencies,
    logger: () => {},
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;

  const identity = composed.dependencies.identity;
  async function employee(displayName, groupIds = [groupId]) {
    const person = { objectId: randomUUID(), displayName };
    people.set(person.objectId, { displayName, groupIds });
    const login = await identity.beginLogin({ returnPath: "/" });
    h.controls.claims = { oid: person.objectId, sub: person.objectId };
    const attempt = h.callbackFor(login);
    const result = await identity.completeLogin({
      callbackUrl: attempt.callbackUrl,
      bindingToken: attempt.bindingToken,
    });
    return {
      token: result.cookies[0].value,
      csrf: result.cookies[1].value,
      id: result.actor.id,
      objectId: person.objectId,
    };
  }
  const browser = (who, path, method, body) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
      },
      body: text,
    });
  };
  async function issue(who, keyName) {
    const created = await browser(who, "/api/v1/me/api-keys", "POST", {
      name: keyName,
      validity: "30d",
    });
    assert.equal(created.status, 201, created.body);
    return { id: created.json.key.id, secret: created.json.secret };
  }

  let rpcId = 1;
  async function rpc(key, method, params, headers = {}) {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method,
      ...(params === undefined ? {} : { params }),
    });
    return call(port, "/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key.secret}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": Buffer.byteLength(text),
        ...headers,
      },
      body: text,
    });
  }
  /** The tool names one tools/list answers for `key` (optionally with the header). */
  async function listed(key, groupsHeader) {
    const response = await rpc(
      key,
      "tools/list",
      undefined,
      groupsHeader === undefined ? {} : { "Atlas-Tool-Groups": groupsHeader },
    );
    assert.equal(response.status, 200, response.body);
    assert.equal(response.json.error, undefined, response.body);
    return response.json.result.tools.map((entry) => entry.name).sort();
  }
  async function tool(key, toolName, args = {}) {
    const response = await rpc(key, "tools/call", {
      name: toolName,
      arguments: args,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    return {
      isError: result.isError === true,
      value: JSON.parse(result.content[0].text),
    };
  }
  const row = async (key) =>
    (
      await db.query(
        `SELECT ${KEY_COLUMNS},tool_groups FROM api_keys WHERE id=$1`,
        [key.id],
      )
    ).rows[0];
  const storedGroups = async (key) => (await row(key)).tool_groups;
  const groupsOf = (names) => [...new Set(names.map(groupOf))].sort();

  const ada = await employee("Ada");

  // Key A exists before the release: the api_keys table goes back to its
  // 085 shape (no tool_groups column, no constraint) and migration 086 runs
  // again over it, exactly as written, as on the deployment.
  const keyA = await issue(ada, "Before release");
  const keyR = await issue(ada, "Revoked before 131");
  await db.query(
    "ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_tool_groups_shape",
  );
  await db.query("ALTER TABLE public.api_keys DROP COLUMN tool_groups");
  await db.query("BEGIN");
  await db.query(await readFile(MIGRATION_086, "utf8"));
  await db.query("COMMIT");
  // DG-533: migration 131 then admits whiteboards, as written, as on the
  // deployment. Before it runs, keyA and keyR list the nine groups 086 knew;
  // keyR is revoked (a revocation is final, so 131 leaves it alone), and
  // keyN holds a narrower selection, which 131 leaves alone too.
  const NINE = TOOL_GROUPS.filter(
    (group) =>
      group !== "whiteboards" && group !== "charts" && group !== "tables",
  );
  assert.equal(NINE.length, 9);
  assert.deepEqual(await storedGroups(keyA), NINE);
  assert.deepEqual(await storedGroups(keyR), NINE);
  const keyN = await issue(ada, "Narrow before 131");
  await db.query("UPDATE api_keys SET tool_groups=$2::text[] WHERE id=$1", [
    keyN.id,
    ["core", "comments"],
  ]);
  const revokedR = await browser(
    ada,
    `/api/v1/me/api-keys/${keyR.id}`,
    "DELETE",
  );
  assert.equal(revokedR.status, 204, revokedR.body);
  const before131 = {
    A: await row(keyA),
    R: await row(keyR),
    N: await row(keyN),
  };
  await db.query("BEGIN");
  await db.query(await readFile(MIGRATION_131, "utf8"));
  await db.query("COMMIT");
  for (const [name, key] of [
    ["A", keyA],
    ["R", keyR],
    ["N", keyN],
  ]) {
    const after131 = await row(key);
    for (const column of KEY_COLUMNS.split(","))
      assert.deepEqual(after131[column], before131[name][column], column);
  }
  assert.deepEqual(await storedGroups(keyR), NINE);
  assert.deepEqual(await storedGroups(keyN), ["core", "comments"]);
  // DG-554: migration 133 then admits charts the same way, as written: the
  // key that lists every group gains it, the revoked and the narrower key
  // stay as they are, and no other column of any key changes.
  assert.deepEqual(await storedGroups(keyA), [...NINE, "whiteboards"]);
  const before133 = {
    A: await row(keyA),
    R: await row(keyR),
    N: await row(keyN),
  };
  await db.query("BEGIN");
  await db.query(await readFile(MIGRATION_133, "utf8"));
  await db.query("COMMIT");
  for (const [name, key] of [
    ["A", keyA],
    ["R", keyR],
    ["N", keyN],
  ]) {
    const after133 = await row(key);
    for (const column of KEY_COLUMNS.split(","))
      assert.deepEqual(after133[column], before133[name][column], column);
  }
  assert.deepEqual(await storedGroups(keyR), NINE);
  assert.deepEqual(await storedGroups(keyN), ["core", "comments"]);
  // DG-584: migration 152 then admits tables the same way, as written: the
  // key that lists every group gains it, the revoked and the narrower key
  // stay as they are, and no other column of any key changes.
  assert.deepEqual(await storedGroups(keyA), [
    ...NINE,
    "whiteboards",
    "charts",
  ]);
  const before152 = {
    A: await row(keyA),
    R: await row(keyR),
    N: await row(keyN),
  };
  await db.query("BEGIN");
  await db.query(await readFile(MIGRATION_152, "utf8"));
  await db.query("COMMIT");
  for (const [name, key] of [
    ["A", keyA],
    ["R", keyR],
    ["N", keyN],
  ]) {
    const after152 = await row(key);
    for (const column of KEY_COLUMNS.split(","))
      assert.deepEqual(after152[column], before152[name][column], column);
  }
  assert.deepEqual(await storedGroups(keyR), NINE);
  assert.deepEqual(await storedGroups(keyN), ["core", "comments"]);
  const keyB = await issue(ada, "After release");

  // The migrations' backfill and the new default.
  assert.deepEqual(await storedGroups(keyA), [...TOOL_GROUPS]);
  assert.deepEqual(await storedGroups(keyB), ["core"]);

  // Every tool the server offers: the header's "all".
  const every = await listed(keyB, "all");
  assert.deepEqual(groupsOf(every), [...TOOL_GROUPS].sort());
  const core = every.filter((n) => groupOf(n) === "core");
  const projects = every.filter((n) => groupOf(n) === "projects");
  const comments = every.filter((n) => groupOf(n) === "comments");
  assert.ok(core.includes("tools_enable"));
  assert.ok(projects.includes("project_list"));
  assert.ok(comments.includes("comment_list"));

  // Without the header: the key inserted before the default change lists
  // every tool, the new key lists core.
  assert.deepEqual(await listed(keyA), every);
  assert.deepEqual(await listed(keyB), core);

  // tools_enable without groups describes the key's current selection.
  const described = await tool(keyB, "tools_enable");
  assert.equal(described.isError, false, JSON.stringify(described.value));
  assert.deepEqual(described.value.current, ["core"]);

  // What a save must not change: the key's row (version, validity,
  // eligibility binding) and what the key may do.
  const before = await row(keyB);
  const sessionBefore = await tool(keyB, "session_get");
  assert.equal(
    sessionBefore.isError,
    false,
    JSON.stringify(sessionBefore.value),
  );
  const adminBefore = await tool(keyB, "admin_users_list");
  assert.equal(adminBefore.isError, true, JSON.stringify(adminBefore.value));

  // The save persists on the key, and the next tools/list lists core +
  // projects.
  const saved = await tool(keyB, "tools_enable", { groups: ["projects"] });
  assert.equal(saved.isError, false, JSON.stringify(saved.value));
  assert.equal(saved.value.saved, true);
  assert.deepEqual(saved.value.groups, ["core", "projects"]);
  assert.deepEqual(saved.value.tools.sort(), [...core, ...projects].sort());
  assert.deepEqual(await storedGroups(keyB), ["core", "projects"]);
  assert.deepEqual(await listed(keyB), [...core, ...projects].sort());
  const described2 = await tool(keyB, "tools_enable");
  assert.deepEqual(described2.value.current, ["core", "projects"]);

  // The header overrides the stored selection for its request only.
  assert.deepEqual(
    await listed(keyB, "comments"),
    [...core, ...comments].sort(),
  );
  assert.deepEqual(await listed(keyB, ""), core);
  assert.deepEqual(await listed(keyB, "all"), every);
  assert.deepEqual(
    await listed(keyA, "projects"),
    [...core, ...projects].sort(),
  );
  assert.deepEqual(await listed(keyB), [...core, ...projects].sort());
  assert.deepEqual(await storedGroups(keyB), ["core", "projects"]);

  // Another key of the same person, and another person's key, keep theirs.
  const keyC = await issue(ada, "Second new key");
  const bob = await employee("Bob");
  const keyD = await issue(bob, "Bob's key");
  assert.deepEqual(await listed(keyC), core);
  assert.deepEqual(await listed(keyD), core);
  assert.deepEqual(await listed(keyA), every);
  assert.deepEqual(await storedGroups(keyA), [...TOOL_GROUPS]);
  assert.deepEqual(await storedGroups(keyC), ["core"]);
  assert.deepEqual(await storedGroups(keyD), ["core"]);

  // The key's row is unchanged apart from its groups (version included),
  // and the groups grant nothing: same session, still no administration.
  const after = await row(keyB);
  for (const column of KEY_COLUMNS.split(","))
    assert.deepEqual(after[column], before[column], column);
  assert.equal(after.version, before.version);
  const sessionAfter = await tool(keyB, "session_get");
  assert.deepEqual(sessionAfter, sessionBefore);
  const adminAfter = await tool(keyB, "admin_users_list");
  // The same refusal (each answer carries its own requestId).
  const refusal = ({ isError, value: { requestId, ...value } }) => {
    assert.match(requestId, /^[0-9a-f-]{36}$/);
    return { isError, value };
  };
  assert.deepEqual(refusal(adminAfter), refusal(adminBefore));
  assert.equal(adminAfter.value.code, "not-found");

  // "all" stores every group; a narrower save drops the others again.
  const all = await tool(keyC, "tools_enable", { groups: ["all"] });
  assert.deepEqual(all.value.groups, [...TOOL_GROUPS]);
  assert.deepEqual(await storedGroups(keyC), [...TOOL_GROUPS]);
  assert.ok((await storedGroups(keyC)).includes("whiteboards"));
  assert.deepEqual(await listed(keyC), every);
  // DG-533: whiteboards alone is stored on the key (migration 131 admits
  // it) and lists the whiteboard tools.
  const whiteboards = every.filter((n) => groupOf(n) === "whiteboards");
  assert.ok(whiteboards.includes("whiteboard"));
  const boards = await tool(keyD, "tools_enable", { groups: ["whiteboards"] });
  assert.equal(boards.isError, false, JSON.stringify(boards.value));
  assert.deepEqual(boards.value.groups, ["core", "whiteboards"]);
  assert.deepEqual(await storedGroups(keyD), ["core", "whiteboards"]);
  assert.deepEqual(await listed(keyD), [...core, ...whiteboards].sort());
  // DG-584: tables alone is stored on the key (migration 152 admits it) and
  // lists the table tool and, since DG-587, the workbook tool; documents alone
  // lists neither.
  const tables = every.filter((n) => groupOf(n) === "tables");
  assert.deepEqual(tables, ["table", "workbook"]);
  const documents = every.filter((n) => groupOf(n) === "documents");
  assert.ok(!documents.includes("table"));
  assert.ok(!documents.includes("workbook"));
  const sheets = await tool(keyD, "tools_enable", { groups: ["tables"] });
  assert.equal(sheets.isError, false, JSON.stringify(sheets.value));
  assert.deepEqual(sheets.value.groups, ["core", "tables"]);
  assert.deepEqual(await storedGroups(keyD), ["core", "tables"]);
  assert.deepEqual(await listed(keyD), [...core, ...tables].sort());
  const narrowed = await tool(keyC, "tools_enable", { groups: ["comments"] });
  assert.deepEqual(narrowed.value.groups, ["core", "comments"]);
  assert.deepEqual(await listed(keyC), [...core, ...comments].sort());

  // A revoked key cannot save: MCP refuses the key itself, and the service
  // gate refuses the actor it authenticated as while it was usable (the
  // gate's authentication-required, not the repository's not-found).
  const actorC = actors.get(keyC.secret);
  assert.equal(actorC?.sessionId, keyC.id);
  const toolGroups = createApiKeyToolGroups({
    store,
    clock,
    tenantId,
    administratorEvidence,
  });
  assert.deepEqual(await toolGroups.read({ actor: actorC }), [
    "core",
    "comments",
  ]);
  const revoked = await browser(
    ada,
    `/api/v1/me/api-keys/${keyC.id}`,
    "DELETE",
  );
  assert.equal(revoked.status, 204, revoked.body);
  const refusedCall = await rpc(keyC, "tools/call", {
    name: "tools_enable",
    arguments: { groups: ["projects"] },
  });
  assert.equal(refusedCall.status, 401, refusedCall.body);
  await assert.rejects(
    toolGroups.write({ actor: actorC, groups: ["projects"] }),
    (error) => {
      assert.equal(
        error.code,
        "authentication-required",
        `${error.name}:${error.code}`,
      );
      return true;
    },
  );
  assert.deepEqual(await storedGroups(keyC), ["core", "comments"]);

  // The directory-outage grace is read-only: a key whose stored evidence is
  // past its recheck window lists its tools but cannot save.
  const erin = await employee("Erin");
  const keyE = await issue(erin, "Outage");
  assert.deepEqual(await listed(keyE), core);
  outages.add(erin.objectId);
  skip += 20 * MINUTE;
  assert.deepEqual(await listed(keyE), core);
  const graceActor = actors.get(keyE.secret);
  assert.equal(graceActor?.sessionId, keyE.id);
  assert.equal(sessionAccess(graceActor, clock()), "read-only");
  const graceCall = await tool(keyE, "tools_enable", { groups: ["projects"] });
  assert.equal(graceCall.isError, true, JSON.stringify(graceCall.value));
  assert.equal(graceCall.value.code, "session-read-only");
  await assert.rejects(
    toolGroups.write({ actor: graceActor, groups: ["projects"] }),
    (error) => {
      assert.equal(
        error.code,
        "session-read-only",
        `${error.name}:${error.code}`,
      );
      return true;
    },
  );
  assert.deepEqual(await storedGroups(keyE), ["core"]);
  outages.delete(erin.objectId);

  // An expired key cannot save: MCP refuses the key, and the service gate
  // refuses the actor it authenticated as before it expired.
  const keyF = await issue(erin, "Short");
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM api_keys WHERE id=$1 AND expires_at - created_at = interval '30 days'",
        [keyF.id],
      )
    ).rowCount,
    1,
  );
  assert.deepEqual(await listed(keyF), core);
  const liveActor = actors.get(keyF.secret);
  assert.equal(liveActor?.sessionId, keyF.id);
  skip += 31 * DAY;
  const expiredCall = await rpc(keyF, "tools/call", {
    name: "tools_enable",
    arguments: { groups: ["projects"] },
  });
  assert.equal(expiredCall.status, 401, expiredCall.body);
  await assert.rejects(
    toolGroups.write({ actor: liveActor, groups: ["projects"] }),
    (error) => {
      assert.equal(
        error.code,
        "authentication-required",
        `${error.name}:${error.code}`,
      );
      return true;
    },
  );
  assert.deepEqual(await storedGroups(keyF), ["core"]);

  // The 086 check constraint (as migrations 131, 133 and 152 widened it)
  // refuses what the service never writes.
  for (const groups of [
    ["core", "unknown"],
    ["core", "core"],
    ["core", "projects", "projects"],
    ["projects"],
    [],
    ["core", null],
    [
      "core",
      "projects",
      "projects",
      "documents",
      "diagrams",
      "catalog",
      "products",
      "comments",
      "admin",
      "stories",
    ],
    ["core", "whiteboards", "whiteboards"],
    [...TOOL_GROUPS, "whiteboards"],
    // DG-554: charts at most once (migration 133).
    ["core", "charts", "charts"],
    [...TOOL_GROUPS, "charts"],
    // DG-584: tables at most once (migration 152).
    ["core", "tables", "tables"],
    [...TOOL_GROUPS, "tables"],
  ])
    await assert.rejects(
      db.query("UPDATE api_keys SET tool_groups=$2::text[] WHERE id=$1", [
        keyB.id,
        groups,
      ]),
      (error) => {
        assert.match(
          error.message,
          /api_keys_tool_groups_shape/,
          JSON.stringify(groups),
        );
        return true;
      },
      JSON.stringify(groups),
    );
  assert.deepEqual(await storedGroups(keyB), ["core", "projects"]);
});
