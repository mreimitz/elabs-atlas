// MCP call cost on PostgreSQL (production incident 2026-11-03): heavy tools
// (layout_report, diagram_render, diagram_read, workspace_tree) ran into the
// 11 s MCP call budget although one statement costs 2-5 ms there. One
// layout_report of a 25-node architecture diagram with 13 Azure catalog
// entries sent about 980 statements, most of them the same reads again: each
// catalog entry's source document re-read its owner, folder and publication
// chain, and the caller's own subject was read 15 times. The composed server
// (real API key, real catalog conversion) now answers a call in a bounded
// number of statements, and that number does not grow with the number of
// entries the diagram takes from the same catalog file.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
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
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { createApiKeyAuthentication } from "../../server/managed/api-keys.mjs";
import { catalogEntryNames } from "../../server/catalog-hierarchy.mjs";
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

// The most statements one call's answer may send for the test diagram (13
// entries of one catalog file). Before the fix this fixture sent
// layout_report 807, diagram_read 628, diagram_render 807 and workspace_tree
// 415; after it 440, 422, 440 and 323. DG-332 (one key and person check per
// call, one shared read transaction per read call) measured 19, 17, 19 and
// 99, and the former reference_search 85 (with its comment search, which
// find does not run), on 2026-11-11 (diagram_read's view write after the
// answer, 24 statements, is measured on its own). The bounds leave about
// a quarter of room above the measured counts.
const MAX_STATEMENTS = {
  layout_report: 25,
  diagram_read: 22,
  diagram_render: 25,
  workspace_tree: 125,
  // DG-331: one ranked find search page for a query (the full-text search
  // with kinds in its candidate query, and the catalog on page one). The
  // find milestone's criterion: under 60 statements. Measured 2026-11-12
  // with DG-332's shared read: 25, and 27 for words that are only in
  // documents' bodies (held to the same bound). DG-481 answers find from the
  // ranked search (no title pass): measured 2026-12-01, 32 and 31, the
  // search's own queries held apart below (FIND_SEARCH_QUERIES).
  find: 34,
  // DG-331: find's catalog verb, the former catalog_search (measured 13 with
  // DG-332).
  findCatalog: 17,
  // DG-332: the Markdown reads of a runbook embedding the two test diagrams,
  // and component_list over three components (kind-selected candidates,
  // summaries in at most four transactions). Measured 2026-11-11 before the
  // shared read transaction: document_read 81, document_read_flattened 113,
  // component_list 133; with it 25, 27 and 111. The bounds leave about a
  // quarter of room above the second.
  document_read: 32,
  document_read_flattened: 34,
  component_list: 140,
};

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

// DG-205: after these reads the server records a view of the asset in a
// write transaction of its own, after the answer and never awaited. As a
// write it binds the key for audit (its only statement doing so here).
const VIEWED = new Set([
  "diagram_read",
  "document_read",
  "document_read_flattened",
]);
// The most statements that view write may send: measured 24 for
// diagram_read on 2026-11-11 (DG-332), with about a quarter of room; the
// Markdown reads' view writes alike.
const MAX_VIEW_WRITE_STATEMENTS = {
  diagram_read: 30,
  document_read: 30,
  document_read_flattened: 30,
};
const AUDIT_BIND = /^SELECT set_config\('atlas\.api_key_id'/;
// DG-481: the search research's contract 2, section 9 ("Cost"): a search
// that stage `all` answers sends at most 8 statements of its own: the role
// map, the word compiler, named, body, evidence, the hits' tags, and on a
// first page that asks for them the timeline and the tag counts. The rest of
// a find search call is held apart: the frame every MCP call has (its
// transaction, the policy epoch, the key and the person), the shared read's
// folder scope, the catalog stream, the part index's ready check, the policy
// step over the hits (contract 2, section 8) and the bookkeeping of the
// search's statement timeout (section 9, third point). Measured 2026-12-01:
// 5 frame, 2 shared read, 5 catalog, 1 ready check, 7 search queries,
// 4 policy reads and 8 timeout statements, 32 in all. A statement no group
// names counts as one of the search's own queries.
const FIND_SEARCH_QUERIES = 8;
const FIND_GROUPS = [
  [
    "callFrame",
    /^(BEGIN|COMMIT|ROLLBACK)$|FROM policy_state |FROM api_keys k JOIN subjects s|FROM subjects s CROSS JOIN LATERAL/,
  ],
  ["sharedRead", /^WITH RECURSIVE (area|mine)\b/],
  [
    "catalog",
    /FROM hosted_catalog_versions |slot='public-products'|FROM catalog_registrations |FROM design_artwork_folds |FROM hosted_design_pieces /,
  ],
  ["readyCheck", /FROM search_index_state /],
  [
    "timeout",
    /^(RELEASE )?SAVEPOINT atlas_bounded$|set_config\('statement_timeout'/,
  ],
  [
    "policy",
    /^SELECT id FROM documents WHERE |^WITH RECURSIVE c\(doc,rev\)|^SELECT NULL::text AS batch_kind|^WITH RECURSIVE c\(id,n\)/,
  ],
];

/** A find search call's statements by group (FIND_GROUPS). */
function findGroups(statements) {
  const groups = Object.fromEntries(
    [...FIND_GROUPS.map(([name]) => name), "searchQueries"].map((name) => [
      name,
      0,
    ]),
  );
  for (const { text } of statements)
    groups[
      FIND_GROUPS.find(([, pattern]) => pattern.test(text))?.[0] ??
        "searchQueries"
    ]++;
  return groups;
}
// The read transactions of a measured answer: one, shared by all its reads
// (DG-332). find searches no comments (DG-331; DG-481 asks the ranked
// search for none), so it has one as well.
// component_list reads its components' summaries in one worker (DG-343), so
// it has one read transaction and one person read like every other tool.

/**
 * The statements sent to PostgreSQL while `fn` runs, as SQL text with the
 * connection that sent them, until every transaction begun meanwhile has
 * ended (and, with `view`, the view write after the answer has run): what a
 * call sends after its answer (its shared read's ROLLBACK, the view write)
 * is in the list, never in the next call's.
 */
async function counted(fn, { view = false } = {}) {
  const original = pg.Client.prototype.query;
  const statements = [];
  const open = new Set();
  pg.Client.prototype.query = function (...args) {
    const text = args[0]?.text ?? args[0];
    if (typeof text === "string") {
      statements.push({ text, values: args[0]?.values ?? args[1], by: this });
      if (text === "BEGIN") open.add(this);
      if (text === "COMMIT" || text === "ROLLBACK") open.delete(this);
    }
    return original.apply(this, args);
  };
  try {
    const result = await fn();
    const waitUntil = Date.now() + 5000;
    while (
      open.size ||
      (view && !statements.some(({ text }) => AUDIT_BIND.test(text)))
    ) {
      assert.ok(Date.now() < waitUntil, "the call's transactions never ended");
      await new Promise((done) => setTimeout(done, 5));
    }
    return { result, statements };
  } finally {
    pg.Client.prototype.query = original;
  }
}

/**
 * Splits a call's statements into its answer and the view write after it
 * (DG-205): the view write is the transaction, on its own connection, that
 * binds the key for audit.
 */
function answerAndView(statements) {
  const at = statements.findIndex(({ text }) => AUDIT_BIND.test(text));
  if (at < 1) return { answer: statements, view: [] };
  const by = statements[at].by;
  const begin = statements.findLastIndex(
    ({ text, by: client }, n) => n < at && client === by && text === "BEGIN",
  );
  const end = statements.findIndex(
    ({ text, by: client }, n) =>
      n > at && client === by && (text === "COMMIT" || text === "ROLLBACK"),
  );
  assert.ok(begin >= 0 && end > at, "the view write is one transaction");
  const view = new Set(
    statements.slice(begin, end + 1).filter(({ by: client }) => client === by),
  );
  return {
    answer: statements.filter((statement) => !view.has(statement)),
    view: [...view],
  };
}

test("an MCP call reads each row it needs about once", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_cost_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-mcp-cost-"));
  t.after(async () => {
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
  // DG-332: the API key authentication's clock, pinned by `cost` for its
  // warm-up and measured call. A key records its last use at most once a
  // minute and re-checks its directory evidence when that ages: with one
  // clock both calls see the same time, so the warm-up does any such write
  // and the measured call never does (the write is about 4 statements, so a
  // measured call that crossed the minute counted them).
  let keyNow = null;
  const keyClock = () => keyNow ?? Date.now();
  const adminGroup = randomUUID();
  const people = new Map();
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      const person = people.get(id);
      if (!person) throw new IdentityError("authentication-required");
      const groupIds = [...person.groupIds].sort(),
        verifiedAt = keyClock();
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
  const events = [];
  const composed = composeManagedServices({
    logger: (event) => events.push(event),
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
      createApiKeyAuthentication: (options) =>
        createApiKeyAuthentication({ ...options, clock: keyClock }),
      // The suite's calls, each made twice, spend more than the per-key
      // burst (60 tokens) within seconds. The limiter is in memory and sends
      // no statement; its own behaviour is tested in managed-mcp.
      mcpRateLimit: { capacity: 10000, personCapacity: 10000 },
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      }),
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
    };
  }
  const get = (who, path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const post = (who, path, body) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };

  // The release catalog, converted into Public/Catalog documents by the
  // administrator's Public reads, as on a new deployment.
  assert.equal((await composed.seedCatalog()).seeded, true);
  // As start.mjs at start: the search index is ready, so find measures
  // the indexed search, not its full-scan fallback.
  assert.equal((await composed.indexSearchText()).done, true);
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  const bob = await employee("Bob");
  const unconverted = () =>
    store.read((tx) => tx.hostedCatalog.unconvertedSources({ tenantId }));
  for (let visit = 0; visit < 20 && (await unconverted()).length; visit++) {
    const visited = await get(gail, "/api/v1/public");
    assert.equal(visited.status, 200, visited.body);
  }
  assert.deepEqual(
    (await unconverted()).map((s) => `${s.role}:${s.vendor ?? ""}`),
    [],
    JSON.stringify(events.filter((e) => /catalog/.test(e?.event ?? ""))),
  );

  const created = await post(bob, "/api/v1/me/api-keys", {
    name: "Agent",
    validity: "30d",
  });
  assert.equal(created.status, 201, created.body);
  const secret = created.json.secret;

  let id = 1;
  const tool = async (toolName, args = {}) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: id++,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    });
    const response = await call(port, "/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    const value = JSON.parse(result.content[0].text);
    assert.notEqual(
      result.isError,
      true,
      `${toolName}: ${JSON.stringify(value)}`,
    );
    return value;
  };

  // Azure entries of one catalog file, as the production diagram used.
  const catalog = (await get(bob, "/api/catalog/all")).json;
  const azure = catalog.entries
    .filter(
      (e) =>
        e.vendor === "azure" &&
        !e.part &&
        (!e.usableIn || e.usableIn.includes("architecture")),
    )
    .map((e) => `catalog/${catalogEntryNames(e)[0]}`)
    .slice(0, 13);
  assert.equal(azure.length, 13);
  // `entries` catalog nodes and `plain` nodes without a reference, in
  // three zones, with a flow between neighbours.
  const diagram = (title, entries, plain) => {
    const nodes = [
      ...entries.map((ref, n) => ({ id: `c${n}`, ref })),
      ...Array.from({ length: plain }, (_, n) => ({
        id: `p${n}`,
        title: `Service ${n}`,
      })),
    ];
    const zone = (zid, kind, members) =>
      `  - id: ${zid}\n    owner: customer\n    kind: ${kind}\n    title: ${zid}\n    children:\n${members
        .map(
          (m) =>
            `      - id: ${m.id}\n${m.ref ? `        ref: ${m.ref}\n` : `        title: ${m.title}\n`}`,
        )
        .join("")}`;
    const third = Math.ceil(nodes.length / 3);
    const flows = nodes
      .slice(1)
      .map((m, n) => `  - from: ${nodes[n].id}\n    to: ${m.id}\n`)
      .join("");
    return `diagram: "1"\ntitle: ${JSON.stringify(title)}\nzones:\n${zone("edge", "on-prem", nodes.slice(0, third))}${zone("app", "on-prem", nodes.slice(third, 2 * third))}${zone("data", "on-prem", nodes.slice(2 * third))}flows:\n${flows}`;
  };
  const area = await get(bob, "/api/v1/personal");
  assert.equal(area.status, 200, area.body);
  const save = async (title, yaml) =>
    (
      await tool("diagram_create", {
        folderId: area.json.root.id,
        title,
        yaml,
        schemaVersion: "1",
      })
    ).document.id;
  const wide = await save("Azure landing zone", diagram("Wide", azure, 12));
  const narrow = await save(
    "Azure landing zone (three entries)",
    diagram("Narrow", azure.slice(0, 3), 22),
  );

  // DG-332: three components and a Markdown document embedding the test
  // diagram twice.
  for (const ref of azure.slice(0, 3))
    await tool("component_create", {
      folderId: area.json.root.id,
      catalogRef: ref,
    });
  const runbook = (
    await tool("document_create", {
      folderId: area.json.root.id,
      title: "Landing zone runbook",
      from: {
        kind: "text",
        text: [
          "# Landing zone runbook {#overview}",
          "",
          `::diagram{ref=ws/${wide}}`,
          "",
          `::diagram{ref=ws/${narrow}}`,
          "",
        ].join("\n"),
      },
    })
  ).document.id;

  // The key's last use is recorded at most once a minute (and its evidence
  // refreshed when stale) by a write in the request: one the measured call
  // must not send. Recording it now, before the warm-up (which refreshes
  // stale evidence itself), leaves the measured call a minute without it.
  // It is recorded at the key clock's time, as the server records a use,
  // never at the database's now(): the database runs in Docker's VM, whose
  // clock can lag this process's after the host sleeps (full DB run
  // 2026-11-20), and a last use earlier than the one the server recorded
  // breaks the key's "last use only advances" guard (invalid-input).
  const touchKey = (at) =>
    pgStore.transaction((tx) =>
      tx.query("UPDATE api_keys SET last_used_at=$2 WHERE subject_id=$1", [
        bob.id,
        new Date(at),
      ]),
    );
  // The caller's subject row read in full (a credential recheck's sized
  // read), and the key row (authentication, or a recheck's getValid).
  const subjectReads = (statements) =>
    statements.filter(
      ({ text, values }) =>
        /FROM subjects s CROSS JOIN LATERAL/.test(text) &&
        (values ?? []).includes(bob.id),
    ).length;
  const keyReads = (statements) =>
    statements.filter(({ text }) =>
      /FROM api_keys k JOIN subjects s/.test(text),
    ).length;
  const breakdown = {};
  const cost = async (toolName, args) => {
    // A first call warms the caches a process keeps (the content engine,
    // the catalog); the second is the one measured. The first one's work
    // after its answer ends before the second starts. Both at one key clock,
    // the last use recorded at that same time.
    const view = VIEWED.has(toolName);
    keyNow = Date.now();
    let statements;
    try {
      await touchKey(keyNow);
      await counted(() => tool(toolName, args), { view });
      ({ statements } = await counted(() => tool(toolName, args), { view }));
    } finally {
      keyNow = null;
    }
    const { answer, view: viewWrite } = answerAndView(statements);
    breakdown[toolName] = {
      statements: answer.length,
      transactions: answer.filter(({ text }) => text === "BEGIN").length,
      keyReads: keyReads(answer),
      subjectReads: subjectReads(answer),
      ...(view
        ? {
            viewWrite: {
              statements: viewWrite.length,
              keyReads: keyReads(viewWrite),
              subjectReads: subjectReads(viewWrite),
            },
          }
        : {}),
    };
    breakdown[toolName].viewWritten = viewWrite.length > 0;
    if (toolName === "find" && args.verb === "search")
      breakdown[toolName].groups = findGroups(answer);
    return answer.length;
  };
  // DG-481: contract 2, section 9: the ranked search's own queries.
  const checkSearchQueries = (label) => {
    const { groups } = breakdown.find;
    assert.ok(
      groups.searchQueries <= FIND_SEARCH_QUERIES,
      `${label}: the search sent ${groups.searchQueries} queries of its own (contract 2, section 9: at most ${FIND_SEARCH_QUERIES}): ${JSON.stringify(groups)}`,
    );
  };
  // Asserted once every tool is measured, so one run shows them all.
  const checkOnce = (toolName) => {
    const shown = `${toolName}: ${JSON.stringify(breakdown[toolName])}`;
    // DG-332: the answer authenticates the key and checks its person once,
    // in one read transaction: the key row and the person are read once.
    assert.equal(breakdown[toolName].transactions, 1, shown);
    assert.equal(breakdown[toolName].keyReads, 1, shown);
    assert.equal(breakdown[toolName].subjectReads, 1, shown);
    // The view write is a write: it checks the key and the person in full
    // (once), as every write does.
    assert.equal(breakdown[toolName].viewWritten, VIEWED.has(toolName), shown);
    if (VIEWED.has(toolName)) {
      assert.equal(breakdown[toolName].viewWrite.keyReads, 1, shown);
      assert.equal(breakdown[toolName].viewWrite.subjectReads, 1, shown);
      assert.ok(
        breakdown[toolName].viewWrite.statements <=
          MAX_VIEW_WRITE_STATEMENTS[toolName],
        `${toolName}'s view write sent ${breakdown[toolName].viewWrite.statements} statements (at most ${MAX_VIEW_WRITE_STATEMENTS[toolName]})`,
      );
    }
  };

  const measured = {};
  for (const [toolName, args] of [
    ["layout_report", { documentId: wide }],
    ["diagram_read", { documentId: wide }],
    ["diagram_render", { documentId: wide }],
    ["workspace_tree", {}],
    ["find", { verb: "search", query: "Azure landing" }],
    ["document_read", { documentId: runbook }],
    ["document_read_flattened", { documentId: runbook }],
    ["component_list", {}],
  ])
    measured[toolName] = await cost(toolName, args);
  console.log(JSON.stringify({ statementsPerCall: measured, breakdown }));
  for (const toolName of Object.keys(measured)) checkOnce(toolName);
  checkSearchQueries("find (verb search)");
  // component_list lists the three components.
  assert.equal((await tool("component_list", {})).items.length, 3);
  for (const [toolName, n] of Object.entries(measured))
    assert.ok(
      n <= MAX_STATEMENTS[toolName],
      `${toolName} sent ${n} statements (at most ${MAX_STATEMENTS[toolName]})`,
    );
  // Ten more entries of the same catalog file cost no more statements.
  for (const toolName of ["layout_report", "diagram_read"]) {
    const few = await cost(toolName, { documentId: narrow });
    console.log(
      JSON.stringify({ narrow: toolName, breakdown: breakdown[toolName] }),
    );
    checkOnce(toolName);
    assert.equal(
      measured[toolName],
      few,
      `${toolName}: 13 entries ${measured[toolName]}, 3 entries ${few}`,
    );
  }
  // DG-331: find's catalog verb (the former catalog_search).
  const catalogCost = await cost("find", { verb: "catalog", query: "Azure" });
  console.log(
    JSON.stringify({
      statementsPerCall: { findCatalog: catalogCost },
      breakdown: breakdown.find,
    }),
  );
  checkOnce("find");
  assert.ok(
    catalogCost <= MAX_STATEMENTS.findCatalog,
    `find (verb catalog) sent ${catalogCost} statements (at most ${MAX_STATEMENTS.findCatalog})`,
  );
  // DG-331 (review): find for words that are only in documents' bodies,
  // never in a title. Before DG-481 a title pass found no title hit and the
  // whole search filled the same page, so this was the path that could load
  // and authorize every candidate twice in one call (measured 2026-11-12:
  // 49 statements with three documents and with ten). DG-481's ranked
  // search has no title pass: the body query finds them (measured
  // 2026-12-01: 31). Three documents hold the word. Ten saves here run this
  // API key into the MCP request limit (429). Saved after every call above,
  // so their counts are unchanged.
  const bodyOnly = [];
  for (let n = 1; n <= 3; n++)
    bodyOnly.push(
      await save(
        `Network overview ${n}`,
        `diagram: "1"\ntitle: Network\nzones:\n  - id: edge\n    owner: customer\n    kind: on-prem\n    title: edge\n    children:\n      - id: q1\n        title: Quokkafjord relay\n      - id: q2\n        title: Gateway\nflows:\n  - from: q1\n    to: q2\n`,
      ),
    );
  const bodyArgs = { verb: "search", query: "Quokkafjord" };
  const bodyPage = await tool("find", bodyArgs);
  assert.deepEqual(
    bodyPage.items.map((item) => item.id).sort(),
    [...bodyOnly].sort(),
    JSON.stringify(bodyPage),
  );
  assert.equal(bodyPage.nextCursor, null, JSON.stringify(bodyPage));
  const bodyCost = await cost("find", bodyArgs);
  console.log(
    JSON.stringify({
      statementsPerCall: { findBodyOnly: bodyCost },
      breakdown: breakdown.find,
    }),
  );
  checkOnce("find");
  checkSearchQueries("find (body words only)");
  assert.ok(
    bodyCost <= MAX_STATEMENTS.find,
    `find (body words only) sent ${bodyCost} statements (at most ${MAX_STATEMENTS.find})`,
  );
});
