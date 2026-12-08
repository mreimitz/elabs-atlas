import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The local Docker stack (DG-102): the entry point's page-load sign-in and its
// refusal to start half-configured. The development identity needs its flag
// before the module loads, as in the local image.
process.env.ATLAS_DEV_IDENTITY = "1";
const { DEVELOPMENT_GROUPS, createDevelopmentIdentityProvider } =
  await import("../../server/managed/dev-identity.mjs");
const localModule = await import("../../infra/local/start-local.mjs");
const {
  AUTO_SIGN_IN_MARKER,
  LOCAL_OWNER,
  createLocalRequestHandler,
  startLocalServer,
} = localModule;

const ORIGIN = "http://localhost:9080";
const SESSION = "S".repeat(43);

function fakeProvider({ handles = false, session = false } = {}) {
  return {
    origin: ORIGIN,
    async handleRequest(req, res) {
      if (!handles) return false;
      res.statusCode = 299;
      res.end("provider");
      return true;
    },
    async hasSession(token) {
      if (session instanceof Error) throw session;
      return session === true && token === SESSION;
    },
  };
}

async function serveHandler(t, provider) {
  const managed = (req, res) => {
    res.statusCode = 298;
    res.end("managed");
  };
  const server = createServer(createLocalRequestHandler({ provider, managed }));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {} } = {}) {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: { host: "localhost:9080", ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          done({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", fail);
    req.end();
  });
}

test("the provider's own requests come first", async (t) => {
  const port = await serveHandler(t, fakeProvider({ handles: true }));
  const answer = await call(port, "/api/auth/login");
  assert.equal(answer.status, 299);
  assert.equal(answer.text, "provider");
});

test("a page load without a live session goes to sign-in once", async (t) => {
  const port = await serveHandler(t, fakeProvider({ session: true }));
  for (const [path, headers] of [
    ["/", {}],
    ["/index.html", {}],
    ["/", { cookie: `__Host-atlas_session=${"A".repeat(43)}` }],
  ]) {
    const answer = await call(port, path, { headers });
    assert.equal(answer.status, 302, path);
    assert.equal(answer.headers.location, "/api/auth/login?returnPath=%2F");
    assert.equal(answer.headers["cache-control"], "no-store");
    assert.match(
      answer.headers["set-cookie"][0],
      new RegExp(
        `^${AUTO_SIGN_IN_MARKER}=1; Path=/; Max-Age=60; HttpOnly; SameSite=Lax$`,
      ),
    );
  }
  const live = await call(port, "/", {
    headers: { cookie: `__Host-atlas_session=${SESSION}` },
  });
  assert.equal(live.status, 298, "live session: the managed page");
  assert.equal(live.headers["set-cookie"], undefined);
});

test("a live session clears the sign-in marker, so a later sign-out cannot look like Safari", async (t) => {
  const port = await serveHandler(t, fakeProvider({ session: true }));
  const live = await call(port, "/", {
    headers: {
      cookie: `__Host-atlas_session=${SESSION}; ${AUTO_SIGN_IN_MARKER}=1`,
    },
  });
  assert.equal(live.status, 298, "the managed page");
  assert.deepEqual(live.headers["set-cookie"], [
    `${AUTO_SIGN_IN_MARKER}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
  ]);
});

test("sign-in that did not stick shows one page instead of a loop", async (t) => {
  const port = await serveHandler(t, fakeProvider());
  const answer = await call(port, "/", {
    headers: { cookie: `${AUTO_SIGN_IN_MARKER}=1` },
  });
  assert.equal(answer.status, 503);
  assert.equal(answer.headers.location, undefined);
  assert.match(answer.headers["content-type"], /^text\/html/);
  assert.equal(answer.headers["cache-control"], "no-store");
  assert.match(answer.text, /Safari/);
  assert.match(answer.text, /Chrome or Edge/);
  assert.ok(answer.text.includes(ORIGIN));
});

test("a loopback alias of the configured origin is sent to the origin", async (t) => {
  const port = await serveHandler(t, fakeProvider());
  for (const [host, path, location] of [
    ["127.0.0.1:9080", "/", `${ORIGIN}/`],
    ["[::1]:9080", "/index.html?x=1", `${ORIGIN}/index.html?x=1`],
  ]) {
    const answer = await call(port, path, { headers: { host } });
    assert.equal(answer.status, 302, host);
    assert.equal(answer.headers.location, location);
  }
  // Another port or a foreign host is the managed server's business.
  for (const host of ["127.0.0.1:9999", "attacker.example"])
    assert.equal(
      (await call(port, "/", { headers: { host } })).status,
      298,
      host,
    );
});

test("everything else, and every failure, is the managed server's", async (t) => {
  const port = await serveHandler(t, fakeProvider());
  assert.equal((await call(port, "/assets/app.js")).status, 298);
  assert.equal((await call(port, "/", { method: "POST" })).status, 298);
  assert.equal((await call(port, "/api/session")).status, 298);
  // Two session cookies make the cookie header ambiguous: no redirect decision.
  assert.equal(
    (
      await call(port, "/", {
        headers: {
          cookie: `__Host-atlas_session=${SESSION}; __Host-atlas_session=${SESSION}`,
        },
      })
    ).status,
    298,
  );
  const outage = await serveHandler(
    t,
    fakeProvider({ session: new Error("store down") }),
  );
  assert.equal((await call(outage, "/")).status, 298, "identity outage");
});

test("the local owner is an administrator and the automatic provider accepts it", () => {
  assert.ok(LOCAL_OWNER.groupIds.includes(DEVELOPMENT_GROUPS.administrators));
  assert.ok(LOCAL_OWNER.groupIds.includes(DEVELOPMENT_GROUPS.employees));
  const provider = createDevelopmentIdentityProvider({
    env: { ATLAS_DEV_IDENTITY: "1", ATLAS_DEV_IDENTITY_CONTAINER: "1" },
    listenHost: "0.0.0.0",
    origin: ORIGIN,
    users: [LOCAL_OWNER],
    automatic: true,
  });
  assert.equal(provider.identityInput.readinessObjectId, LOCAL_OWNER.objectId);
});

test("the local server refuses to start half-configured", async () => {
  const env = {
    ATLAS_DEV_IDENTITY: "1",
    ATLAS_HOST: "127.0.0.1",
    // Never bound: the server refuses before it listens.
    PORT: "18099",
    ATLAS_LOCAL_ORIGIN: ORIGIN,
  };
  await assert.rejects(
    startLocalServer({ env, logger: () => {} }),
    (error) =>
      error.code === "local-services-incomplete" &&
      error.status.store === "unconfigured" &&
      error.status.cursors === "unconfigured",
  );
  // A non-loopback origin never gets as far as composing.
  await assert.rejects(
    startLocalServer({
      env: { ...env, ATLAS_LOCAL_ORIGIN: "http://atlas.example.test:8080" },
      logger: () => {},
    }),
    (error) => error?.code === "identity-unavailable",
  );
});

const text = (path) => readFile(`${root}${path}`, "utf8");
const instructions = (dockerfile) =>
  [
    ...dockerfile.matchAll(/^(FROM|COPY|RUN|USER|CMD|ENV|ENTRYPOINT) .*$/gm),
  ].map((m) => m[0]);

test("the local layer is the runtime image plus the local entry files (the starter YAML comes from the runtime image)", async () => {
  assert.deepEqual(instructions(await text("infra/local/Dockerfile")), [
    "FROM runtime",
    "ENV NODE_ENV=development ATLAS_DEV_IDENTITY=1 ATLAS_DEV_IDENTITY_CONTAINER=1",
    // DG-528: the published atlas-local names its release from the runtime image's own.
    "ENV ATLAS_RELEASE_VERSION=${ATLAS_VERSION}",
    "COPY server/managed/dev-identity.mjs ./server/managed/",
    "COPY infra/local/start-local.mjs infra/local/operations-gateway.mjs infra/local/init-secrets.sh ./infra/local/",
    "USER root",
    "RUN mkdir -p /var/lib/atlas-local /var/lib/atlas-setup && chown node:node /var/lib/atlas-local /var/lib/atlas-setup",
    "USER node",
    'CMD ["node", "infra/local/start-local.mjs"]',
  ]);
  const ignore = (await text("infra/local/Dockerfile.dockerignore"))
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(ignore, [
    "**",
    "!server/managed/dev-identity.mjs",
    "!infra/local/start-local.mjs",
    "!infra/local/operations-gateway.mjs",
    "!infra/local/init-secrets.sh",
  ]);
  // The entry point seeds from the release copy the runtime image carries.
  const entry = await text("infra/local/start-local.mjs");
  assert.match(entry, /root: starterContentRoot\(\),/);
  assert.match(entry, /from "\.\.\/\.\.\/server\/managed\/starter-seed\.mjs"/);
});

test("DG-104: seed items are ordered so a component comes before what uses it", async () => {
  const { seedOrder } = await import("../../server/managed/starter-seed.mjs");
  const order = seedOrder([
    { path: "templates/t.yaml", wsRefs: ["ws/components/acme-cloud-tenant"] },
    {
      path: "components/acme-cloud-tenant.yaml",
      wsRefs: ["ws/components/Acme/SaaS/answers"],
    },
    { path: "components/Acme/SaaS/answers.yaml", wsRefs: [] },
    { path: "examples/e.yaml", wsRefs: [] },
  ]).map((i) => i.path);
  assert.deepEqual(order, [
    "components/Acme/SaaS/answers.yaml",
    "components/acme-cloud-tenant.yaml",
    "templates/t.yaml",
    "examples/e.yaml",
  ]);
});

test("the secrets step is the postgres image plus its script", async () => {
  assert.deepEqual(instructions(await text("infra/local/secrets.Dockerfile")), [
    "FROM postgres:16",
    "COPY init-secrets.sh /usr/local/bin/atlas-init-secrets",
    'ENTRYPOINT ["/bin/sh", "/usr/local/bin/atlas-init-secrets"]',
  ]);
  const syntax = spawnSync("sh", ["-n", `${root}infra/local/init-secrets.sh`], {
    encoding: "utf8",
  });
  assert.equal(syntax.status, 0, syntax.stderr);
  const script = await text("infra/local/init-secrets.sh");
  // Values are created once and never replaced (a new pepper voids every API key).
  assert.match(script, /\[ -s "\$f" \] \|\|/);
  // Network connections only over TLS, as on Azure.
  assert.match(script, /^hostssl all +all +0\.0\.0\.0\/0 +scram-sha-256$/m);
  assert.doesNotMatch(script, /^host /m);
  // The CA key never survives the step.
  assert.match(script, /rm -rf "\$work"/);
});

test("compose: Azure's images and steps, in order, the app on loopback only", async () => {
  // `merge: true`: the job services share settings through a `<<: *job` merge key.
  const compose = parse(await text("compose.yaml"), { merge: true });
  const s = compose.services;
  // The project, images and port are the pack's local settings (scripts/local-stack.mjs).
  assert.match(compose.name, /^\$\{ATLAS_LOCAL_PROJECT:\?/);
  assert.deepEqual(Object.keys(s).sort(), [
    "atlas",
    "db",
    "db-grants",
    "db-roles-init",
    "migrate",
    "operations",
    "ops-image",
    "runtime-image",
    "secrets",
  ]);
  // The unchanged Azure images, built only.
  assert.deepEqual(
    [s["runtime-image"].build, s["runtime-image"].scale],
    [{ context: ".", target: "runtime" }, 0],
  );
  assert.deepEqual(
    [s["ops-image"].build, s["ops-image"].scale],
    [{ context: ".", target: "ops" }, 0],
  );
  assert.deepEqual(s.atlas.build, {
    context: ".",
    dockerfile: "infra/local/Dockerfile",
    additional_contexts: { runtime: "service:runtime-image" },
  });
  for (const job of ["db-roles-init", "migrate", "db-grants"])
    assert.equal(s[job].image, s["ops-image"].image, job);
  // Each step after the previous one succeeded.
  const after = (name) => s[name].depends_on;
  assert.deepEqual(after("db"), {
    secrets: { condition: "service_completed_successfully" },
  });
  assert.deepEqual(after("db-roles-init"), {
    db: { condition: "service_healthy" },
  });
  assert.deepEqual(after("migrate"), {
    "db-roles-init": { condition: "service_completed_successfully" },
  });
  assert.deepEqual(after("db-grants"), {
    migrate: { condition: "service_completed_successfully" },
  });
  assert.deepEqual(after("atlas"), {
    "db-grants": { condition: "service_completed_successfully" },
  });
  // The Azure jobs' own command lines.
  const command = (name) => s[name].entrypoint.at(-1);
  assert.match(
    command("db-roles-init"),
    /exec node scripts\/db-roles-managed\.mjs --phase=roles$/,
  );
  assert.match(command("migrate"), /exec node scripts\/migrate-managed\.mjs$/);
  assert.match(
    command("db-grants"),
    /exec node scripts\/db-roles-managed\.mjs --phase=grants$/,
  );
  assert.match(command("atlas"), /exec node infra\/local\/start-local\.mjs$/);
  // Only the app publishes a port, on the host's loopback, with the origin's port.
  for (const [name, service] of Object.entries(s))
    if (name !== "atlas") assert.equal(service.ports, undefined, name);
  assert.deepEqual(s.atlas.ports, [
    "127.0.0.1:${ATLAS_LOCAL_PORT:?start this stack with pnpm local}:8080",
  ]);
  assert.equal(
    s.atlas.environment.ATLAS_LOCAL_ORIGIN,
    "http://localhost:${ATLAS_LOCAL_PORT:?start this stack with pnpm local}",
  );
  // Verified TLS to a TLS-only database.
  assert.equal(s.atlas.environment.ATLAS_DATABASE_TLS, "verify");
  assert.equal(s.atlas.environment.NODE_EXTRA_CA_CERTS, "/run/atlas/ca.crt");
  assert.ok(s.db.command.includes("ssl=on"));
  assert.ok(s.db.command.includes("hba_file=/run/atlas/pg_hba.conf"));
  // Hardened like the Azure container; each reads only its own secrets.
  for (const name of ["atlas", "db-roles-init", "migrate", "db-grants"]) {
    assert.equal(s[name].read_only, true, name);
    assert.deepEqual(s[name].cap_drop, ["ALL"], name);
    assert.deepEqual(s[name].security_opt, ["no-new-privileges:true"], name);
  }
  const subpath = (name) =>
    s[name].volumes.find((v) => v.source === "secrets")?.volume?.subpath;
  assert.deepEqual(
    ["db", "db-roles-init", "migrate", "db-grants", "atlas"].map(subpath),
    ["postgres", "roles", "migrate", "roles", "app"],
  );
  assert.equal(s.secrets.network_mode, "none");
  // The seed's completion marker lives on a named volume; the root stays read-only.
  assert.equal(
    s.atlas.environment.ATLAS_LOCAL_STATE_DIR,
    "/var/lib/atlas-local",
  );
  const state = s.atlas.volumes.find((v) => v.source === "state");
  assert.equal(state?.target, "/var/lib/atlas-local");
  assert.notEqual(state?.read_only, true);
  assert.ok("state" in compose.volumes);
});

test("DG-528: the Docker Desktop file runs published images only, on loopback, hardened, in order", async () => {
  const raw = await text("deploy/docker-desktop/compose.yaml");
  const compose = parse(raw, { merge: true });
  const s = compose.services;
  // A fixed project name, so `docker compose down -v` finds it from any folder holding the file.
  assert.equal(compose.name, "atlas");
  assert.deepEqual(Object.keys(s).sort(), [
    "atlas",
    "db",
    "db-grants",
    "db-roles-init",
    "migrate",
    "secrets",
    "setup",
  ]);
  // Nothing is built and nothing reaches the Docker engine: no operations service, no socket.
  assert.doesNotMatch(raw, /^\s*build:/m);
  assert.doesNotMatch(raw, /docker\.sock/);
  for (const [name, service] of Object.entries(s)) {
    assert.equal(service.build, undefined, name);
    assert.equal(service.pull_policy, undefined, name);
    for (const volume of service.volumes ?? []) {
      const source =
        typeof volume === "string" ? volume.split(":")[0] : volume.source;
      assert.ok(source in compose.volumes, `${name}: ${source}`);
    }
  }
  // Only the release's published images (the version is required: there is no `latest`),
  // plus the stock PostgreSQL 16 the source stack also uses.
  const version =
    "${ATLAS_VERSION:?set ATLAS_VERSION to an Atlas release, for example ATLAS_VERSION=0.1.0-rc.5 docker compose up -d}";
  const local = `ghcr.io/mreimitz/atlas-local:${version}`;
  const ops = `ghcr.io/mreimitz/atlas-ops:${version}`;
  assert.deepEqual(
    Object.fromEntries(Object.entries(s).map(([n, v]) => [n, v.image])),
    {
      setup: local,
      secrets: "postgres:16",
      db: "postgres:16",
      "db-roles-init": ops,
      migrate: ops,
      "db-grants": ops,
      atlas: local,
    },
  );
  // Each step after the previous one succeeded.
  const done = { condition: "service_completed_successfully" };
  assert.deepEqual(
    Object.fromEntries(Object.entries(s).map(([n, v]) => [n, v.depends_on])),
    {
      setup: undefined,
      secrets: { setup: done },
      db: { secrets: done },
      "db-roles-init": { db: { condition: "service_healthy" } },
      migrate: { "db-roles-init": done },
      "db-grants": { migrate: done },
      atlas: { "db-grants": done },
    },
  );
  // Only the app publishes a port, on the host's loopback, never the owner's 6181,
  // and the browser origin names the same port.
  for (const [name, service] of Object.entries(s))
    if (name !== "atlas") assert.equal(service.ports, undefined, name);
  assert.deepEqual(s.atlas.ports, ["127.0.0.1:${ATLAS_PORT:-6190}:8080"]);
  assert.equal(
    s.atlas.environment.ATLAS_LOCAL_ORIGIN,
    "http://localhost:${ATLAS_PORT:-6190}",
  );
  assert.doesNotMatch(raw, /6181/);
  // No operations service: the gateway answers "not available"; the release names itself.
  assert.equal(s.atlas.environment.ATLAS_OPERATIONS_URL, undefined);
  assert.equal(s.atlas.environment.ATLAS_RELEASE_VERSION, undefined);
  assert.equal(s.atlas.environment.ATLAS_DATABASE_TLS, "verify");
  assert.match(
    s.atlas.entrypoint.at(-1),
    /exec node infra\/local\/start-local\.mjs$/,
  );
  // Hardened; the secrets step keeps only what handing directories to their users needs.
  for (const name of [
    "setup",
    "atlas",
    "db-roles-init",
    "migrate",
    "db-grants",
  ]) {
    assert.equal(s[name].read_only, true, name);
    assert.deepEqual(s[name].cap_drop, ["ALL"], name);
    assert.deepEqual(s[name].security_opt, ["no-new-privileges:true"], name);
  }
  assert.equal(s.secrets.read_only, true);
  assert.deepEqual(s.secrets.cap_drop, ["ALL"]);
  assert.deepEqual(s.secrets.cap_add, ["CHOWN", "DAC_OVERRIDE", "FOWNER"]);
  assert.deepEqual(s.secrets.security_opt, ["no-new-privileges:true"]);
  for (const name of ["setup", "secrets"])
    assert.equal(s[name].network_mode, "none", name);
  // The secrets script comes from the release's own image, so it never drifts.
  assert.deepEqual(s.setup.entrypoint, [
    "cp",
    "/app/infra/local/init-secrets.sh",
    "/var/lib/atlas-setup/init-secrets.sh",
  ]);
  assert.deepEqual(s.secrets.entrypoint, ["/bin/sh", "/setup/init-secrets.sh"]);
  assert.deepEqual(s.setup.volumes, ["setup:/var/lib/atlas-setup"]);
  assert.deepEqual(s.secrets.volumes, ["setup:/setup:ro", "secrets:/secrets"]);
  // Each service reads only its own secrets, as in the source stack.
  const subpath = (name) =>
    s[name].volumes.find((v) => v.source === "secrets")?.volume?.subpath;
  assert.deepEqual(
    ["db", "db-roles-init", "migrate", "db-grants", "atlas"].map(subpath),
    ["postgres", "roles", "migrate", "roles", "app"],
  );
  const state = s.atlas.volumes.find((v) => v.source === "state");
  assert.equal(state?.target, "/var/lib/atlas-local");
  // The header says how to start, stop and delete the data.
  assert.match(raw, /ATLAS_VERSION=\S+ docker compose up -d/);
  assert.match(raw, /docker compose down +stop; the data stays/);
  assert.match(raw, /docker compose down -v +stop and delete/);
});

test("the local handler leaves POST /api/v1/copies to the managed server, which mounts it (DG-109)", async (t) => {
  // No local-only copy route remains: the managed app serves copies everywhere.
  assert.equal("createLocalCopyRoute" in localModule, false);
  const seen = [];
  const managed = (req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.statusCode = 298;
    res.end("managed");
  };
  const server = createServer(
    createLocalRequestHandler({
      provider: fakeProvider(),
      managed,
      // A stale `copies` option is ignored, never mounted.
      copies: async () => {
        throw new Error("no local copy route");
      },
    }),
  );
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const { port } = server.address();
  const post = (path, cookie = true) =>
    new Promise((done, fail) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path,
          method: "POST",
          headers: {
            host: "localhost:9080",
            "content-type": "application/json",
            origin: ORIGIN,
            "x-csrf-token": "T".repeat(43),
            ...(cookie ? { cookie: `__Host-atlas_session=${SESSION}` } : {}),
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => done(res.statusCode));
        },
      );
      req.on("error", fail);
      req.end(JSON.stringify({ sourcePublicationId: "0".repeat(8) }));
    });
  assert.equal(await post("/api/v1/copies"), 298);
  assert.equal(await post("/api/v1/copies", false), 298);
  assert.equal(await post("/api/v1/documents"), 298);
  assert.deepEqual(seen, [
    "POST /api/v1/copies",
    "POST /api/v1/copies",
    "POST /api/v1/documents",
  ]);
});
