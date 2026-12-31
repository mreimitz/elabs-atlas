import { assertIllustrationRuntimeTree } from "./managed-illustration-runtime-allowlist.mjs";
import assert from "node:assert/strict";
import { testImageTags } from "../server/local-settings.mjs";
import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import {
  BACKUP_ONLY_MODULES,
  DEVELOPMENT_ONLY_MODULES,
  ILLUSTRATION_RUNTIME_ENTRIES,
  RUNTIME_BROWSER_ONLY_PACKAGES,
  RUNTIME_DEPENDENCIES,
  RUNTIME_NESTED_PACKAGES,
  runtimeImportGraph,
  runtimeServerModules,
  sharedSpecRuntimeFiles,
  starterContentFiles,
  starterDesignContent,
  starterProjectFiles,
  starterProductFiles,
} from "./build-managed.mjs";

/**
 * Local image smoke. Runs only local containers on a throwaway internal Docker
 * network, never pushes, deploys or contacts a tenant, and removes exactly the
 * containers and network it created on every path.
 */
const exec = promisify(execFile);
// The default tag is `pnpm image:managed`'s (the pack's local settings).
const tag = process.argv[2] ?? testImageTags().managed;
const run = `${process.pid}-${randomBytes(4).toString("hex")}`;
const name = `${testImageTags().managed}-${run}`;
const label = `atlas.smoke=${run}`;
const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const owned = { containers: [], networks: [] };

// Per-step watchdog: no docker command may block the smoke forever. A hung
// daemon call fails with a clear message and the cleanup path still runs.
const STEP_TIMEOUT_MS = 120_000;
const REMOVE_TIMEOUT_MS = 60_000;
function stepTimeout(args) {
  return args[0] === "rm" || (args[0] === "network" && args[1] === "rm")
    ? REMOVE_TIMEOUT_MS
    : STEP_TIMEOUT_MS;
}
async function docker(...args) {
  const timeout = stepTimeout(args);
  try {
    const { stdout } = await exec("docker", args, {
      maxBuffer: 8_000_000,
      timeout,
      killSignal: "SIGKILL",
    });
    return stdout.trim();
  } catch (error) {
    if (error.killed)
      throw new Error(
        `Watchdog: "docker ${args.slice(0, 2).join(" ")}" gave no completion within ${timeout / 1000}s (Docker Desktop may be wedged); failing the smoke and running bounded cleanup`,
        { cause: error },
      );
    throw error;
  }
}
// Streams a tar of the migration runner into a created (not started)
// container's writable layer; no host bind mount is involved.
async function copyRunnerInto(container) {
  await new Promise((resolve, reject) => {
    const tar = spawn(
      "tar",
      ["-cf", "-", "-C", repoRoot, "scripts/migrate-managed.mjs"],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const cp = spawn("docker", ["cp", "-", `${container}:/app`], {
      stdio: ["pipe", "inherit", "inherit"],
    });
    const timer = globalThis.setTimeout(() => {
      tar.kill("SIGKILL");
      cp.kill("SIGKILL");
      reject(
        new Error(
          `Watchdog: "docker cp" gave no completion within ${STEP_TIMEOUT_MS / 1000}s`,
        ),
      );
    }, STEP_TIMEOUT_MS);
    tar.stdout.pipe(cp.stdin);
    tar.on("error", reject);
    cp.on("error", reject);
    cp.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`docker cp exited ${code}`));
    });
  });
}
const hardened = [
  "--read-only",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
];
async function startContainer(container, args) {
  owned.containers.push(container);
  await docker(
    "run",
    "--detach",
    "--name",
    container,
    "--label",
    label,
    ...args,
  );
}
async function inContainer(container, script, env = {}) {
  const flags = Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
  return docker(
    "exec",
    ...flags,
    container,
    "node",
    "--input-type=module",
    "-e",
    script,
  );
}
async function cleanup() {
  const failures = [];
  for (const container of owned.containers.splice(0).reverse())
    await docker("rm", "--force", "--volumes", container).catch((error) => {
      failures.push(container);
      console.error(String(error.message).split("\n")[0]);
    });
  for (const network of owned.networks.splice(0))
    await docker("network", "rm", network).catch(() => failures.push(network));
  if (failures.length) {
    console.error(
      `Smoke cleanup left behind (remove manually, label ${label}): ${failures.join(", ")}`,
    );
    process.exitCode = 1;
  }
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void cleanup().finally(() => process.exit(130));
  });

// Shared in-container HTTP helper: no smoke container publishes a port.
const httpHelper = `
const base = 'http://127.0.0.1:' + (process.env.SMOKE_PORT ?? process.env.PORT);
const request = (path, options = {}) =>
  fetch(base + path, { redirect: 'manual', ...options, signal: AbortSignal.timeout(5000) });
async function waitLive() {
  for (let attempt = 0; ; attempt++) {
    try { if ((await request('/health/live')).status === 200) return; } catch {}
    if (attempt === 60) throw new Error('liveness timeout');
    await new Promise((r) => setTimeout(r, 250));
  }
}`;

// Runtime allowlist, asserted inside the real image.
const allowlistScript = `
import assert from 'node:assert/strict';
import fs from 'node:fs';
const expectedDirect = JSON.parse(process.env.SMOKE_RUNTIME_DEPENDENCIES);
assert.notEqual(process.getuid(), 0);
assert.deepEqual(JSON.parse(fs.readFileSync('/app/dist/.atlas-managed-build.json', 'utf8')), { version: 1, mode: 'managed' });
assert.deepEqual(fs.readdirSync('/app').sort(), ['.managed', 'dist', 'node_modules', 'schema', 'server', 'src', 'starter-content']);
${assertIllustrationRuntimeTree.toString()}
assertIllustrationRuntimeTree(fs, assert, '/app', JSON.parse(process.env.SMOKE_ILLUSTRATION_FILES), JSON.parse(process.env.SMOKE_SHARED_SPEC_FILES));
// DG-109: exactly the repository's starter YAML (and, DG-140, the Markdown templates, and,
// DG-263, the Atlas project's files, and, DG-259, the starter products), nothing else
// under starter-content/.
const starterFiles = fs.readdirSync('/app/starter-content', { recursive: true, withFileTypes: true })
  .filter((e) => !e.isDirectory())
  .map((e) => (e.parentPath + '/' + e.name).slice('/app/starter-content/'.length))
  .sort();
assert.deepEqual(starterFiles, JSON.parse(process.env.SMOKE_STARTER_CONTENT));
assert.ok(starterFiles.includes('examples/lakehouse-aws.yaml'), 'starter content must ship');
assert.deepEqual(fs.readdirSync('/app/.managed'), ['content-engine.mjs']);
assert.deepEqual(fs.readdirSync('/app/schema'), ['managed-api.v1.json']);
assert.deepEqual(fs.readdirSync('/app/server').sort(), ['authoring-guidance.mjs', 'catalog-core.mjs', 'catalog-hierarchy.mjs', 'compose-edits.mjs', 'managed', 'tables-and-keys-erd.mjs']);
// pnpm dev:managed's development identity provider never ships.
const developmentOnly = JSON.parse(process.env.SMOKE_DEVELOPMENT_ONLY_MODULES);
assert.ok(developmentOnly.includes('server/managed/dev-identity.mjs'));
for (const file of developmentOnly) assert.equal(fs.existsSync('/app/' + file), false, file + ' must not ship');
// The nightly backup export (every person's documents, backup credential) never ships in the runtime image.
const backupOnly = JSON.parse(process.env.SMOKE_BACKUP_ONLY_MODULES);
assert.ok(backupOnly.includes('server/managed/backup-export-services.mjs'));
assert.ok(backupOnly.includes('server/managed/backup-store.mjs'));
for (const file of backupOnly) assert.equal(fs.existsSync('/app/' + file), false, file + ' must not ship');
for (const file of fs.readdirSync('/app/server/managed', { recursive: true }))
  assert.ok(!/(^|\\/)backup-[^/]*\\.mjs$/.test(file), file + ' must not ship');
for (const file of fs.readdirSync('/app/server/managed', { recursive: true })) {
  const full = '/app/server/managed/' + file;
  if (fs.statSync(full).isDirectory()) continue;
  // The one data file RUNTIME_ALLOWLIST names under server/managed (DG-108 catalog curation).
  assert.match(file, /^(?:[a-z0-9-]+\\/)*[a-z0-9-]+\\.mjs$|^migrations\\/\\d{3}-[a-z0-9-]+\\.sql$|^catalog-curation-baseline\\.json$/, file);
}
for (const file of ['/app', '/app/server/managed/start.mjs', '/app/node_modules/pg/package.json', '/app/dist/index.html'])
  assert.equal(fs.statSync(file).uid, 0, file + ' must be root-owned');
assert.throws(() => fs.accessSync('/app/server/managed/start.mjs', fs.constants.W_OK));
// node_modules: flat (except the DG-399 nested pairs below), exactly the production closure of
// the declared runtime packages.
const top = [];
for (const entry of fs.readdirSync('/app/node_modules')) {
  if (entry.startsWith('@')) for (const sub of fs.readdirSync('/app/node_modules/' + entry)) top.push(entry + '/' + sub);
  else top.push(entry);
}
const manifest = (name) => JSON.parse(fs.readFileSync('/app/node_modules/' + name + '/package.json', 'utf8'));
const reached = new Set();
const pending = [...expectedDirect];
const browserOnly = JSON.parse(process.env.SMOKE_RUNTIME_BROWSER_ONLY_PACKAGES);
while (pending.length) {
  const name = pending.pop();
  if (reached.has(name)) continue;
  const installed = top.includes(name);
  const pkg = installed ? manifest(name) : null;
  if (!installed) { if (expectedDirect.includes(name)) assert.fail('missing runtime package ' + name); continue; }
  reached.add(name);
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    // DG-397 B2: a browser-only package (RUNTIME_BROWSER_ONLY_PACKAGES) is never staged.
    if (browserOnly.includes(dep)) continue;
    assert.ok(top.includes(dep), name + ' needs ' + dep);
    pending.push(dep);
  }
  for (const dep of Object.keys({ ...pkg.optionalDependencies, ...pkg.peerDependencies })) pending.push(dep);
}
for (const name of browserOnly) assert.equal(top.includes(name), false, name + ' is browser-only and must not ship');
assert.deepEqual(top.filter((n) => !reached.has(n)), [], 'unreachable packages');
const devOnly = /^(?:vite|typescript|typescript-eslint|eslint|prettier|esbuild|rollup|tailwindcss|react|react-dom|monaco-editor|elkjs|lucide-react|@vitejs\\/.*|@tailwindcss\\/.*|@types\\/.*|@eslint\\/.*|@elabs-ai\\/.*|@xyflow\\/.*)$/;
assert.deepEqual(top.filter((n) => devOnly.test(n)), [], 'dev/frontend packages present');
// DG-399: a nested install exists only for an exact RUNTIME_NESTED_PACKAGES pair (a second
// version under its one consumer), holds exactly those packages at those versions, and nests
// nothing further.
const nestedPairs = JSON.parse(process.env.SMOKE_RUNTIME_NESTED_PACKAGES);
const splitId = (id) => [id.slice(0, id.lastIndexOf('@')), id.slice(id.lastIndexOf('@') + 1)];
const nestedUnder = new Map();
for (const pair of nestedPairs) {
  const [consumer, consumerVersion] = splitId(pair.consumer);
  const [name, version] = splitId(pair.package);
  assert.equal(manifest(consumer).version, consumerVersion, pair.consumer);
  assert.equal(manifest(consumer + '/node_modules/' + name).version, version, pair.package + ' under ' + pair.consumer);
  assert.notEqual(manifest(name).version, version, pair.package + ' needs no nesting');
  nestedUnder.set(consumer, [...(nestedUnder.get(consumer) ?? []), name].sort());
}
for (const name of top) {
  const nestedDir = '/app/node_modules/' + name + '/node_modules';
  if (!nestedUnder.has(name)) { assert.equal(fs.existsSync(nestedDir), false, name); continue; }
  const inner = [];
  for (const entry of fs.readdirSync(nestedDir)) {
    if (entry.startsWith('@')) for (const sub of fs.readdirSync(nestedDir + '/' + entry)) inner.push(entry + '/' + sub);
    else inner.push(entry);
  }
  assert.deepEqual(inner.sort(), nestedUnder.get(name), name);
  for (const entry of inner) assert.equal(fs.existsSync(nestedDir + '/' + entry + '/node_modules'), false, name + '/' + entry);
}
let files = 0;
function scan(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = dir + '/' + e.name;
    const app = !p.startsWith('/app/node_modules/');
    assert.ok(!/(^|\\/)(\\.git|\\.claude|\\.github|\\.codex|\\.agents|\\.local|\\.env[^/]*|\\.npmrc|planning|workspace|catalog|__fixtures__|__tests__)(\\/|$)/.test(p), p);
    // DG-397: better-auth's OAuth helper modules carry "credentials" in their
    // names; they are code, exempt by exact path only.
    const codeNamedCredentials = /^\\/app\\/node_modules\\/@better-auth\\/core\\/(?:dist\\/oauth2\\/(?:basic-credentials|client-credentials-token)\\.(?:mjs|d\\.mts)|src\\/oauth2\\/(?:basic-credentials|client-credentials-token)\\.ts)$/.test(p);
    assert.ok(codeNamedCredentials || !/(\\.pem|\\.key|id_rsa[^/]*|credentials[^/]*|pnpm-lock\\.yaml)$/i.test(p), p);
    if (app) {
      // Only the top-level src tree was already proven to be the exact native
      // closure above. Strip that prefix alone; nested src and all other
      // forbidden directories remain forbidden, including inside this closure.
      const checkedSource = p === '/app/src' || p.startsWith('/app/src/');
      const privacyPath = checkedSource ? p.slice('/app/src'.length) : p.slice(5);
      assert.ok(!/(^|\\/)(docs|tests?|scripts|src|public|patches)(\\/|$)/.test(privacyPath), p);
      assert.ok(!/\\.(ts|tsx|test\\.mjs|spec\\.mjs)$/.test(p), p);
    }
    if (e.isDirectory()) scan(p);
    else {
      files++;
      if (app && /\\.(m?js|json|html)$/.test(p)) {
        const text = fs.readFileSync(p, 'utf8');
        assert.ok(!text.includes('title: Lakehouse on AWS'), p);
        assert.ok(!text.includes('ATLAS_DEV_IDENTITY'), p + ' must not carry the development identity');
      }
    }
  }
}
scan('/app');
console.log(JSON.stringify({ files, runtimePackages: top.length }));
`;

const staticScript = `
import assert from 'node:assert/strict';
import { lookup } from 'node:dns/promises';
${httpHelper}
await waitLive();
await assert.rejects(lookup('registry.npmjs.org'), 'no egress');
assert.equal((await request('/health/ready')).status, 503);
const shell = await request('/');
assert.equal(shell.status, 200);
const html = await shell.text();
assert.match(html, /<div id="root"><\\/div>/);
const asset = html.match(/src="(\\/assets\\/[^"]+\\.js)"/)?.[1];
assert.ok(asset, 'Built HTML must reference a production JS asset');
assert.equal((await request(asset)).status, 200);
assert.equal((await request('/favicon.svg')).status, 200);
assert.equal((await request('/viewer.template.json')).status, 200);
assert.equal((await request('/viewer.live.json')).status, 200);
assert.equal((await request('/viewer.chart.json')).status, 200);
assert.equal((await request('/viewer.table.json')).status, 200);
for (const path of ['/api/session', '/api/workspace/tree', '/api/catalog/all']) {
  const response = await request(path);
  assert.ok([401, 403, 503].includes(response.status), path + ' returned ' + response.status);
  assert.match(response.headers.get('content-type') ?? '', /application\\/json/);
}
// Hosted MCP without composed services: GET is 405 (POST only), a POST is
// 503 mcp-disabled, and nothing else under /mcp exists.
const getMcp = await request('/mcp');
assert.equal(getMcp.status, 405);
assert.equal(getMcp.headers.get('allow'), 'POST');
const mcp = await request('/mcp', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
});
assert.equal(mcp.status, 503, 'Local MCP leaked: ' + mcp.status);
assert.equal((await mcp.json()).error.data.code, 'mcp-disabled');
assert.equal((await request('/mcp/tools', { method: 'POST' })).status, 404);
for (const path of [
  '/.git/config',
  '/.env',
  '/.atlas-managed-build.json',
  '/workspace/examples/lakehouse-aws.yaml',
  '/catalog/.folders.yaml',
  '/server/managed/start.mjs',
  '/src/illustration/authoring/index.mjs',
  '/src/illustration/kit/scene.mjs',
  '/src/illustration/figure/build.mjs',
  '/node_modules/pg/package.json',
  '/schema/managed-api.v1.json',
  '/docs/managed-server.md',
])
  assert.ok([400, 404].includes((await request(path)).status), path + ' must be rejected or absent');
`;

const unconfiguredScript = `
import assert from 'node:assert/strict';
${httpHelper}
await waitLive();
assert.equal((await request('/health/ready')).status, 503);
for (const path of ['/api/session', '/api/v1/folders', '/api/auth/login', '/api/auth/csrf']) {
  const response = await request(path);
  assert.ok([401, 503].includes(response.status), path + ' returned ' + response.status);
  assert.match(response.headers.get('content-type') ?? '', /application\\/json/);
}
`;

// POST /mcp cases shared by the configured runs with and without the switch.
const mcpRequests = `
const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
const mcpWith = (headers) => request('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: ping });
const mcpCases = [
  ['no bearer', {}],
  ['malformed bearer', { Authorization: 'Bearer not-an-atlas-key' }],
  ['session cookie only', { Cookie: '__Host-atlas_session=' + 'A'.repeat(43) }],
  ['unknown key', { Authorization: 'Bearer atlas_' + 'A'.repeat(64) }],
];`;

const configuredScript = `
import assert from 'node:assert/strict';
import { lookup } from 'node:dns/promises';
${httpHelper}
await waitLive();
// No egress: the identity provider cannot be resolved, so it is never contacted.
await assert.rejects(lookup('login.microsoftonline.com'));
// Real PostgreSQL store and policy probes pass; the identity probe cannot,
// so readiness fails closed and protected routes stay refused.
assert.equal((await request('/health/ready')).status, 503);
assert.equal((await request('/api/session')).status, 401);
assert.equal((await request('/api/v1/folders')).status, 401);
assert.equal((await request('/api/v1/me/api-keys')).status, 401, 'key routes need a session');
const login = await request('/api/auth/login');
assert.equal(login.status, 503, 'login without a reachable identity provider');
assert.equal(login.headers.get('location'), null);
// The hosted MCP operator switch (ATLAS_MCP_ENABLED) is not set: off by
// default, so every POST is 503 mcp-disabled, a well-formed key included,
// before any credential is examined.
${mcpRequests}
for (const [label, headers] of mcpCases) {
  const refused = await mcpWith(headers);
  assert.equal(refused.status, 503, '/mcp ' + label + ' returned ' + refused.status);
  assert.equal(refused.headers.get('www-authenticate'), null, label);
  const body = await refused.json();
  assert.equal(body.jsonrpc, '2.0', label);
  assert.equal(body.error.data.code, 'mcp-disabled', label);
}
assert.equal((await request('/mcp')).status, 405);
`;

// The same configuration with ATLAS_MCP_ENABLED=true: hosted MCP is composed
// and only a personal API key authenticates. Without a bearer, with a
// malformed one, with only a cookie and with a well-formed unknown key it is
// the one 401, before any directory call.
const mcpEnabledScript = `
import assert from 'node:assert/strict';
${httpHelper}
await waitLive();
assert.equal((await request('/health/ready')).status, 503);
assert.equal((await request('/api/v1/me/api-keys')).status, 401, 'key routes need a session');
${mcpRequests}
for (const [label, headers] of mcpCases) {
  const refused = await mcpWith(headers);
  assert.equal(refused.status, 401, '/mcp ' + label + ' returned ' + refused.status);
  assert.match(refused.headers.get('www-authenticate') ?? '', /^Bearer /, label);
  const body = await refused.json();
  assert.equal(body.jsonrpc, '2.0', label);
  assert.equal(body.error.data.code, 'authentication-required', label);
}
assert.equal((await request('/mcp')).status, 405);
`;

// Uses the image's own modules against the real migrated database. The
// identity seam is the documented programmatic test hook of
// composeManagedServices; no environment variable can select it.
const compositionScript = `
import assert from 'node:assert/strict';
import * as oidc from 'openid-client';
import { loadManagedConfig } from '/app/server/managed/config.mjs';
import { composeManagedServices } from '/app/server/managed/composition.mjs';
import { createManagedServer, shutdownManagedServer } from '/app/server/managed/app.mjs';
const engine = await import('/app/.managed/content-engine.mjs');
assert.equal(typeof engine.checkText, 'function');
assert.equal(typeof engine.parseArchYaml, 'function');
const config = loadManagedConfig();
const silent = () => {};
// This container runs without ATLAS_MCP_ENABLED: the switch is off.
assert.equal(config.services.mcpEnabled, false, 'hosted MCP is off by default');
const real = composeManagedServices({ services: config.services, readinessCacheMs: 0, logger: silent });
assert.deepEqual({ ...real.status }, { store: 'configured', identity: 'configured', cursors: 'configured', apiKeys: 'configured', mcp: 'disabled' });
assert.equal(typeof real.dependencies.apiKeys?.create, 'function', 'key routes composed');
assert.equal(real.dependencies.mcp, undefined, 'hosted MCP not composed while the switch is off');
assert.deepEqual(real.credentialRevocations.kinds(), ['api-key']);
assert.equal(await real.dependencies.store.health(), true, 'store probe');
assert.equal(await real.dependencies.policy.health(), true, 'policy probe');
assert.equal(await real.dependencies.identity.health(), false, 'identity probe without provider');
await real.close();
async function serve(dependencies, check) {
  const server = await createManagedServer({ config: { ...config, port: 0, host: '127.0.0.1' }, dependencies, logger: silent, probeTimeoutMs: 5000 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.SMOKE_PORT = String(server.address().port);
  try { await check(); } finally { delete process.env.SMOKE_PORT; await shutdownManagedServer(server); }
}
${httpHelper.replace("const base =", "const baseOf = () =>").replace("fetch(base + path", "fetch(baseOf() + path")}
// A locally constructed client configuration (no discovery request) with
// the tenant's expected endpoints; the identity module checks it as usual.
const issuerClient = (c) =>
  new oidc.Configuration(
    {
      issuer: c.issuer,
      authorization_endpoint: 'https://login.microsoftonline.com/' + c.tenantId + '/oauth2/v2.0/authorize',
      token_endpoint: 'https://login.microsoftonline.com/' + c.tenantId + '/oauth2/v2.0/token',
      jwks_uri: 'https://login.microsoftonline.com/' + c.tenantId + '/discovery/v2.0/keys',
    },
    c.clientId,
    { client_secret: c.clientSecret, id_token_signed_response_alg: 'RS256' },
    oidc.ClientSecretPost(c.clientSecret),
  );
const seamed = composeManagedServices({
  services: config.services, readinessCacheMs: 0, logger: silent,
  seams: { oidcConfigurationFactory: async (c) => issuerClient(c), directory: { ready: async () => true, inspect: async () => { throw new Error('unused'); } } },
});
await serve(seamed.dependencies, async () => {
  const ready = await request('/health/ready');
  assert.equal(ready.status, 200, 'composed readiness');
  assert.deepEqual(await ready.json(), { status: 'ready', mode: 'managed', mcp: 'disabled' });
  assert.equal((await request('/api/session')).status, 401, 'no cookie stays 401');
  assert.equal((await request('/api/v1/folders')).status, 401, 'domain routes stay refused');
  const mcp = await request('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer atlas_' + 'A'.repeat(64) }, body: '{}' });
  assert.equal(mcp.status, 503);
  assert.equal((await mcp.json()).error.data.code, 'mcp-disabled');
});
await seamed.close();
// The switch on (the composition input of ATLAS_MCP_ENABLED=true): composed,
// readiness says so, and a bearer is required.
const switched = composeManagedServices({
  services: { ...config.services, mcpEnabled: true }, readinessCacheMs: 0, logger: silent,
  seams: { oidcConfigurationFactory: async (c) => issuerClient(c), directory: { ready: async () => true, inspect: async () => { throw new Error('unused'); } } },
});
assert.equal(switched.status.mcp, 'enabled');
assert.equal(typeof switched.dependencies.mcp?.authenticate, 'function', 'hosted MCP composed');
await serve(switched.dependencies, async () => {
  const ready = await request('/health/ready');
  assert.equal(ready.status, 200, 'composed readiness with MCP');
  assert.equal((await ready.json()).mcp, 'enabled');
  const mcp = await request('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(mcp.status, 401);
});
await switched.close();
// Without a cursor keyring the policy probe fails and the reads stay absent.
const keyless = composeManagedServices({
  services: { ...config.services, cursorKeys: null }, readinessCacheMs: 0, logger: silent,
  seams: { oidcConfigurationFactory: async (c) => issuerClient(c), directory: { ready: async () => true, inspect: async () => { throw new Error('unused'); } } },
});
assert.equal(keyless.status.cursors, 'unconfigured');
assert.equal(await keyless.dependencies.policy.health(), false, 'policy probe without cursor keys');
await serve(keyless.dependencies, async () => {
  assert.equal((await request('/health/ready')).status, 503, 'no cursor keys is not ready');
});
await keyless.close();
// Partial or invalid configuration fails closed.
const partial = composeManagedServices({
  services: { store: { ...config.services.store, tls: 'bogus' }, identity: { ...config.services.identity, clientSecret: '' } },
  logger: silent,
});
assert.deepEqual({ ...partial.status }, { store: 'invalid', identity: 'invalid', cursors: 'unconfigured', apiKeys: 'unconfigured', mcp: 'disabled' });
await serve(partial.dependencies, async () => {
  assert.equal((await request('/health/ready')).status, 503);
  assert.equal((await request('/api/auth/login')).status, 503);
});
const storeOnly = composeManagedServices({ services: { store: config.services.store, identity: null }, readinessCacheMs: 0, logger: silent });
assert.deepEqual({ ...storeOnly.status }, { store: 'configured', identity: 'unconfigured', cursors: 'unconfigured', apiKeys: 'unconfigured', mcp: 'disabled' });
await serve(storeOnly.dependencies, async () => {
  assert.equal((await request('/health/ready')).status, 503, 'store without identity is not ready');
});
await storeOnly.close();
console.log(JSON.stringify({ composedReady: true }));
`;

async function postgresImage() {
  const image = JSON.parse(await docker("image", "inspect", "postgres:16"))[0];
  const digest = image.RepoDigests.find((v) =>
    v.startsWith("postgres@sha256:"),
  );
  assert.ok(
    digest,
    "Resolved postgres:16 image digest required (pull it first)",
  );
  return digest;
}

let config;
const checks = [];
try {
  config = JSON.parse(await docker("image", "inspect", tag))[0];
  assert.equal(
    config.Config.User,
    "node",
    "Runtime must use an unprivileged user",
  );
  assert.deepEqual(config.Config.Cmd, ["node", "server/managed/start.mjs"]);
  checks.push("image-user-node");

  // Every smoke container runs on one throwaway internal network (no egress,
  // no published port, DNS pointed at nothing); HTTP checks run in-container.
  const network = `atlas-smoke-${run}`;
  owned.networks.push(network);
  await docker("network", "create", "--internal", "--label", label, network);
  const isolated = ["--network", network, "--dns", "127.0.0.1"];

  // 1. Unconfigured: static shell, fail-closed APIs, private paths, allowlist.
  await startContainer(name, [...hardened, ...isolated, tag]);
  await inContainer(name, staticScript);
  await inContainer(name, unconfiguredScript);
  const allowlist = JSON.parse(
    await inContainer(name, allowlistScript, {
      SMOKE_RUNTIME_DEPENDENCIES: JSON.stringify(RUNTIME_DEPENDENCIES),
      SMOKE_RUNTIME_NESTED_PACKAGES: JSON.stringify(RUNTIME_NESTED_PACKAGES),
      SMOKE_RUNTIME_BROWSER_ONLY_PACKAGES: JSON.stringify(
        RUNTIME_BROWSER_ONLY_PACKAGES,
      ),
      SMOKE_ILLUSTRATION_FILES: JSON.stringify(
        (await runtimeImportGraph(repoRoot, [...ILLUSTRATION_RUNTIME_ENTRIES]))
          .files,
      ),
      // DG-447: the shared spec modules the build stages on purpose for the managed server.
      SMOKE_SHARED_SPEC_FILES: JSON.stringify([
        ...(
          await sharedSpecRuntimeFiles({
            from: repoRoot,
            modules: await runtimeServerModules(repoRoot),
          })
        ).keys(),
      ]),
      SMOKE_DEVELOPMENT_ONLY_MODULES: JSON.stringify(DEVELOPMENT_ONLY_MODULES),
      SMOKE_BACKUP_ONLY_MODULES: JSON.stringify(BACKUP_ONLY_MODULES),
      SMOKE_STARTER_CONTENT: JSON.stringify(
        [
          ...(await starterContentFiles(repoRoot)).map((file) =>
            file.slice("workspace/".length),
          ),
          ...(await starterProjectFiles(repoRoot)),
          ...(await starterProductFiles()),
          // DG-447: the shipped designs the build generates into starter-content/ (DG-323).
          ...(await starterDesignContent(repoRoot)).keys(),
        ].sort(),
      ),
    }),
  );
  await docker("exec", name, ...config.Config.Healthcheck.Test.slice(1));
  const unconfiguredLogs = await docker("logs", name);
  assert.doesNotMatch(
    unconfiguredLogs,
    /managed-services-(composed|unavailable)/,
  );
  await docker("stop", "--time", "10", name);
  assert.equal(
    JSON.parse(await docker("inspect", name))[0].State.ExitCode,
    0,
    "SIGTERM must exit 0",
  );
  checks.push(
    "nonroot",
    "read-only-root-owned-app",
    "unconfigured-no-egress",
    "static-shell-assets-viewer",
    "live-200",
    "unconfigured-ready-503",
    "unconfigured-api-refused",
    "local-mcp-denied",
    "unconfigured-mcp-405-or-disabled",
    "private-paths-denied",
    "runtime-allowlist",
    "backup-modules-absent",
    "liveness-healthcheck",
    "sigterm-exit-0",
  );

  // 2. Configured against a throwaway PostgreSQL on the same internal network.
  const database = `${name}-pg`;
  const user = "atlas_smoke";
  const db = "atlas_smoke";
  const password = randomBytes(24).toString("hex");
  await startContainer(database, [
    ...isolated,
    "--env",
    `POSTGRES_USER=${user}`,
    "--env",
    `POSTGRES_PASSWORD=${password}`,
    "--env",
    `POSTGRES_DB=${db}`,
    await postgresImage(),
  ]);
  for (let attempt = 0; ; attempt++) {
    try {
      await docker(
        "exec",
        database,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        user,
        "-d",
        db,
      );
      break;
    } catch (error) {
      if (attempt === 120) throw error;
      await setTimeout(250);
    }
  }
  // The server and migrator share the database's network namespace, so the
  // connection is loopback (plain TCP is accepted only there) and no
  // container on this internal network has egress.
  const url = `postgresql://${user}:${password}@127.0.0.1:5432/${db}`;
  const migration = `${name}-migrate`;
  owned.containers.push(migration);
  // No host bind mount (they wedge Docker Desktop on macOS): create the
  // container, copy the real runner into its writable layer, then start it.
  await docker(
    "create",
    "--name",
    migration,
    "--label",
    label,
    "--network",
    `container:${database}`,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--env",
    `SMOKE_DATABASE_URL=${url}`,
    tag,
    "node",
    "--input-type=module",
    "-e",
    "import { migrateManaged } from '/app/scripts/migrate-managed.mjs'; console.log(JSON.stringify(await migrateManaged({ connectionString: process.env.SMOKE_DATABASE_URL, ssl: false })));",
  );
  await copyRunnerInto(migration);
  const migrated = await docker("start", "--attach", migration);
  assert.match(migrated, /^\{/, "migration result");
  const clientSecret = randomBytes(24).toString("hex");
  const cursorKey = randomBytes(32).toString("base64url");
  const apiKeyPepper = randomBytes(32).toString("base64url");
  const configured = `${name}-configured`;
  const configuredEnv = {
    ATLAS_DATABASE_URL: url,
    ATLAS_DATABASE_TLS: "disable",
    ATLAS_PUBLIC_ORIGIN: "https://atlas.smoke.invalid",
    ATLAS_ENTRA_TENANT_ID: randomUUID(),
    ATLAS_ENTRA_CLIENT_ID: randomUUID(),
    ATLAS_ENTRA_CLIENT_SECRET: clientSecret,
    ATLAS_CURSOR_KEYS: `smoke:${cursorKey}`,
    ATLAS_API_KEY_PEPPER: apiKeyPepper,
    ATLAS_ENTRA_MEMBERSHIP_MODE: "direct",
    ATLAS_ENTRA_READINESS_OBJECT_ID: randomUUID(),
    ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS: randomUUID(),
    ATLAS_SESSION_ABSOLUTE_MS: "28800000",
    ATLAS_SESSION_IDLE_MS: "3600000",
    ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS: "300000",
    ATLAS_LOGIN_ATTEMPT_TTL_MS: "600000",
    ATLAS_IDENTITY_NETWORK_TIMEOUT_MS: "2000",
    ATLAS_GRAPH_MAX_PAGES: "10",
    ATLAS_GRAPH_MAX_RESULTS: "1000",
    ATLAS_GRAPH_MAX_RESPONSE_BYTES: "1048576",
  };
  const envFlags = (env) =>
    Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
  // Without ATLAS_MCP_ENABLED: the hosted MCP switch is off by default.
  await startContainer(configured, [
    ...hardened,
    "--network",
    `container:${database}`,
    ...envFlags(configuredEnv),
    tag,
  ]);
  await inContainer(configured, configuredScript);
  const composed = JSON.parse(await inContainer(configured, compositionScript));
  assert.equal(composed.composedReady, true);
  await docker("stop", "--time", "10", configured);
  assert.equal(
    JSON.parse(await docker("inspect", configured))[0].State.ExitCode,
    0,
    "configured SIGTERM must exit 0",
  );
  const logs = await docker("logs", configured);
  assert.match(
    logs,
    /"event":"managed-services-composed","store":"configured","identity":"configured","cursors":"configured","apiKeys":"configured","mcp":"disabled"/,
  );
  assert.doesNotMatch(logs, /managed-services-unavailable|server-failed/);
  for (const secret of [password, clientSecret, cursorKey, apiKeyPepper])
    assert.ok(!logs.includes(secret), "logs must not contain secrets");

  // The same configuration with the operator switch on (its own port in the
  // shared network namespace): hosted MCP is composed and needs a key.
  const switchedOn = `${name}-mcp`;
  await startContainer(switchedOn, [
    ...hardened,
    "--network",
    `container:${database}`,
    ...envFlags({ ...configuredEnv, PORT: "5182", ATLAS_MCP_ENABLED: "true" }),
    tag,
  ]);
  await inContainer(switchedOn, mcpEnabledScript);
  await docker("stop", "--time", "10", switchedOn);
  assert.equal(
    JSON.parse(await docker("inspect", switchedOn))[0].State.ExitCode,
    0,
    "MCP-enabled SIGTERM must exit 0",
  );
  const switchedLogs = await docker("logs", switchedOn);
  assert.match(
    switchedLogs,
    /"event":"managed-services-composed","store":"configured","identity":"configured","cursors":"configured","apiKeys":"configured","mcp":"enabled"/,
  );
  assert.doesNotMatch(
    switchedLogs,
    /managed-services-unavailable|server-failed/,
  );
  for (const secret of [password, clientSecret, cursorKey, apiKeyPepper])
    assert.ok(!switchedLogs.includes(secret), "logs must not contain secrets");
  checks.push(
    "postgres-migrated-by-project-script",
    "composition-loads-runtime-dependencies",
    "no-egress",
    "configured-without-provider-ready-503",
    "store-probe-true",
    "policy-probe-true",
    "composed-ready-200-with-identity-seam",
    "partial-config-fails-closed",
    "store-only-not-ready",
    "no-cursor-keys-not-ready",
    "configured-api-refused",
    "configured-mcp-503-disabled-by-default",
    "mcp-switch-on-401-without-or-malformed-bearer",
    "readiness-reports-mcp-state",
    "api-keys-composed-mcp-only-with-switch",
    "logs-sanitized",
    "configured-sigterm-exit-0",
  );
  console.log(
    JSON.stringify(
      {
        image: tag,
        imageId: config.Id,
        imageSize: config.Size,
        runtimeFiles: allowlist.files,
        runtimePackages: allowlist.runtimePackages,
        migration: JSON.parse(migrated),
        checks,
      },
      null,
      2,
    ),
  );
} finally {
  await cleanup();
}
