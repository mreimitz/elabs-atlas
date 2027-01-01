import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { identityAdapter } from "../../server/managed/composition.mjs";
import { managedRouteFragments } from "../../server/managed/routes/index.mjs";
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import { identityHarness } from "./helpers/identity-harness.mjs";

/**
 * DG-64 step 3: every route the managed server mounts refuses the same way.
 *
 * The route list is the server's own (`managedRouteFragments`, the table
 * `routes/index.mjs` compiles), so a route added later is checked without
 * editing this file. Each route and method is called over real HTTP on a
 * managed server whose identity is the real Entra identity over the isolated
 * signed-token harness and in-memory storage (identity-harness.mjs), and
 * whose every other dependency is a probe: any call to one of its methods is
 * recorded and fails. So a refusal proven here happened before any service
 * was consulted, and "nothing written" means no service was reached at all.
 *
 *   a. no session cookie and no bearer key: 401 `authentication-required`,
 *      except the public routes in PUBLIC, each with its reason, and the
 *      three in LINK_CREDENTIAL, whose own test holds them to more;
 *   b. unsafe methods with a valid session but a missing or wrong Origin, or
 *      a missing or wrong X-CSRF-Token: 403 `csrf-invalid`, no service
 *      reached (LINK_CREDENTIAL again in its own test);
 *   c. every id parameter (a `{...Id}` segment) with a non-canonical value:
 *      400 or 404 and no service reached; `..` and an encoded slash never
 *      reach a route at all (the foundation's 400 and 401);
 *   d. every GET and HEAD with an unknown query key: 400, no service
 *      reached, except the routes in NO_QUERY, each with its reason.
 *
 * (c) and (d) send each route a request that is valid apart from the one
 * thing under test: canonical ids and, for a route that needs a query or a
 * body to get past its own input checks, the minimal one in VALID_INPUT. A
 * control per route proves that request reaches a service: with a valid
 * session, Origin and CSRF token it is neither 401, nor 403 `csrf-invalid`,
 * nor a 400 (or, on a route with ids, a 404) answered before any service.
 * So a 400 in (c) or (d) is the refusal under test, not an input check that
 * would refuse the valid request too; a new route that needs input fails
 * the control by name until its VALID_INPUT entry is added.
 *
 * `/mcp` is outside the table and checked on its own. What this file cannot
 * show: cross-person authorization (one person reading or changing another's
 * resource) is decided by the services and the database policy, which are
 * probes here; that is the job of the database suites (scripts/integration/).
 */

const ORIGIN = "https://atlas.example.test";
const WRONG_ORIGIN = "https://evil.example.test";
const SESSION_COOKIE = "__Host-atlas_session";
const CSRF_COOKIE = "__Host-atlas_csrf";
const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const ROUTES = managedRouteFragments.flat();
const key = (route) => `${route.method} ${route.name}`;
const label = (route) => `${route.method} ${route.path} (${route.name})`;

/**
 * (a) Routes reached without a session, keyed `METHOD name`, with the status
 * they answer instead of 401 and why that is right. Everything else under
 * `/api` is 401 without a cookie. (The public surface outside the route
 * table, health, version, static files, is checked in its own test below.)
 */
const PUBLIC = Object.freeze({
  "GET auth-login": {
    status: 302,
    reason:
      "Starts sign-in: redirects to the tenant authorize endpoint with a login binding cookie (docs/managed-server.md, served routes).",
  },
  "POST auth-logout": {
    status: 403,
    code: "csrf-invalid",
    reason:
      "Checks the exact Origin before the session, so a request without one is 403 and never clears cookies (docs/managed-server.md, served routes; docs/managed-identity.md, logout).",
  },
});

/**
 * Routes whose only credential is the one-time token in their own path, keyed
 * `METHOD name`, with the one service call that decides the token and why a
 * session is not asked for. (a) and (b) leave exactly these to "a link route"
 * below, which proves what stands in for them: the request reaches that one
 * call and nothing else, the call is given the token and the file only, and a
 * browser's session, Origin or CSRF token changes neither the call nor the
 * answer. With no ambient credential there is nothing to forge.
 */
const LINK_TOKEN = "T".repeat(43);
const LINK_CREDENTIAL = Object.freeze({
  "PUT design-transfer-put": {
    service: "dependencies.designTransfers.authorizeReceive",
    reason:
      "A program without a session sends a theme package's files over a link made for one person's API key (routes/design-transfers.mjs, DG-551); the service decides the token before the body is read.",
  },
  "PUT table-import-transfer-part": {
    service: "dependencies.tableImportTransfers.openPart",
    reason:
      "A program without a session sends the parts of an Excel or CSV file over a link made for one person's API key (routes/table-import-transfers.mjs, DG-592); the service decides the token before the body is read.",
    cases: [
      { token: LINK_TOKEN, number: "1" },
      { token: LINK_TOKEN, number: "x" },
    ],
  },
  "GET design-transfer-get": {
    service: "dependencies.designTransfers.give",
    reason:
      "A program without a session fetches a theme package's files over a link made for one person's API key (routes/design-transfers.mjs, DG-551); the service decides the token and gives each file once.",
  },
});

/**
 * Non-id path parameters, keyed `METHOD name`, with why they are not ids.
 * Every other parameter must be named `...Id` and is held to (c).
 */
const NON_ID_PARAMS = Object.freeze({
  "GET catalog-design-art-read": {
    params: ["slug", "file"],
    reason:
      "A design's slug and an artwork file name (routes/catalog.mjs), not resource ids; the foundation still refuses `..` and encoded slashes.",
  },
  "GET catalog-design-font-read": {
    params: ["file"],
    reason:
      "A font file name, its content hash and extension (routes/catalog.mjs, DG-549), not a resource id; the foundation still refuses `..` and encoded slashes.",
  },
  "GET design-system-get": {
    params: ["system"],
    reason:
      "A theme package's document ID or base, the built-in design system (routes/personal.mjs, DG-603), checked against exactly those two forms after the session check; the foundation still refuses `..` and encoded slashes.",
  },
  "GET design-system-export": {
    params: ["system"],
    reason:
      "A theme package's document ID or base, as on design-system-get (routes/personal.mjs, DG-607), checked against exactly those two forms after the session check; the foundation still refuses `..` and encoded slashes.",
  },
  "GET mcp-skill-download": {
    params: ["skill"],
    reason:
      "A skill's name (routes/mcp-skills.mjs, DG-333), lowercase words joined by hyphens, checked before any service; the foundation still refuses `..` and encoded slashes.",
  },
  "PUT table-import-part": {
    params: ["number"],
    reason:
      "The part's number in the file, from 1 (routes/table-imports.mjs, DG-592), not a resource id; any other value is refused before the service.",
  },
  "PUT table-import-transfer-part": {
    params: ["token", "number"],
    reason:
      "The link's secret token, and the part's number in the file, from 1 (routes/table-import-transfers.mjs, DG-592), not resource ids; the service answers any other value as an unknown link, and the foundation still refuses `..` and encoded slashes.",
  },
  "PUT design-transfer-put": {
    params: ["token", "file"],
    reason:
      "The link's secret token, and `bundle` or a picture's SHA-256 (routes/design-transfers.mjs, DG-551), not resource ids; the service answers any other value as an unknown link, and the foundation still refuses `..` and encoded slashes.",
  },
  "GET design-transfer-get": {
    params: ["token", "file"],
    reason:
      "The link's secret token, and `bundle` or a picture's SHA-256 (routes/design-transfers.mjs, DG-551), not resource ids; the service answers any other value as an unknown link, and the foundation still refuses `..` and encoded slashes.",
  },
});

/**
 * (d) GET routes that take no query and ignore the query string, keyed
 * `METHOD name`, each with why. A new GET route is held to (d).
 */
const NO_QUERY = Object.freeze({
  "GET session": {
    reason:
      "Session v2 takes no query and reads no input from it (routes/session.mjs); it answers only the caller's own session.",
  },
  "HEAD session": {
    reason:
      "The HEAD form of Session v2, the same handler: it takes no query and reads no input from it (routes/session.mjs).",
  },
  "GET auth-csrf": {
    reason:
      "Returns the session's own CSRF token; it takes no query and reads no input from it (routes/auth.mjs getCsrf).",
  },
  "GET auth-callback": {
    reason:
      "The provider's redirect target: Entra adds parameters (for example `session_state`) beyond `code` and `state`, so unknown keys cannot be refused (docs/managed-identity.md, callback).",
  },
});

/**
 * The minimal valid input of a route whose own input checks refuse a
 * request without it, keyed `METHOD name`: `query` (without `?`), a JSON
 * `body` and/or `headers`. Every case sends it, so the refusal in (c) and
 * (d) is the one under test; the control proves it is enough.
 */
const SOME_ID = "0b6c1a52-3f0e-4c8a-9d2b-7e5f4a3c2b1d";
const ONE_TIME = { "idempotency-key": "5d1e7c3a-8b2f-4e6d-a9c0-1f2e3d4c5b6a" };
const A_DOWNLOAD = { format: "xlsx", columns: "all", audience: "customer" };
const VALID_INPUT = Object.freeze({
  "GET documents-list": { query: "view=mine" },
  "GET component-matches": { query: "view=mine" },
  "GET proposals-list": { query: "view=mine" },
  "GET folder-principals-search": { query: "query=ada" },
  // DG-585: the people picker of a person cell needs its search text.
  "GET table-people": { query: "q=ada" },
  "POST table-offer-dismiss": {
    body: { key: "supplier", table: "11111111-1111-4111-8111-111111111111" },
  },
  // DG-585 gap G1: rows by id; ids stands alone (no view, filter, sort, after or limit).
  "GET table-rows-list": { query: `ids=${SOME_ID}` },
  "GET documents-search": { query: "query=ada" },
  "GET admin-directory-search": { query: "query=ada" },
  // DG-499: `from` is required; `to` is optional (clamped by the service).
  "GET admin-audit-list": {
    query: "from=2026-01-01T00%3A00%3A00Z&to=2026-01-02T00%3A00%3A00Z",
  },
  "GET documents-compare": {
    query: `baseRevisionId=${SOME_ID}&targetRevisionId=${SOME_ID}`,
  },
  "GET documents-history-compare": { query: `from=${SOME_ID}&to=${SOME_ID}` },
  "GET folder-publications-list": { query: "role=requester" },
  "GET stats-views": { query: `documentIds=${SOME_ID}` },
  "GET story-contract": { query: "template=story" },
  "GET stories-thumbnail": { query: "scene=intro" },
  "GET stories-render-image": { query: "token=conformance" },
  // DG-593: exactly one of revisionId and publicationId.
  "GET chart-rows": { query: `revisionId=${SOME_ID}` },
  "GET charts-render-image": { query: "token=conformance" },
  "GET diagrams-render-image": { query: "token=conformance" },
  "GET whiteboard-export-link": { query: "token=conformance" },
  // DG-543: the preview names the board to merge into.
  "GET whiteboard-merge-preview": { query: `targetDocumentId=${SOME_ID}` },
  "GET design-drafts-preview-page": {
    query: `design=${SOME_ID}&sample=${SOME_ID}&scheme=light`,
  },
  "GET design-drafts-preview-pdf": {
    query: `design=${SOME_ID}&sample=${SOME_ID}&scheme=light`,
  },
  "GET link-info": { query: "url=https%3A%2F%2Fexample.com%2F" },
  "GET theme-artwork-read": { query: `image=sha256:${"a".repeat(64)}` },
  "GET theme-fonts-read": { query: `font=sha256:${"a".repeat(64)}` },
  "GET mcp-skill-download": { params: { skill: "atlas" } },
  // DG-607: the export names its one format.
  "GET design-system-export": { query: "format=design-md" },
  "PUT profile-write": { body: { displayName: "Ada" } },
  "PUT avatar-write": { body: { data: "AAAA" } },
  "PUT document-watch-set": { body: { state: "watching" } },
  "PUT me-notification-settings-set": { body: { offEvents: [] } },
  "PUT me-pins-set": { body: { items: [] } },
  // DG-610: the brand settings write needs its If-Match and both settings.
  "PUT admin-brand-settings-update": {
    headers: { "if-match": `"${"A".repeat(43)}"` },
    body: { offBrandPublic: false, folderSystemsPublic: false },
  },
  "POST image-assets-promote": { headers: ONE_TIME },
  "POST design-systems-publish": {
    headers: ONE_TIME,
    body: {
      submittedRevisionId: SOME_ID,
      expectedPublicationId: null,
      summary: "Next version",
    },
  },
  // DG-609: an import names its format, its new name and label, and the file.
  "POST design-systems-import": {
    body: {
      format: "design-md",
      name: "imported",
      label: "Imported",
      text: "# Imported\n",
    },
  },
  "POST design-drafts-checks-confirm": { body: { keys: "all" } },
  "POST template-review-stories": { body: { documentIds: [SOME_ID] } },
  "PUT design-draft-samples": { body: { documentIds: [SOME_ID] } },
  "POST stories-pdf": { body: { acknowledgeUngoverned: true } },
  "POST whiteboard-export-create": {
    body: {
      acknowledgeUngoverned: true,
      format: "png",
      theme: "light",
      scope: { type: "board" },
      scale: 1,
    },
  },
  "POST whiteboard-merges-start": {
    body: { sourceDocumentId: SOME_ID, targetDocumentId: SOME_ID },
  },
  "POST document-lock-answer": {
    body: { requestedBy: SOME_ID, handOver: true },
  },
  // A multipart form (a string body is sent as it is).
  "POST feedback-submit": {
    headers: {
      ...ONE_TIME,
      "content-type": "multipart/form-data; boundary=conformance",
    },
    body: [
      "--conformance",
      'Content-Disposition: form-data; name="feedback"',
      "",
      "{}",
      "--conformance",
      'Content-Disposition: form-data; name="screenshot"; filename="s.png"',
      "Content-Type: image/png",
      "",
      "png",
      "--conformance--",
      "",
    ].join("\r\n"),
  },
  // DG-584: every rows write carries at least one row.
  "POST table-rows-add": { body: { rows: [{ cells: {} }] } },
  "PATCH table-rows-change": {
    body: { rows: [{ rowId: SOME_ID, version: 1, cells: {} }] },
  },
  "DELETE table-rows-delete": { body: { rows: [{ rowId: SOME_ID }] } },
  // DG-615: an erase names at least one row; dryRun keeps the control safe.
  "POST table-rows-erase": {
    body: { rows: [{ rowId: SOME_ID }], dryRun: true },
  },
  // DG-615: an answers erase names its answers or all; dryRun keeps the
  // control safe. The administrator's erase takes dryRun only.
  "POST me-answers-erase": { body: { all: true, dryRun: true } },
  "POST admin-users-answers-erase": { body: { dryRun: true } },
  // DG-590: an answer needs its request's id; changing one takes none.
  "POST form-answer-send": { headers: ONE_TIME, body: { answers: {} } },
  "PUT form-answer-change": { body: { answers: {} } },
  // DG-594: a restore names its scope and the change to go back to.
  "POST table-restore": { body: { scope: "table", seq: 1, dryRun: true } },
  // DG-585: the deleted rows need no input; one page of one row, the
  // changes route's query, keeps the control's request minimal.
  "GET table-deleted-rows": { query: "limit=1" },
  // DG-589: where the table is now; the stream form needs its own header.
  "GET table-changes": { query: "limit=1" },
  // An undelete names at least one row; dryRun keeps the control safe.
  "POST table-rows-undelete": { body: { ids: [SOME_ID], dryRun: true } },
  // DG-591: a download names its format, columns and audience.
  "POST table-download-plan": { body: A_DOWNLOAD },
  "POST workbook-download-plan": { body: A_DOWNLOAD },
  "POST table-download-rows": { body: A_DOWNLOAD },
  "PUT document-download-setting-set": { body: { downloadAllowed: true } },
  // DG-592: an import names its file first; a part is raw bytes under its number.
  "POST table-import-start": {
    headers: ONE_TIME,
    body: { fileName: "Budget.xlsx", bytes: 10 },
  },
  "POST table-import-commit": { headers: ONE_TIME, body: { name: "Budget" } },
  "PUT table-import-part": {
    params: { number: "1" },
    headers: { "content-type": "application/octet-stream" },
    body: "x",
  },
  "PUT table-import-transfer-part": {
    params: { token: LINK_TOKEN, number: "1" },
    headers: { "content-type": "application/octet-stream" },
    body: "x",
  },
  "POST admin-announcements-send": { headers: ONE_TIME },
  "POST admin-announcements-home": { headers: ONE_TIME },
});

/**
 * The control (a valid request gets past authentication) is skipped only
 * here, each with why; (a) to (d) still apply.
 */
const NO_CONTROL = Object.freeze({
  "GET auth-callback": {
    reason:
      "Authenticates by its login binding, not by a session, so a session alone is 401 by design.",
  },
  "POST auth-logout": {
    reason:
      "A valid logout revokes the session every other case uses; managed-auth-routes.test.mjs proves it.",
  },
});

/**
 * Service calls a route may make before it validates its input, keyed by
 * the probe path, each with why. The probe answers them as described; every
 * other service call fails the case.
 */
const PRE_CHECKS = Object.freeze({
  "dependencies.admin.gate": {
    reason:
      "Administration routes decide the administrator gate before any parameter, query, header or body, so a non-administrator gets 404 for every request (routes/admin.mjs order). Answered here as for an administrator so the input checks after it run.",
    answer: async () => undefined,
  },
});

/** Every service call any probe received, oldest first. */
const calls = [];

class ProbeError extends Error {
  constructor(path) {
    super(`conformance probe reached ${path}`);
    this.name = "ConformanceProbe";
  }
}

/**
 * A dependency that answers every property with another probe and fails
 * every call, recording its path (a pre-check is recorded and answered).
 * `then` and symbols stay undefined so an awaited probe is not taken for a
 * promise; `overrides` gives fixed values (MCP needs a string tenant).
 */
function probe(path, overrides = {}) {
  return new Proxy(function () {}, {
    get(_, name) {
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (typeof name === "symbol" || name === "then" || name === "toJSON")
        return undefined;
      return probe(`${path}.${name}`);
    },
    has: () => true,
    apply(_, __, args) {
      calls.push({ path, args });
      if (Object.hasOwn(PRE_CHECKS, path)) return PRE_CHECKS[path].answer();
      throw new ProbeError(path);
    },
  });
}

/** Service calls since `from`, other than the declared pre-checks. */
const reached = (from = 0) =>
  calls
    .slice(from)
    .map((entry) => entry.path)
    .filter((path) => !Object.hasOwn(PRE_CHECKS, path));

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-route-conformance-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist/assets"), { recursive: true });
  await writeFile(
    join(dir, "dist/index.html"),
    '<!doctype html><script type="module" src="/assets/app.js"></script>',
  );
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  await writeFile(join(dir, "dist/assets/app.js"), "console.log('Atlas');");
  return join(dir, "dist");
}

async function running(t, dependencies) {
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: await fixture(t), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          let code;
          try {
            code = JSON.parse(text).code ?? JSON.parse(text).error?.data?.code;
          } catch {
            code = undefined;
          }
          resolve({ status: res.statusCode, headers: res.headers, code });
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * A managed server over probes with one signed-in person. The identity is
 * the real one; `count` tallies its calls. `mcp` is absent unless given.
 */
async function world(t, { mcp } = {}) {
  const harness = identityHarness();
  const login = await harness.login();
  const identityCalls = [];
  const real = identityAdapter(harness.identity, harness.config);
  const identity = Object.freeze(
    Object.fromEntries(
      Object.entries(real).map(([name, value]) => [
        name,
        typeof value === "function"
          ? (...args) => {
              identityCalls.push(name);
              return value(...args);
            }
          : value,
      ]),
    ),
  );
  const dependencies = new Proxy(
    { identity, ...(mcp ? { mcp: mcp() } : {}) },
    {
      get(target, name) {
        if (Object.hasOwn(target, name)) return target[name];
        if (typeof name === "symbol" || name === "then" || name === "toJSON")
          return undefined;
        // Absent, not probed: a render grant or MCP would change the route.
        if (name === "mcp" || name === "renderGrants") return undefined;
        return probe(`dependencies.${name}`);
      },
    },
  );
  const port = await running(t, dependencies);
  return {
    port,
    session: login.cookies[0].value,
    csrf: login.cookies[1].value,
    identityCalls,
  };
}

const signedIn = ({ session, csrf }) => ({
  cookie: `${SESSION_COOKIE}=${session}; ${CSRF_COOKIE}=${csrf}`,
});
const verified = (env) => ({
  ...signedIn(env),
  origin: ORIGIN,
  "x-csrf-token": env.csrf,
});

const PARAM = /\{([A-Za-z0-9]+)\}/g;
const paramNames = (route) =>
  [...route.path.matchAll(PARAM)].map((match) => match[1]);

/**
 * A concrete target, every parameter a fresh canonical UUID unless given here
 * or in the route's VALID_INPUT `params` (a non-id parameter's valid value).
 */
const target = (route, given = {}) => {
  const values = { ...VALID_INPUT[key(route)]?.params, ...given };
  return route.path.replace(PARAM, (_, name) =>
    Object.hasOwn(values, name) ? values[name] : randomUUID(),
  );
};

/** The route's declared valid query appended to a target (`extra` after it). */
const withQuery = (route, path, extra) => {
  const query = [VALID_INPUT[key(route)]?.query, extra].filter(Boolean);
  return query.length ? `${path}?${query.join("&")}` : path;
};

/**
 * The request a route case sends: where the route takes a body, its
 * VALID_INPUT body (or `{}`), JSON with an explicit length.
 */
function send(route, headers = {}) {
  const input = VALID_INPUT[key(route)] ?? {};
  if (!route.maxBodyBytes)
    return { method: route.method, headers: { ...input.headers, ...headers } };
  const body =
    typeof input.body === "string"
      ? input.body
      : JSON.stringify(input.body ?? {});
  return {
    method: route.method,
    // An explicit length: Node sends a DELETE body without framing otherwise.
    headers: {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(body)),
      ...input.headers,
      ...headers,
    },
    body,
  };
}

const describe = (response, from) => {
  const services = reached(from);
  return `${response.status}${response.code ? ` ${response.code}` : ""}${
    services.length ? `, reached ${services.join(", ")}` : ""
  }`;
};

/** Fails once, listing every route that broke the rule. */
function report(failures, rule) {
  assert.deepEqual(
    failures,
    [],
    `${failures.length} route case(s) break ${rule}:\n  ${failures.join("\n  ")}`,
  );
}

test("the route table is enumerated and every exception names a mounted route", () => {
  // The server mounts far more than the six sign-in routes; an empty or
  // truncated list would make every check below vacuous.
  assert.ok(ROUTES.length >= 200, `only ${ROUTES.length} routes enumerated`);
  const mounted = new Set(ROUTES.map(key));
  assert.equal(mounted.size, ROUTES.length, "route keys are unique");
  for (const [name, list] of Object.entries({
    PUBLIC,
    LINK_CREDENTIAL,
    NON_ID_PARAMS,
    NO_QUERY,
    NO_CONTROL,
    VALID_INPUT,
  }))
    for (const [entry, value] of Object.entries(list)) {
      assert.ok(mounted.has(entry), `${name} names no mounted route: ${entry}`);
      // VALID_INPUT entries are inputs, not exceptions: they need no reason.
      if (name !== "VALID_INPUT")
        assert.ok(
          value.reason?.length > 20,
          `${name} ${entry} gives no reason`,
        );
    }
  for (const route of ROUTES) {
    const declared = NON_ID_PARAMS[key(route)]?.params ?? [];
    for (const name of paramNames(route))
      assert.ok(
        name.endsWith("Id") || declared.includes(name),
        `${label(route)}: parameter {${name}} is neither an id ({...Id}) nor listed in NON_ID_PARAMS with a reason`,
      );
    for (const name of declared)
      assert.ok(
        paramNames(route).includes(name),
        `NON_ID_PARAMS ${key(route)} lists {${name}}, which the route does not have`,
      );
  }
  // Three routes, by name: a fourth is a decision of its own, not a new line.
  assert.deepEqual(Object.keys(LINK_CREDENTIAL), [
    "PUT design-transfer-put",
    // DG-592: the parts of an Excel or CSV import.
    "PUT table-import-transfer-part",
    "GET design-transfer-get",
  ]);
  for (const entry of Object.keys(LINK_CREDENTIAL))
    assert.ok(!PUBLIC[entry], `${entry} is in PUBLIC and LINK_CREDENTIAL`);
  for (const entry of Object.keys(NO_QUERY))
    assert.match(entry, /^(GET|HEAD) /, `NO_QUERY ${entry} is not a read`);
  for (const [entry, input] of Object.entries(VALID_INPUT)) {
    assert.ok(
      ["query", "body", "headers", "params"].some(
        (part) => input[part] !== undefined,
      ),
      `VALID_INPUT ${entry} gives no query, body, headers or params`,
    );
    const route = ROUTES.find((candidate) => key(candidate) === entry);
    // A given parameter is a non-id one NON_ID_PARAMS declares.
    for (const name of Object.keys(input.params ?? {}))
      assert.ok(
        NON_ID_PARAMS[entry]?.params.includes(name),
        `VALID_INPUT ${entry}: {${name}} is not a declared non-id parameter`,
      );
    if (input.body !== undefined)
      assert.ok(
        route?.maxBodyBytes,
        `VALID_INPUT ${entry}: route takes no body`,
      );
  }
});

test("(a) every mounted route refuses a request without a session cookie or bearer key", async (t) => {
  const env = await world(t);
  const failures = [];
  for (const route of ROUTES) {
    if (LINK_CREDENTIAL[key(route)]) continue;
    const from = calls.length;
    // The full valid input, query included: no part of it may act as a credential.
    const response = await call(
      env.port,
      withQuery(route, target(route)),
      send(route),
    );
    const expected = PUBLIC[key(route)] ?? {
      status: 401,
      code: "authentication-required",
    };
    if (
      response.status !== expected.status ||
      // A HEAD answer has no body to carry the code.
      (expected.code &&
        route.method !== "HEAD" &&
        response.code !== expected.code) ||
      // Pre-checks count too: nothing at all runs without a credential.
      calls.length !== from
    )
      failures.push(
        `${label(route)}: ${describe(response, from)}${
          calls.length !== from && !reached(from).length
            ? `, reached ${calls
                .slice(from)
                .map((entry) => entry.path)
                .join(", ")}`
            : ""
        }, expected ${expected.status}${
          expected.code ? ` ${expected.code}` : ""
        }${PUBLIC[key(route)] ? " (PUBLIC)" : ""}`,
      );
  }
  report(failures, "(a) no credentials: 401");
});

test("(b) every unsafe route refuses a missing or wrong Origin or CSRF token and writes nothing", async (t) => {
  const env = await world(t);
  const variants = [
    ["no Origin", { "x-csrf-token": env.csrf }],
    ["wrong Origin", { origin: WRONG_ORIGIN, "x-csrf-token": env.csrf }],
    ["no CSRF token", { origin: ORIGIN }],
    ["wrong CSRF token", { origin: ORIGIN, "x-csrf-token": "W".repeat(43) }],
    [
      "the CSRF cookie's name as the token",
      { origin: ORIGIN, "x-csrf-token": CSRF_COOKIE },
    ],
  ];
  const failures = [];
  let unsafe = 0;
  for (const route of ROUTES.filter((route) => UNSAFE.has(route.method))) {
    unsafe++;
    if (LINK_CREDENTIAL[key(route)]) continue;
    for (const [what, headers] of variants) {
      const from = calls.length;
      const response = await call(
        env.port,
        target(route),
        send(route, { ...signedIn(env), ...headers }),
      );
      // Pre-checks count too: nothing at all runs before the CSRF check.
      if (
        response.status !== 403 ||
        response.code !== "csrf-invalid" ||
        calls.length !== from
      )
        failures.push(
          `${label(route)} with ${what}: ${describe(response, from)}${
            calls.length !== from && !reached(from).length
              ? `, reached ${calls
                  .slice(from)
                  .map((entry) => entry.path)
                  .join(", ")}`
              : ""
          }, expected 403 csrf-invalid and no service call`,
        );
    }
  }
  assert.ok(unsafe >= 100, `only ${unsafe} unsafe routes enumerated`);
  report(failures, "(b) Origin and CSRF: 403");
});

test("a link route is decided by its token alone: one service call, the same with and without a session", async (t) => {
  const env = await world(t);
  const files = ["bundle", "a".repeat(64)].map((file) => ({
    token: LINK_TOKEN,
    file,
  }));
  const variants = [
    ["no credential", {}],
    ["a session cookie only", signedIn(env)],
    [
      "a session and a wrong Origin",
      { ...signedIn(env), origin: WRONG_ORIGIN },
    ],
    [
      "a session and a wrong CSRF token",
      { ...signedIn(env), origin: ORIGIN, "x-csrf-token": "W".repeat(43) },
    ],
    ["a full session", verified(env)],
    ["a bearer key", { authorization: "Bearer x" }],
  ];
  for (const [entry, { service, cases = files }] of Object.entries(
    LINK_CREDENTIAL,
  )) {
    const route = ROUTES.find((candidate) => key(candidate) === entry);
    for (const given of cases) {
      const answers = new Set();
      for (const [what, headers] of variants) {
        const from = calls.length;
        const response = await call(
          env.port,
          target(route, given),
          send(route, headers),
        );
        assert.deepEqual(
          calls.slice(from),
          [{ path: service, args: [given] }],
          `${label(route)} with ${what}: one call, what the path names only`,
        );
        assert.equal(response.headers["set-cookie"], undefined);
        answers.add(`${response.status} ${response.code}`);
      }
      assert.equal(answers.size, 1, `${label(route)}: ${[...answers]}`);
    }
  }
  assert.deepEqual(env.identityCalls, [], "no session or key is looked at");
});

for (const [name, params] of [
  ["design-transfer-put", { token: LINK_TOKEN, file: "bundle" }],
  ["table-import-transfer-part", { token: LINK_TOKEN, number: "1" }],
])
  test(`${name} answers a refused token before any of the body arrives`, async (t) => {
    const env = await world(t);
    const route = ROUTES.find((candidate) => candidate.name === name);
    const from = calls.length;
    const status = await new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: env.port,
          path: target(route, params),
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "content-length": "1000",
          },
          agent: false,
        },
        (res) => {
          resolve(res.statusCode);
          req.destroy();
        },
      );
      req.on("error", reject);
      // The headers only: an answer that waited for the body would never come.
      req.flushHeaders();
      t.after(() => req.destroy());
      setTimeout(
        () => reject(new Error("no answer while the body is outstanding")),
        5000,
      ).unref();
    });
    assert.ok(status >= 400, `refused, not ${status}`);
    assert.deepEqual(
      calls.slice(from).map(({ path }) => path),
      [LINK_CREDENTIAL[key(route)].service],
    );
  });

test("(c) every id parameter refuses a non-canonical value before any service", async (t) => {
  const env = await world(t);
  const failures = [];
  let checked = 0;
  for (const route of ROUTES) {
    const headers = UNSAFE.has(route.method) ? verified(env) : signedIn(env);
    const ids = paramNames(route).filter((name) => name.endsWith("Id"));
    for (const name of paramNames(route)) {
      const cases = [
        // `..` is refused by requestPath (400) before any route matches.
        ["`..`", "..", [400]],
        // A percent-encoded slash is never a route: the raw target must
        // equal the decoded path, else the foundation 401 (docs/
        // managed-server.md, route matching).
        ["an encoded slash", `${randomUUID()}%2F${randomUUID()}`, [401]],
        ...(ids.includes(name)
          ? [
              ["an uppercase UUID", randomUUID().toUpperCase(), [400, 404]],
              ["a short string", "abc", [400, 404]],
              [
                "a UUID without hyphens",
                randomUUID().replaceAll("-", ""),
                [400, 404],
              ],
            ]
          : []),
      ];
      for (const [what, value, allowed] of cases) {
        checked++;
        const from = calls.length;
        const response = await call(
          env.port,
          withQuery(route, target(route, { [name]: value })),
          send(route, headers),
        );
        if (!allowed.includes(response.status) || reached(from).length)
          failures.push(
            `${label(route)} with {${name}} ${what}: ${describe(response, from)}, expected ${allowed.join(" or ")} and no service call`,
          );
      }
    }
  }
  assert.ok(checked >= 500, `only ${checked} parameter cases ran`);
  report(failures, "(c) canonical ids");
});

test("(d) every GET and HEAD route refuses an unknown query key before any service", async (t) => {
  const env = await world(t);
  const failures = [];
  const reads = ROUTES.filter((route) =>
    ["GET", "HEAD"].includes(route.method),
  );
  for (const route of reads) {
    if (NO_QUERY[key(route)]) continue;
    const from = calls.length;
    const response = await call(
      env.port,
      withQuery(route, target(route), "conformanceProbe=1"),
      send(route, signedIn(env)),
    );
    if (response.status !== 400 || reached(from).length)
      failures.push(
        `${label(route)}: ${describe(response, from)}, expected 400 and no service call (or a NO_QUERY entry with its reason)`,
      );
  }
  report(failures, "(d) strict query");
});

test("control: the valid request (c) and (d) vary gets past authentication and the route's own input checks on every route", async (t) => {
  const env = await world(t);
  const failures = [];
  for (const route of ROUTES) {
    if (NO_CONTROL[key(route)]) continue;
    const headers = UNSAFE.has(route.method) ? verified(env) : signedIn(env);
    const from = calls.length;
    const response = await call(
      env.port,
      withQuery(route, target(route)),
      send(route, headers),
    );
    // Answered before any service, a 400 would make (c) and (d) vacuous,
    // and on a route with ids so would a 404.
    const early =
      !reached(from).length &&
      (response.status === 400 ||
        (response.status === 404 &&
          paramNames(route).some((name) => name.endsWith("Id"))));
    if (response.status === 401 || response.code === "csrf-invalid" || early)
      failures.push(
        `${label(route)}: ${describe(response, from)}${
          early ? " before any service (add its VALID_INPUT entry)" : ""
        }`,
      );
  }
  report(failures, "the control (the refusals above would be vacuous)");
});

test("the public surface outside the route table is only health, version, static files, two named 404s and the foundation 401", async (t) => {
  const env = await world(t);
  const cases = [
    // Liveness and the release version are public by design.
    ["/health/live", 200],
    ["/api/version", 200],
    // Readiness is public but 503 until real identity, policy and store
    // probes report ready (probes here are not).
    ["/health/ready", 503],
    // The app shell and its static assets carry no user data.
    ["/", 200],
    ["/assets/app.js", 200],
    // Uploaded catalog images are database content: a session is required.
    ["/icons/custom/logo.svg", 401],
    // Unmounted /api paths and methods keep the foundation 401 (no 405, no
    // 404), so a probe reveals nothing.
    ["/api/v1/not-a-route", 401],
    ["/api/v1/folders", 401, "DELETE"],
    ["/API/v1/folders", 401],
    // The local operations namespace belongs to the Docker Desktop wrapper:
    // an explicit 404 on this deployment, so Settings can explain it.
    ["/api/v1/local-operations", 404, "GET", "not-found"],
    ["/api/v1/local-operations/backups", 404, "GET", "not-found"],
    ["/api/v1/local-operations/backups", 404, "POST", "not-found"],
    // Below /mcp only the endpoint itself exists.
    ["/mcp/x", 404, "POST", "not-found"],
    ["/mcp/tools/list", 404, "GET", "not-found"],
  ];
  for (const [path, status, method = "GET", code] of cases) {
    const from = calls.length;
    const response = await call(env.port, path, { method });
    assert.equal(response.status, status, `${method} ${path}`);
    if (code) assert.equal(response.code, code, `${method} ${path} code`);
    // Readiness asks the dependencies' own health probes, nothing else.
    const services = reached(from).filter(
      (service) => path !== "/health/ready" || !service.endsWith(".health"),
    );
    assert.deepEqual(services, [], `${method} ${path} reached no service`);
  }
  // Readiness probes the identity's health; nothing authenticates.
  assert.deepEqual(
    env.identityCalls.filter((name) => name !== "health"),
    [],
    "no identity call without a cookie",
  );
});

test("/mcp answers 503 while MCP is disabled, before any credential is looked at", async (t) => {
  const env = await world(t);
  const from = calls.length;
  for (const headers of [{}, signedIn(env), { authorization: "Bearer x" }]) {
    const response = await call(env.port, "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: "{}",
    });
    assert.equal(response.status, 503);
    assert.equal(response.code, "mcp-disabled");
  }
  assert.deepEqual(reached(from), []);
  assert.deepEqual(env.identityCalls, [], "the session cookie is never read");
});

test("/mcp answers 401 without a bearer key when enabled and never authenticates the session cookie", async (t) => {
  const bearer = [];
  const adapter = () => {
    const paged = { tenantId: "11111111-1111-4111-8111-111111111111" };
    return mcpAdapter({
      reads: probe("mcp.reads", paged),
      writes: probe("mcp.writes"),
      history: probe("mcp.history"),
      deletions: probe("mcp.deletions", paged),
      personal: probe("mcp.personal", paged),
      proposals: probe("mcp.proposals", paged),
      moves: probe("mcp.moves"),
      authenticateBearer: async (secret) => {
        bearer.push(secret);
        throw Object.assign(new Error("refused"), {
          name: "IdentityError",
          code: "authentication-required",
        });
      },
    });
  };
  const env = await world(t, { mcp: adapter });
  const from = calls.length;
  for (const headers of [{}, signedIn(env)]) {
    const response = await call(env.port, "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    });
    assert.equal(response.status, 401);
    assert.match(response.headers["www-authenticate"] ?? "", /^Bearer /);
    assert.equal(response.headers["set-cookie"], undefined);
  }
  assert.deepEqual(bearer, [], "no bearer key, no key lookup");
  assert.deepEqual(reached(from), []);
  assert.deepEqual(env.identityCalls, [], "the session cookie is never read");
});
