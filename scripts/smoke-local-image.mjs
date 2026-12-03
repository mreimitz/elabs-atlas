#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { localImageTags } from "./image-labels.mjs";

/**
 * Local smoke of the atlas-local image (DG-528; `pnpm image:local`, after `pnpm image:managed`)
 * and of the one-file Docker Desktop stack it ships for, deploy/docker-desktop/compose.yaml.
 *
 *   node scripts/smoke-local-image.mjs [atlas-local tag] [atlas-ops tag]
 *
 * (defaults: `pnpm image:local`'s and `pnpm image:ops`'s test tags). It tags the two images
 * under the published names with a throwaway version (`ghcr.io/mreimitz/atlas-local:smoke-<run>`,
 * the same for atlas-ops), so the stack runs exactly as a person runs it, from images only, and
 * starts that file under a throwaway Compose project on a free 127.0.0.1 port (never 6181). It
 * then proves, from the host as a browser would:
 *   the stack came up from the images (every one-shot step exited 0, nothing was built);
 *   the app port is published on 127.0.0.1 only;
 *   GET / signs in automatically (sign-in, callback, session cookie) and serves the app;
 *   GET /api/me/profile answers "Local owner", with a name the person may change;
 *   PUT /api/me/profile without the CSRF token is refused, and with it changes the name;
 *   GET /health/ready answers 200; GET /api/version names the image's own release;
 *   the browser's backup and update services answer 503 `service-unavailable` (no operations
 *   service in this stack);
 *   after `down` and a second `up` (the secrets step re-run on its own volume), the stack is
 *   ready again, signs in again and keeps the changed name.
 * It never pushes, deploys or contacts a registry for the Atlas images, and removes exactly the
 * Compose project (containers, network, volumes) and the two tags it created on every path,
 * including failure and interrupt. Every docker step has a watchdog.
 */
const exec = promisify(execFile);
const defaults = localImageTags();
const localTag = process.argv[2] ?? defaults.local;
const opsTag = process.argv[3] ?? defaults.ops;
const run = `${process.pid}-${randomBytes(4).toString("hex")}`;
const project = `atlas-smoke-local-${run}`;
const version = `smoke-${run}`;
const published = {
  local: `ghcr.io/mreimitz/atlas-local:${version}`,
  ops: `ghcr.io/mreimitz/atlas-ops:${version}`,
};
const composeFile = fileURLToPath(
  new URL("../deploy/docker-desktop/compose.yaml", import.meta.url),
);
const owned = { tags: [], project: false };

// Per-step watchdog: no docker command may block the smoke forever. A hung daemon call fails
// with a clear message and the cleanup path still runs.
const STEP_TIMEOUT_MS = 120_000;
const UP_TIMEOUT_MS = 300_000;
const READY_TIMEOUT_MS = 180_000;
const watchdog = (args, timeout, error) =>
  new Error(
    `Watchdog: "docker ${args.slice(0, 2).join(" ")}" gave no completion within ${timeout / 1000}s (Docker Desktop may be wedged); failing the smoke and running bounded cleanup`,
    { cause: error },
  );
/** A docker command that must succeed; returns its trimmed stdout. */
async function docker(args, { timeout = STEP_TIMEOUT_MS, env } = {}) {
  try {
    const { stdout } = await exec("docker", args, {
      maxBuffer: 8_000_000,
      timeout,
      killSignal: "SIGKILL",
      env: env ? { ...process.env, ...env } : process.env,
    });
    return stdout.trim();
  } catch (error) {
    if (error.killed) throw watchdog(args, timeout, error);
    throw error;
  }
}

let port;
const composeEnv = () => ({ ATLAS_VERSION: version, ATLAS_PORT: String(port) });
const compose = (args, options = {}) =>
  docker(
    ["compose", "--project-name", project, "--file", composeFile, ...args],
    {
      ...options,
      env: composeEnv(),
    },
  );

async function cleanup() {
  const failures = [];
  if (owned.project) {
    owned.project = false;
    await compose([
      "down",
      "--volumes",
      "--remove-orphans",
      "--timeout",
      "10",
    ]).catch((error) => {
      failures.push(`compose project ${project}`);
      console.error(String(error.message).split("\n")[0]);
    });
  }
  for (const tag of owned.tags.splice(0))
    await docker(["image", "rm", tag]).catch(() => failures.push(tag));
  if (failures.length) {
    console.error(
      `Smoke cleanup left behind (remove manually): ${failures.join(", ")}`,
    );
    process.exitCode = 1;
  }
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void cleanup().finally(() => process.exit(130));
  });

/** A free port on the host's loopback (released before Compose binds it). */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port: free } = server.address();
      server.close(() => resolve(free));
    });
  });
}

// The browser's view: requests go to 127.0.0.1, named as the configured origin
// (http://localhost:<port>), with a cookie jar of the names and values only.
const jar = new Map();
const origin = () => `http://localhost:${port}`;
function send(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          host: `localhost:${port}`,
          accept: "text/html,application/json",
          ...(cookie ? { cookie } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        timeout: 30_000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          for (const line of res.headers["set-cookie"] ?? []) {
            const [pair, ...attributes] = line.split(";");
            const at = pair.indexOf("=");
            const name = pair.slice(0, at).trim();
            const value = pair.slice(at + 1).trim();
            const expired = attributes.some((a) =>
              /^\s*max-age=0\s*$/i.test(a),
            );
            if (expired || value === "") jar.delete(name);
            else jar.set(name, value);
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("timeout", () =>
      req.destroy(new Error(`${method} ${path} timed out`)),
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const json = (response, what) => {
  try {
    return JSON.parse(response.text);
  } catch {
    throw new Error(
      `${what}: not JSON (${response.status}): ${response.text.slice(0, 200)}`,
    );
  }
};

/** GET / as a browser: follows the sign-in redirects, which must stay on the origin. */
async function openApp() {
  let path = "/";
  const hops = [];
  for (let i = 0; i < 10; i += 1) {
    const response = await send("GET", path);
    hops.push(`${response.status} ${path.split("?")[0]}`);
    if (response.status < 300 || response.status >= 400)
      return { response, hops };
    const next = new URL(response.headers.location, origin());
    assert.equal(
      next.origin,
      origin(),
      `redirect left the origin: ${next.href}`,
    );
    path = `${next.pathname}${next.search}`;
  }
  throw new Error(`GET / redirected more than 10 times: ${hops.join(", ")}`);
}

async function waitReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let last = "no answer";
  while (Date.now() < deadline) {
    const response = await send("GET", "/health/ready").catch((error) => ({
      status: 0,
      text: error.message,
    }));
    if (response.status === 200) return response;
    last = `${response.status} ${String(response.text).slice(0, 200)}`;
    await sleep(2_000);
  }
  throw new Error(
    `/health/ready did not answer 200 within ${READY_TIMEOUT_MS / 1000}s: ${last}`,
  );
}

/** Every one-shot step exited 0 and the long-running services are up. */
async function checkSteps() {
  const rows = (await compose(["ps", "--all", "--format", "json"]))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const state = Object.fromEntries(
    rows.map((row) => [row.Service, `${row.State}:${row.ExitCode}`]),
  );
  assert.deepEqual(state, {
    setup: "exited:0",
    secrets: "exited:0",
    db: "running:0",
    "db-roles-init": "exited:0",
    migrate: "exited:0",
    "db-grants": "exited:0",
    atlas: "running:0",
  });
}

async function up() {
  owned.project = true;
  await compose(["up", "--detach", "--quiet-pull"], { timeout: UP_TIMEOUT_MS });
  await waitReady();
  await checkSteps();
}

async function diagnostics() {
  const ps = await compose(["ps", "--all"]).catch(() => "(compose ps failed)");
  const logs = await compose(["logs", "--no-color", "--tail", "30"]).catch(
    () => "(compose logs failed)",
  );
  console.error(`${ps}\n${logs}`.slice(-8_000));
}

const checks = [];
try {
  for (const tag of [localTag, opsTag])
    await docker(["image", "inspect", "--format", "{{.Id}}", tag]).catch(() =>
      docker(["pull", "--quiet", tag], { timeout: UP_TIMEOUT_MS }),
    );
  const image = JSON.parse(await docker(["image", "inspect", localTag]))[0];
  const env = Object.fromEntries(
    (image.Config.Env ?? []).map((entry) => {
      const at = entry.indexOf("=");
      return [entry.slice(0, at), entry.slice(at + 1)];
    }),
  );
  assert.equal(image.Config.User, "node");
  assert.equal(env.ATLAS_DEV_IDENTITY, "1");
  assert.equal(env.ATLAS_RELEASE_VERSION, env.ATLAS_VERSION);
  checks.push("image-user-node", "image-release-name-is-its-version");

  owned.tags.push(published.local);
  await docker(["tag", localTag, published.local]);
  owned.tags.push(published.ops);
  await docker(["tag", opsTag, published.ops]);
  port = await freePort();
  assert.notEqual(port, 6181);

  // The file itself, as Compose reads it: nothing to build.
  const config = JSON.parse(await compose(["config", "--format", "json"]));
  for (const [name, service] of Object.entries(config.services))
    assert.equal(service.build, undefined, name);
  checks.push("compose-builds-nothing");

  try {
    await up();
  } catch (error) {
    await diagnostics();
    throw error;
  }
  checks.push("stack-up-from-images", "one-shot-steps-exited-0", "ready-200");
  assert.equal(
    await compose(["port", "atlas", "8080"]),
    `127.0.0.1:${port}`,
    "the app port is published on 127.0.0.1 only",
  );
  checks.push("port-on-loopback-only");

  const opened = await openApp();
  assert.equal(opened.response.status, 200, opened.hops.join(", "));
  assert.match(String(opened.response.headers["content-type"]), /^text\/html/);
  assert.ok(jar.has("__Host-atlas_session"), "GET / set the session cookie");
  assert.ok(
    opened.hops.some((hop) => hop.startsWith("302 /api/auth/login")),
    `GET / went through sign-in: ${opened.hops.join(", ")}`,
  );
  checks.push("automatic-sign-in-sets-session");

  const profile = await send("GET", "/api/me/profile");
  assert.equal(profile.status, 200, profile.text);
  const owner = json(profile, "GET /api/me/profile");
  assert.equal(owner.displayName, "Local owner");
  assert.equal(owner.nameEditable, true);
  checks.push("profile-local-owner");

  const csrf = await send("GET", "/api/auth/csrf", {
    headers: { origin: origin() },
  });
  assert.equal(csrf.status, 200, csrf.text);
  const { token } = json(csrf, "GET /api/auth/csrf");
  assert.match(token, /\S{16,}/);
  const name = `Smoke owner ${run.slice(-8)}`;
  const refused = await send("PUT", "/api/me/profile", {
    headers: { origin: origin() },
    body: { displayName: name },
  });
  assert.equal(refused.status, 403, refused.text);
  const changed = await send("PUT", "/api/me/profile", {
    headers: { origin: origin(), "x-csrf-token": token },
    body: { displayName: name },
  });
  assert.equal(changed.status, 200, changed.text);
  assert.equal(json(changed, "PUT /api/me/profile").displayName, name);
  const reread = json(
    await send("GET", "/api/me/profile"),
    "GET /api/me/profile",
  );
  assert.equal(reread.displayName, name);
  checks.push("profile-put-needs-csrf", "profile-name-changed");

  const about = json(await send("GET", "/api/version"), "GET /api/version");
  assert.equal(about.releaseVersion, env.ATLAS_VERSION || null);
  assert.equal(about.release.version, env.ATLAS_VERSION || null);
  checks.push("version-names-the-release");

  const operations = await send("GET", "/api/v1/local-operations");
  assert.equal(operations.status, 503, operations.text);
  assert.equal(
    json(operations, "GET /api/v1/local-operations").code,
    "service-unavailable",
  );
  checks.push("operations-not-available");

  // Stop and start again: the secrets step re-runs on its existing volume and the data stays.
  await compose(["down", "--timeout", "10"]);
  jar.clear();
  try {
    await up();
  } catch (error) {
    await diagnostics();
    throw error;
  }
  const again = await openApp();
  assert.equal(again.response.status, 200, again.hops.join(", "));
  const kept = json(
    await send("GET", "/api/me/profile"),
    "GET /api/me/profile",
  );
  assert.equal(kept.displayName, name);
  checks.push("restart-keeps-data-and-secrets");

  console.log(
    JSON.stringify(
      {
        image: localTag,
        ops: opsTag,
        imageId: image.Id,
        release: env.ATLAS_VERSION || null,
        project,
        port,
        signIn: opened.hops,
        checks,
      },
      null,
      2,
    ),
  );
} finally {
  await cleanup();
}
