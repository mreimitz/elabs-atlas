import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

// The local Docker stack with real Entra sign-in (compose.entra.yaml): the unchanged
// Azure runtime image with the production identity behind a loopback HTTPS proxy,
// separate from the auto-sign-in stack, and its tenant settings never committed or
// built into an image.
const root = fileURLToPath(new URL("../../", import.meta.url));
const text = (path) => readFile(`${root}${path}`, "utf8");

test("compose.entra.yaml: the runtime image unchanged, production identity, HTTPS on loopback only", async () => {
  const source = await text("compose.entra.yaml");
  const compose = parse(source, { merge: true });
  const s = compose.services;
  // The project, images and port are the pack's local settings (scripts/local-stack.mjs).
  assert.match(compose.name, /^\$\{ATLAS_ENTRA_PROJECT:\?/);
  // No development identity anywhere, and the app is not the local layer.
  assert.doesNotMatch(
    source,
    /DEV_IDENTITY|dev-identity|infra\/local\/Dockerfile/,
  );
  assert.deepEqual(s["runtime-image"].build, {
    context: ".",
    target: "runtime",
  });
  assert.deepEqual(s["ops-image"].build, { context: ".", target: "ops" });
  assert.equal(s.atlas.build, undefined);
  assert.equal(s.atlas.image, s["runtime-image"].image);
  for (const job of ["db-roles-init", "migrate", "db-grants", "admin"])
    assert.equal(s[job].image, s["ops-image"].image, job);
  // Own image tags and volumes: nothing shared with compose.yaml's stack.
  const local = parse(await text("compose.yaml"), { merge: true });
  for (const name of ["runtime-image", "ops-image", "secrets"])
    assert.notEqual(s[name].image, local.services[name].image, name);
  // The image's own command, user and NODE_ENV=production.
  assert.match(
    s.atlas.entrypoint.at(-1),
    /exec node server\/managed\/start\.mjs$/,
  );
  assert.equal(s.atlas.user, undefined);
  assert.equal(s.atlas.environment.NODE_ENV, undefined);
  assert.equal(
    s.atlas.environment.ATLAS_PUBLIC_ORIGIN,
    "https://localhost:${ATLAS_ENTRA_PORT:?start this stack with pnpm local:entra}",
  );
  assert.equal(s.atlas.environment.ATLAS_ENTRA_MEMBERSHIP_MODE, "transitive");
  assert.equal(s.atlas.environment.ATLAS_ENTRA_PRINCIPAL_SEARCH, "true");
  assert.equal(s.atlas.environment.ATLAS_MCP_ENABLED, "true");
  assert.deepEqual(s.atlas.env_file, [
    { path: "${ATLAS_ENTRA_ENV_FILE:-.env.entra.local}", required: true },
  ]);
  // Only the proxy publishes a port, on loopback.
  for (const [name, service] of Object.entries(s))
    if (name !== "proxy") assert.equal(service.ports, undefined, name);
  assert.deepEqual(s.proxy.ports, [
    "127.0.0.1:${ATLAS_ENTRA_PORT:?start this stack with pnpm local:entra}:8443",
  ]);
  assert.match(s.proxy.image, /^caddy:[0-9.]+-alpine@sha256:[0-9a-f]{64}$/);
  for (const name of ["atlas", "proxy"]) {
    assert.equal(s[name].read_only, true, name);
    assert.deepEqual(s[name].cap_drop, ["ALL"], name);
  }
  assert.deepEqual(s.admin.profiles, ["admin"]);
  const caddy = await text("infra/local-entra/Caddyfile");
  assert.match(caddy, /^https:\/\/localhost:8443 \{$/m);
  assert.match(caddy, /reverse_proxy atlas:8080/);
});

test("the tenant settings and the certificate stay out of Git and every image", async () => {
  const gitignore = (await text(".gitignore")).split("\n");
  assert.ok(gitignore.includes(".env.entra.local"));
  assert.ok(gitignore.includes("infra/local-entra/certs/"));
  const dockerignore = (await text(".dockerignore")).split("\n");
  for (const line of [
    "**",
    "**/.env*",
    "**/*.pem",
    "infra/local-entra/certs/**",
  ])
    assert.ok(dockerignore.includes(line), line);
  const example = await text("infra/local-entra/entra.env.example");
  for (const name of [
    "ATLAS_ENTRA_TENANT_ID",
    "ATLAS_ENTRA_CLIENT_ID",
    "ATLAS_ENTRA_CLIENT_SECRET",
    "ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS",
    "ATLAS_ENTRA_READINESS_OBJECT_ID",
  ])
    assert.match(example, new RegExp(`^${name}=`, "m"), name);
  const scripts = JSON.parse(await text("package.json")).scripts;
  assert.equal(scripts["local:entra"], "bash infra/local-entra/start.sh");
  assert.equal(scripts["local:entra:admin"], "bash infra/local-entra/admin.sh");
  assert.equal(
    scripts["local:entra:stop"],
    "node scripts/local-stack.mjs entra down",
  );
});
