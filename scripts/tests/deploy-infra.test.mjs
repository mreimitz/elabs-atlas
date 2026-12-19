import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  API_KEY_ENVIRONMENT,
  CONVERT_SERVICE_ENVIRONMENT,
  CURSOR_ENVIRONMENT,
  IDENTITY_ENVIRONMENT,
  MCP_ENVIRONMENT,
  PRINCIPAL_SEARCH_ENVIRONMENT,
  PROBE_PRIVATE_NETWORKS_ENVIRONMENT,
  RENDER_SERVICE_ENVIRONMENT,
  STORE_ENVIRONMENT,
} from "../../server/managed/config.mjs";
import { renderServiceConfigFrom } from "../../server/managed/render-service-client.mjs";
import { convertServiceConfigFrom } from "../../server/managed/convert-service-client.mjs";

/**
 * Static checks of the deployment definitions against the runtime and the
 * contract (docs/managed-deployment.md). They need no Azure, Bicep or
 * GitHub tooling; `pnpm infra:lint` compiles and lints with the real tools.
 */

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const main = read("infra/azure/main.bicep");
const jobs = read("infra/azure/modules/jobs.bicep");
const app = read("infra/azure/modules/app.bicep");
const render = read("infra/azure/modules/render.bicep");
const convert = read("infra/azure/modules/convert.bicep");
const environmentModule = read("infra/azure/modules/environment.bicep");
const rollout = read("scripts/deploy/rollout.sh");
const contract = read("docs/managed-deployment.md");
const example = JSON.parse(read("infra/azure/main.parameters.example.json"));

const envNames = (text) =>
  new Set([...text.matchAll(/name: '(ATLAS_[A-Z_]+)'/g)].map((m) => m[1]));
// The text from `start` (an opening line, with its indentation) to the
// closing brace or bracket at the same indentation.
const block = (close) => (text, start) => {
  const from = text.indexOf(start);
  assert.ok(from >= 0, start);
  const to = text.indexOf(`\n${start.match(/^ */)[0]}${close}`, from);
  assert.ok(to > from, start);
  return text.slice(from, to);
};
const objectBlock = block("}");
const arrayBlock = block("]");
const count = (text, pattern) => [...text.matchAll(pattern)].length;

// Every Bicep file, keyed by its path below infra/azure/.
const infra = Object.fromEntries(
  [
    "main.bicep",
    ...readdirSync(new URL("../../infra/azure/modules/", import.meta.url))
      .filter((name) => name.endsWith(".bicep"))
      .map((name) => `modules/${name}`),
  ].map((path) => [path, read(`infra/azure/${path}`)]),
);

// Top-level `resource` and `module` declarations with their full text, up to
// the closing brace or bracket in column 0.
const declarations = (text) =>
  [
    ...text.matchAll(
      /^(resource|module) (\w+) '([^'@]+)(?:@[^']+)?'( existing)? = /gm,
    ),
  ].map((m) => {
    const end = text.slice(m.index).search(/\n[}\]]\n/);
    assert.ok(end > 0, m[2]);
    return {
      kind: m[1],
      symbol: m[2],
      type: m[3],
      existing: Boolean(m[4]),
      body: text.slice(m.index, m.index + end + 2),
    };
  });
const declaration = (text, symbol) => {
  const found = declarations(text).filter((d) => d.symbol === symbol);
  assert.equal(found.length, 1, symbol);
  return found[0];
};

// Built-in role definitions by ID. Only the first four may be assigned; the
// others are named so that a failure says what was added. Contributor is no
// longer assigned: the release identities hold the custom release role
// instead (DG-64).
const ROLE_NAMES = {
  "4633458b-17de-408a-b874-0445c86b69e6": "Key Vault Secrets User",
  "b86a8fe4-44ce-4948-aee5-eccb2c155cd7": "Key Vault Secrets Officer",
  "7f951dda-4ed3-4680-a7ca-43fe172d538d": "AcrPull",
  "8311e382-0749-4cb8-b61a-304f252e45ec": "AcrPush",
  "b24988ac-6180-42a0-ab88-20f7382dd24c": "Contributor",
  "00482a5a-887f-4fb3-b363-3b7fe8e74483": "Key Vault Administrator",
  "21090545-7ca7-4776-b22c-e363652d74d2": "Key Vault Reader",
  "8b54135c-b56d-4d72-a534-26097cfdc8d8": "Key Vault Data Access Administrator",
  "8e3af657-a8ff-443c-a75c-2fe8c4bcb635": "Owner",
  "18d7d88d-d35e-4fb5-a5c3-7773c4a72d9d": "User Access Administrator",
};

// Every role assignment in every Bicep file: the resource type of its scope,
// its role and its principal expression. A custom role is named after the
// role definition resource it refers to ("custom role <symbol>").
const roleAssignments = () =>
  Object.entries(infra).flatMap(([file, text]) => {
    const decls = declarations(text);
    const types = new Map(
      decls.filter((d) => d.kind === "resource").map((d) => [d.symbol, d.type]),
    );
    const roles = new Map(
      [
        ...text.matchAll(
          /^var (\w+) = subscriptionResourceId\('Microsoft\.Authorization\/roleDefinitions', '([0-9a-f-]{36})'\)$/gm,
        ),
      ].map((m) => [m[1], m[2]]),
    );
    // A custom role: a `var` holding the ID made from the name of a role
    // definition declared in the same file.
    const definitions = decls.filter(
      (d) => d.type === "Microsoft.Authorization/roleDefinitions",
    );
    const customRoles = new Map(
      [
        ...text.matchAll(
          /^var (\w+) = subscriptionResourceId\('Microsoft\.Authorization\/roleDefinitions', (\w+)\)$/gm,
        ),
      ].map((m) => {
        const definition = definitions.find((d) =>
          d.body.includes(`\n  name: ${m[2]}\n`),
        );
        assert.ok(definition, `${file} ${m[1]}: no role definition ${m[2]}`);
        return [m[1], `custom role ${definition.symbol}`];
      }),
    );
    // No role definition is referenced in any other form.
    assert.equal(
      count(text, /roleDefinitions/g),
      roles.size + customRoles.size + definitions.length,
      file,
    );
    const assignments = decls.filter(
      (d) => d.type === "Microsoft.Authorization/roleAssignments",
    );
    assert.equal(
      count(text, /Microsoft\.Authorization\/roleAssignments/g),
      assignments.length,
      file,
    );
    return assignments.map((d) => {
      const scope = d.body.match(/^ +scope: (\w+)(?:\[\w+\])?$/m)?.[1];
      const id = d.body.match(/roleDefinitionId: (\w+)/)?.[1];
      const role = roles.get(id);
      return {
        file,
        symbol: d.symbol,
        scope: scope ? types.get(scope) : "resourceGroup",
        role: customRoles.get(id) ?? ROLE_NAMES[role] ?? `unknown role ${role}`,
        principal: d.body.match(/principalId: ([\w.]+)/)?.[1],
      };
    });
  });

// Who may read which Key Vault secret: each workload exactly the secrets it
// uses. Changing a workload's secrets changes this table on purpose.
const SECRET_ACCESS = {
  "id-<p>-app": {
    workloads: ["atlas"],
    secrets: [
      "atlas-api-key-pepper",
      "atlas-convert-service-token",
      "atlas-cursor-keys",
      "atlas-database-url",
      "atlas-entra-client-secret",
      "atlas-render-service-token",
    ],
  },
  "id-<p>-db-roles": {
    workloads: ["atlas-db-roles", "atlas-db-roles-init"],
    secrets: [
      "atlas-db-admin-url",
      "atlas-db-backup-password",
      "atlas-db-migrator-password",
      "atlas-db-runtime-password",
    ],
  },
  "id-<p>-migrate": {
    workloads: ["atlas-migrate"],
    secrets: ["atlas-migration-database-url"],
  },
  "id-<p>-admin": {
    workloads: ["atlas-admin"],
    secrets: ["atlas-database-url", "atlas-entra-client-secret"],
  },
  "id-<p>-backup": {
    workloads: ["atlas-backup"],
    secrets: [
      "atlas-backup-database-url",
      "atlas-backup-git-ssh-key",
      "atlas-backup-git-url",
    ],
  },
  // The manual restore (DG-80): the backup repository's read-only deploy
  // key, never the backup job's push key.
  "id-<p>-restore": {
    workloads: ["atlas-restore"],
    secrets: [
      "atlas-backup-git-read-key",
      "atlas-backup-git-url",
      "atlas-database-url",
      "atlas-entra-client-secret",
    ],
  },
  "id-<p>-render": {
    workloads: ["atlas-render"],
    secrets: ["atlas-render-service-token"],
  },
  "id-<p>-convert": {
    workloads: ["atlas-convert"],
    secrets: ["atlas-convert-service-token"],
  },
};

test("the app receives every runtime variable, secrets only by reference; hosted MCP and people search on by default", () => {
  const names = envNames(main);
  for (const name of [
    ...STORE_ENVIRONMENT,
    ...IDENTITY_ENVIRONMENT,
    CURSOR_ENVIRONMENT,
    API_KEY_ENVIRONMENT,
    PRINCIPAL_SEARCH_ENVIRONMENT,
    "ATLAS_RELEASE_VERSION",
    "ATLAS_RELEASE_COMMIT",
  ])
    assert.ok(names.has(name), name);
  // Owner decision 2026-10-05: both switches are parameters that default to
  // on in deployments (the server itself still treats a missing value as off).
  assert.ok(names.has(MCP_ENVIRONMENT));
  assert.match(main, /param mcpEnabled bool = true/);
  assert.match(
    main,
    /name: 'ATLAS_MCP_ENABLED', value: mcpEnabled \? 'true' : 'false'/,
  );
  for (const name of [
    "ATLAS_DATABASE_URL",
    "ATLAS_ENTRA_CLIENT_SECRET",
    "ATLAS_CURSOR_KEYS",
    "ATLAS_API_KEY_PEPPER",
  ])
    assert.match(main, new RegExp(`name: '${name}', secretRef: '[a-z-]+'`));
  assert.match(main, /name: 'ATLAS_DATABASE_TLS', value: 'verify'/);
  assert.match(main, /principalSearchEnabled \? 'true' : 'false'/);
  assert.match(main, /param principalSearchEnabled bool = true/);
});

test("the app's connection tests refuse private networks: ATLAS_PROBE_PRIVATE_NETWORKS is deny in the app's environment (DG-64 S3a)", () => {
  // The app's environment list, from `var appEnv = concat(` to its close.
  const appEnv = block(")")(main, "var appEnv = concat(");
  const entries = [
    ...appEnv.matchAll(
      new RegExp(
        `\\{ name: '${PROBE_PRIVATE_NETWORKS_ENVIRONMENT}'[^}]*\\}`,
        "g",
      ),
    ),
  ].map((m) => m[0]);
  assert.deepEqual(entries, [
    `{ name: '${PROBE_PRIVATE_NETWORKS_ENVIRONMENT}', value: 'deny' }`,
  ]);
  // …and that list is the app's environment.
  assert.match(main, /^ {4}env: appEnv$/m);
});

test("the app: multiple revisions, HTTPS ingress on 8080, liveness-only platform probes, one replica by default", () => {
  assert.match(app, /activeRevisionsMode: 'Multiple'/);
  assert.match(app, /targetPort: 8080/);
  assert.match(app, /allowInsecure: false/);
  assert.match(app, /external: true/);
  assert.match(app, /name: 'atlas'\n/);
  // Every platform probe is process liveness: /health/ready calls Entra and
  // Graph, and with one replica an outage there would take the whole site out
  // of rotation despite the decided read-only grace (G-REVOCATION).
  for (const [type, path] of [
    ["Liveness", "/health/live"],
    ["Readiness", "/health/live"],
    ["Startup", "/health/live"],
  ])
    assert.match(
      app,
      new RegExp(`type: '${type}'\\s+httpGet: \\{\\s+path: '${path}'`),
      type,
    );
  assert.doesNotMatch(app, /path: '\/health\/ready'/);
  // The release still switches traffic only after /health/ready answers 200
  // on the new revision's own FQDN.
  assert.match(
    rollout,
    /status="\$\(http_status GET "https:\/\/\$\{fqdn\}\/health\/ready"/,
  );
  assert.match(rollout, /\[\[ "\$\{status\}" == "200" \]\] && break/);
  assert.match(app, /minReplicas: 1/);
  assert.match(main, /param appMaxReplicas int = 1/);
});

test("render service (DG-382): internal-only Container App with one warm replica, Key Vault token, wired to the app, built by the release task", () => {
  const renderModule = declaration(main, "render").body;
  // A container app in the app's environment, only with the workloads and
  // the renderService switch (on by default).
  assert.match(main, /param renderService bool = true/);
  assert.match(
    renderModule,
    /^module render 'modules\/render\.bicep' = if \(deployWorkloads && renderService\) \{/,
  );
  assert.match(renderModule, /environmentId: environment\.outputs\.id\n/);
  assert.match(renderModule, /identityId: renderIdentity\.id\n/);
  assert.match(renderModule, /image: renderImage\n/);
  assert.match(renderModule, /maxReplicas: renderMaxReplicas\n/);
  assert.match(main, /param renderMaxReplicas int = 1/);
  // Internal ingress only, HTTPS inside the environment, one replica warm.
  assert.equal(declarations(render).length, 1);
  assert.match(
    declaration(render, "render").type,
    /^Microsoft\.App\/containerApps$/,
  );
  assert.match(render, /external: false/);
  assert.doesNotMatch(render, /external: true/);
  assert.match(render, /allowInsecure: false/);
  assert.match(render, /minReplicas: 1\n/);
  assert.match(render, /activeRevisionsMode: 'Single'/);
  // The port the image listens on, and every platform probe on /healthz.
  const dockerfile = read("services/render/Dockerfile");
  const imagePort = dockerfile.match(/^ENV .*\bPORT=(\d+)\b/m)[1];
  assert.match(dockerfile, new RegExp(`^EXPOSE ${imagePort}$`, "m"));
  assert.match(render, new RegExp(`^var port = ${imagePort}$`, "m"));
  assert.match(render, /targetPort: port\n/);
  for (const type of ["Liveness", "Readiness", "Startup"])
    assert.match(
      render,
      new RegExp(
        `type: '${type}'\\s+httpGet: \\{\\s+path: '/healthz'\\s+port: port\\s+scheme: 'HTTP'`,
      ),
      type,
    );
  assert.equal(count(render, /path: '/g), 3);
  assert.match(read("services/render/service.mjs"), /path === "\/healthz"/);
  // The service's variables are the ones it reads; the token only by
  // reference to the Key Vault secret, through the render identity.
  const start = read("services/render/start.mjs");
  for (const name of [
    "ATLAS_RENDER_SERVICE_TOKEN",
    "ATLAS_RENDER_ALLOWED_ORIGINS",
  ])
    assert.ok(start.includes(`process.env.${name}`), name);
  assert.deepEqual([...envNames(render)].sort(), [
    "ATLAS_RENDER_ALLOWED_ORIGINS",
    "ATLAS_RENDER_SERVICE_TOKEN",
  ]);
  assert.match(
    render,
    /\{ name: 'ATLAS_RENDER_SERVICE_TOKEN', secretRef: 'render-service-token' \}/,
  );
  assert.match(
    render,
    /\{ name: 'ATLAS_RENDER_ALLOWED_ORIGINS', value: allowedOrigins \}/,
  );
  assert.match(render, /secrets: secrets\n/);
  assert.match(
    renderModule,
    /secrets: \[\n {6}kvSecret\('render-service-token', secretNames\.renderServiceToken, vault\.outputs\.uri, renderIdentity\.id\)\n {4}\]/,
  );
  // Jobs name the public origin (render-grant.mjs), so the service allows
  // exactly that origin.
  assert.match(renderModule, /allowedOrigins: publicOrigin\n/);
  // The app: the service's internal HTTPS origin and the same secret, both
  // only with the switch; the names are the ones the server reads.
  assert.deepEqual(RENDER_SERVICE_ENVIRONMENT, {
    url: "ATLAS_RENDER_SERVICE_URL",
    token: "ATLAS_RENDER_SERVICE_TOKEN",
  });
  assert.match(
    main,
    /renderService\n {4}\? \[\n {8}\{ name: 'ATLAS_RENDER_SERVICE_URL', value: 'https:\/\/\$\{render!\.outputs\.fqdn\}' \}\n {8}\{ name: 'ATLAS_RENDER_SERVICE_TOKEN', secretRef: 'render-service-token' \}\n {6}\]\n {4}: \[\],/,
  );
  assert.match(
    declaration(main, "app").body,
    /renderService\n {8}\? \[kvSecret\('render-service-token', secretNames\.renderServiceToken, vault\.outputs\.uri, appIdentity\.id\)\]\n {8}: \[\]/,
  );
  assert.match(
    render,
    /^output fqdn string = render\.properties\.configuration\.ingress\.fqdn$/m,
  );
  // The URL the template builds is one the server accepts (an origin, no
  // path), with a token of the kind docs/deploy-to-azure.md creates.
  const token = "a".repeat(64);
  assert.equal(
    renderServiceConfigFrom({
      url: "https://atlas-render.internal.example-1234.westeurope.azurecontainerapps.io",
      token,
    }).status,
    "configured",
  );
  // Without the service nobody may read its token, so it need not exist.
  assert.match(
    main,
    /secrets: filter\(\n\s+access\.secrets,\n\s+name =>\n\s+\(renderService \|\| name != secretNames\.renderServiceToken\) && \(convertService \|\| name != secretNames\.convertServiceToken\)(?: && \(restoreJob \|\| access\.identity != 'restore'\))?\n/,
  );
  assert.match(main, /access => !empty\(access\.secrets\)/);
  // No literal secret anywhere in the templates or the example parameters.
  assert.doesNotMatch(
    Object.values(infra).join("\n"),
    /ATLAS_RENDER_SERVICE_TOKEN', value:/,
  );
  assert.match(
    example.parameters.renderImage.value,
    /^crexample\.azurecr\.io\/atlas-render@sha256:0{64}$/,
  );
  assert.equal(example.parameters.renderService.value, true);
  // Security review F1 (Chromium without its sandbox) holds at Medium only
  // with (a) to (d).
  // (a) Its own user-assigned identity, used by no other workload.
  const identitySymbols = declarations(main)
    .filter(
      (d) => d.type === "Microsoft.ManagedIdentity/userAssignedIdentities",
    )
    .map((d) => d.symbol);
  assert.ok(identitySymbols.includes("renderIdentity"));
  assert.match(
    declaration(main, "renderIdentity").body,
    /name: 'id-\$\{namePrefix\}-render'/,
  );
  for (const d of declarations(main))
    // Only the render app itself and the registry's pull list (b) use it.
    if (!["render", "renderIdentity", "registry"].includes(d.symbol))
      assert.doesNotMatch(d.body, /renderIdentity/, d.symbol);
  for (const symbol of identitySymbols)
    if (symbol !== "renderIdentity")
      assert.doesNotMatch(renderModule, new RegExp(`\\b${symbol}\\b`), symbol);
  assert.equal(count(renderModule, /renderIdentity\.id/g), 2);
  // (b) Only AcrPull (the registry's pull list) and Secrets User on its own
  // token secret, assigned on that secret (modules/secret-access.bicep).
  assert.deepEqual(
    [...main.matchAll(/renderIdentity\.properties\.principalId/g)].length,
    2,
  );
  assert.match(
    arrayBlock(main, "    pullPrincipalIds: ["),
    /renderIdentity\.properties\.principalId/,
  );
  assert.match(
    objectBlock(main, "var workloadPrincipalIds = {"),
    /render: renderIdentity\.properties\.principalId/,
  );
  assert.match(
    arrayBlock(main, "var secretAccess = ["),
    /identity: 'render'\n {4}secrets: \[\n {6}secretNames\.renderServiceToken\n {4}\]/,
  );
  // (c) No other secret or setting: one Key Vault reference, and exactly the
  // token, the allowed origins and the port in its environment.
  assert.equal(count(renderModule, /kvSecret\(/g), 1);
  assert.deepEqual(
    [...render.matchAll(/\{ name: '([A-Z_]+)', /g)].map((m) => m[1]).sort(),
    ["ATLAS_RENDER_ALLOWED_ORIGINS", "ATLAS_RENDER_SERVICE_TOKEN", "PORT"],
  );
  assert.match(render, /\{ name: 'PORT', value: string\(port\) \}/);
  assert.doesNotMatch(
    `${render}\n${renderModule}`,
    /DATABASE|CURSOR|ENTRA|PEPPER|databaseUrl|cursorKeys|apiKeyPepper|entraClientSecret/,
  );
  // (d) The app reaches it on its internal HTTPS origin only.
  assert.doesNotMatch(main, /http:\/\/\$\{render/);
  assert.equal(count(main, /'https:\/\/\$\{render!\.outputs\.fqdn\}'/g), 2);
  // The local image script builds the same Dockerfile.
  assert.match(
    read("scripts/local-image.mjs"),
    /"services\/render\/Dockerfile"/,
  );
});

test("convert service (DG-388): internal-only Container App on its dedicated profile, off by default, Key Vault token, wired to the app, built by the release task", () => {
  const convertModule = declaration(main, "convert").body;
  // Off by default: its dedicated node is billed while it runs.
  assert.match(main, /param convertService bool = false/);
  assert.match(
    convertModule,
    /^module convert 'modules\/convert\.bicep' = if \(deployWorkloads && convertService\) \{/,
  );
  assert.match(convertModule, /environmentId: environment\.outputs\.id\n/);
  assert.match(convertModule, /identityId: convertIdentity\.id\n/);
  assert.match(convertModule, /image: convertImage\n/);
  assert.match(convertModule, /cpu: convertCpu\n/);
  assert.match(convertModule, /memory: convertMemory\n/);
  assert.match(convertModule, /jobs: convertJobs\n/);
  assert.match(convertModule, /maxReplicas: convertMaxReplicas\n/);
  // The planned size (8 vCPU, 16 GiB) as parameters, on a D8 node.
  assert.match(main, /param convertCpu string = '8\.0'/);
  assert.match(main, /param convertMemory string = '16Gi'/);
  assert.match(main, /param convertProfileType string = 'D8'/);
  assert.match(main, /param convertMaxReplicas int = 1/);
  // The dedicated profile `convert` exists only with the service, and the
  // service runs on it (Consumption stops at 4 vCPU).
  assert.match(convertModule, /workloadProfileName: 'convert'\n/);
  assert.match(
    convert,
    /environmentId: environmentId\n\s+workloadProfileName: workloadProfileName\n/,
  );
  assert.match(
    objectBlock(main, "module environment 'modules/environment.bicep' = {"),
    /convertProfileType: convertService \? convertProfileType : ''\n\s+convertProfileMaxCount: convertMaxReplicas\n/,
  );
  assert.match(
    environmentModule,
    /empty\(convertProfileType\)\n\s+\? \[\]\n\s+: \[\n\s+\{\n\s+name: 'convert'\n\s+workloadProfileType: convertProfileType\n\s+minimumCount: 1\n\s+maximumCount: convertProfileMaxCount\n/,
  );

  assert.equal(declarations(convert).length, 1);
  assert.equal(
    declaration(convert, "convert").type,
    "Microsoft.App/containerApps",
  );
  assert.match(convert, /external: false/);
  assert.doesNotMatch(convert, /external: true/);
  assert.match(convert, /allowInsecure: false/);
  assert.match(convert, /minReplicas: 1\n/);
  assert.match(convert, /activeRevisionsMode: 'Single'/);
  // The port the image listens on, and every platform probe on /healthz.
  const dockerfile = read("services/convert/Dockerfile");
  const imagePort = dockerfile.match(/\bPORT=(\d+)\b/)[1];
  assert.match(dockerfile, new RegExp(`^EXPOSE ${imagePort}$`, "m"));
  assert.match(convert, new RegExp(`^var port = ${imagePort}$`, "m"));
  assert.match(convert, /targetPort: port\n/);
  for (const type of ["Liveness", "Readiness", "Startup"])
    assert.match(
      convert,
      new RegExp(
        `type: '${type}'\\s+httpGet: \\{\\s+path: '/healthz'\\s+port: port\\s+scheme: 'HTTP'`,
      ),
      type,
    );
  assert.equal(count(convert, /path: '/g), 3);
  assert.match(
    read("services/convert/service.py"),
    /self\.path == "\/healthz"/,
  );
  // Exactly the token (a Key Vault reference through its own identity), the
  // job count and the port: the names the service reads.
  const service = read("services/convert/service.py");
  assert.deepEqual(
    [...convert.matchAll(/\{ name: '([A-Z_]+)', /g)].map((m) => m[1]).sort(),
    ["ATLAS_CONVERT_MAX_JOBS", "ATLAS_CONVERT_SERVICE_TOKEN", "PORT"],
  );
  for (const name of [
    "ATLAS_CONVERT_MAX_JOBS",
    "ATLAS_CONVERT_SERVICE_TOKEN",
    "PORT",
  ])
    assert.match(service, new RegExp(`os\\.environ\\.get\\("${name}"`), name);
  assert.match(
    convert,
    /\{ name: 'ATLAS_CONVERT_SERVICE_TOKEN', secretRef: 'convert-service-token' \}/,
  );
  assert.match(
    convert,
    /\{ name: 'ATLAS_CONVERT_MAX_JOBS', value: string\(jobs\) \}/,
  );
  assert.match(convert, /\{ name: 'PORT', value: string\(port\) \}/);
  assert.match(convert, /secrets: secrets\n/);
  assert.equal(count(convertModule, /kvSecret\(/g), 1);
  assert.match(
    convertModule,
    /secrets: \[\n {6}kvSecret\('convert-service-token', secretNames\.convertServiceToken, vault\.outputs\.uri, convertIdentity\.id\)\n {4}\]/,
  );
  assert.doesNotMatch(
    `${convert}\n${convertModule}`,
    /DATABASE|CURSOR|ENTRA|PEPPER|RENDER|databaseUrl|cursorKeys|apiKeyPepper|entraClientSecret/,
  );
  // Its own identity: used only by the service and the registry's pull
  // list, with Secrets User on its own token secret.
  assert.match(
    declaration(main, "convertIdentity").body,
    /name: 'id-\$\{namePrefix\}-convert'/,
  );
  for (const d of declarations(main))
    if (!["convert", "convertIdentity", "registry"].includes(d.symbol))
      assert.doesNotMatch(d.body, /convertIdentity/, d.symbol);
  assert.equal(count(convertModule, /convertIdentity\.id/g), 2);
  assert.equal(count(main, /convertIdentity\.properties\.principalId/g), 2);
  assert.match(
    arrayBlock(main, "    pullPrincipalIds: ["),
    /convertIdentity\.properties\.principalId/,
  );
  assert.match(
    objectBlock(main, "var workloadPrincipalIds = {"),
    /convert: convertIdentity\.properties\.principalId/,
  );
  assert.match(
    arrayBlock(main, "var secretAccess = ["),
    /identity: 'convert'\n {4}secrets: \[\n {6}secretNames\.convertServiceToken\n {4}\]/,
  );
  // The app: the service's internal HTTPS origin and the same secret, both
  // only with the switch; the names are the ones the server reads.
  assert.deepEqual(CONVERT_SERVICE_ENVIRONMENT, {
    url: "ATLAS_CONVERT_SERVICE_URL",
    token: "ATLAS_CONVERT_SERVICE_TOKEN",
  });
  assert.match(
    main,
    /convertService\n {4}\? \[\n {8}\{ name: 'ATLAS_CONVERT_SERVICE_URL', value: 'https:\/\/\$\{convert!\.outputs\.fqdn\}' \}\n {8}\{ name: 'ATLAS_CONVERT_SERVICE_TOKEN', secretRef: 'convert-service-token' \}\n {6}\]\n {4}: \[\]/,
  );
  assert.match(
    declaration(main, "app").body,
    /convertService\n {8}\? \[kvSecret\('convert-service-token', secretNames\.convertServiceToken, vault\.outputs\.uri, appIdentity\.id\)\]\n {8}: \[\]/,
  );
  assert.doesNotMatch(main, /http:\/\/\$\{convert/);
  assert.equal(count(main, /'https:\/\/\$\{convert!\.outputs\.fqdn\}'/g), 2);
  assert.match(
    convert,
    /^output fqdn string = convert\.properties\.configuration\.ingress\.fqdn$/m,
  );
  assert.equal(
    convertServiceConfigFrom({
      url: "https://atlas-convert.internal.example-1234.westeurope.azurecontainerapps.io",
      token: "a".repeat(64),
    }).status,
    "configured",
  );
  assert.doesNotMatch(
    Object.values(infra).join("\n"),
    /ATLAS_CONVERT_SERVICE_TOKEN', value:/,
  );
  assert.match(
    example.parameters.convertImage.value,
    /^crexample\.azurecr\.io\/atlas-convert@sha256:0{64}$/,
  );
  assert.equal(example.parameters.convertService.value, false);
  assert.equal(example.parameters.convertCpu.value, "8.0");
  assert.equal(example.parameters.convertMemory.value, "16Gi");
  assert.match(
    read("scripts/local-image.mjs"),
    /"services\/convert\/Dockerfile"/,
  );
});

test("Key Vault secrets: one list in the template, the same list in the contract", () => {
  const names = [
    ...objectBlock(main, "var secretNames = {").matchAll(/'(atlas-[a-z-]+)'/g),
  ]
    .map((m) => m[1])
    .sort();
  assert.equal(names.length, 15);
  const section = contract.slice(
    contract.indexOf("## Key Vault secrets"),
    contract.indexOf("## Jobs"),
  );
  const documented = [...section.matchAll(/^\| `(atlas-[a-z-]+)` +\|/gm)]
    .map((m) => m[1])
    .sort();
  assert.deepEqual(documented, names);
  // Every reference uses a listed name, through a managed identity.
  for (const [, secret] of `${main}\n${jobs}`.matchAll(
    /kvSecret\('[a-z-]+', secretNames\.(\w+)/g,
  ))
    assert.ok(
      objectBlock(main, "var secretNames = {").includes(`${secret}:`),
      secret,
    );
});

test("role assignments: no identity has a role on the whole vault, workloads read single secrets only", () => {
  const assignments = roleAssignments();
  // The complete list. A new assignment anywhere fails here until reviewed.
  assert.deepEqual(
    assignments
      .map(
        (a) =>
          `${a.file} ${a.symbol}: ${a.role} on ${a.scope} to ${a.principal}`,
      )
      .sort(),
    [
      "main.bicep deployerRelease: custom role releaseRoleDefinition on resourceGroup to deploymentPrincipalId",
      "main.bicep releaseAppAccess: custom role releaseResourceRoleDefinition on Microsoft.App/containerApps to grant.principalId",
      "main.bicep releaseEnvironmentAccess: custom role releaseResourceRoleDefinition on Microsoft.App/managedEnvironments to grant.principalId",
      "main.bicep releaseIdentityAccess: custom role releaseResourceRoleDefinition on Microsoft.ManagedIdentity/userAssignedIdentities to grant.principalId",
      "main.bicep releaseImageJobAccess: custom role releaseJobImageRoleDefinition on Microsoft.App/jobs to grant.principalId",
      "main.bicep releaseRegistryAccess: custom role releaseResourceRoleDefinition on Microsoft.ContainerRegistry/registries to grant.principalId",
      "main.bicep releaseRunJobAccess: custom role releaseResourceRoleDefinition on Microsoft.App/jobs to grant.principalId",
      "main.bicep releaseTaskRelease: custom role releaseRoleDefinition on resourceGroup to releaseTaskPrincipalId",
      "modules/keyvault.bicep officer: Key Vault Secrets Officer on Microsoft.KeyVault/vaults to vaultOfficerPrincipalId",
      "modules/registry.bicep pull: AcrPull on Microsoft.ContainerRegistry/registries to principalId",
      "modules/registry.bicep push: AcrPush on Microsoft.ContainerRegistry/registries to pushPrincipalId",
      "modules/registry.bicep taskPull: AcrPull on Microsoft.ContainerRegistry/registries to taskPullPrincipalId",
      "modules/secret-access.bicep readers: Key Vault Secrets User on Microsoft.KeyVault/vaults/secrets to principalId",
    ],
  );
  // Stated as rules too, for a readable failure.
  for (const a of assignments) {
    if (a.scope === "Microsoft.KeyVault/vaults")
      assert.deepEqual(
        [a.role, a.principal],
        ["Key Vault Secrets Officer", "vaultOfficerPrincipalId"],
        `${a.file} ${a.symbol}: only the secrets officer has a role on the whole vault`,
      );
    if (a.role.startsWith("Key Vault Secrets User"))
      assert.equal(a.scope, "Microsoft.KeyVault/vaults/secrets", a.symbol);
    assert.ok(!a.role.startsWith("unknown"), `${a.file} ${a.symbol}`);
  }
  // The officer is the operator's parameter, never a workload identity; the
  // vault module takes no other principal.
  assert.match(main, /vaultOfficerPrincipalId: keyVaultOfficerPrincipalId\n/);
  assert.deepEqual(
    [...infra["modules/keyvault.bicep"].matchAll(/^param (\w+) /gm)].map(
      (m) => m[1],
    ),
    [
      "location",
      "vaultName",
      "tags",
      "vaultOfficerPrincipalId",
      "publicAccess",
    ],
  );
  assert.doesNotMatch(
    Object.values(infra).join("\n"),
    /accessPolicies|enableRbacAuthorization: false/,
  );
  // The secret readers exist only with the workloads (the secrets exist by
  // then), and the app and the jobs wait for them.
  assert.equal(count(main, /'modules\/secret-access\.bicep'/g), 1);
  assert.match(
    declaration(main, "secretReaders").body,
    /^module secretReaders 'modules\/secret-access\.bicep' = \[\n {2}for access in grantedSecretAccess: if \(deployWorkloads\) \{\n {4}name: 'atlas-secret-access-\$\{access\.identity\}'\n {4}params: \{\n {6}vaultName: vault\.outputs\.name\n {6}principalId: workloadPrincipalIds\[access\.identity\]\n {6}secretNames: access\.secrets\n/,
  );
  for (const workload of ["app", "jobs", "render", "convert"])
    assert.match(
      declaration(main, workload).body,
      /if \(deployWorkloads(?: && (?:render|convert)Service)?\) \{\n {2}name: '[a-z-]+'\n {2}dependsOn: \[\n {4}secretReaders\n(?: {4}\/\/.*\n)* {4}privateEndpoints\n {2}\]\n/,
      workload,
    );
});

// The custom roles of the two release identities (DG-64 milestone "Narrower
// deployer role"): exactly what a release does, every `az` call of
// scripts/deploy/ mapped below (AZ_COMMANDS), each role assigned only on the
// resources a release touches. Not yet checked against Azure; a full release
// under them is in pilot acceptance (DG-456). Changing them changes these
// lists on purpose.
const RELEASE_ROLES = {
  // On the resource group: `az containerapp list` (render-release.sh,
  // convert-release.sh look for their service by name).
  releaseRoleDefinition: ["Microsoft.App/containerApps/read"],
  // On each resource below that a release reads, changes or runs.
  releaseResourceRoleDefinition: [
    "Microsoft.App/containerApps/read",
    "Microsoft.App/containerApps/write",
    "Microsoft.App/containerApps/revisions/*",
    "Microsoft.App/jobs/read",
    "Microsoft.App/jobs/write",
    "Microsoft.App/jobs/start/action",
    "Microsoft.App/jobs/stop/action",
    "Microsoft.App/jobs/executions/read",
    "Microsoft.App/managedEnvironments/read",
    "Microsoft.App/managedEnvironments/join/action",
    "Microsoft.ManagedIdentity/userAssignedIdentities/assign/action",
    "Microsoft.ContainerRegistry/registries/read",
    "Microsoft.ContainerRegistry/registries/runs/read",
    "Microsoft.ContainerRegistry/registries/tasks/read",
  ],
  // On the jobs a release only points at the new image.
  releaseJobImageRoleDefinition: [
    "Microsoft.App/jobs/read",
    "Microsoft.App/jobs/write",
  ],
};

// The actions of a role definition in main.bicep, checked for shape: one
// permission entry, no data action and no exclusion.
const roleActions = (symbol) => {
  const definition = declaration(main, symbol).body;
  const permissions = arrayBlock(definition, "    permissions: [");
  assert.equal(count(permissions, /^ {6}\{$/gm), 1, `${symbol}: one entry`);
  const actionsBlock = arrayBlock(permissions, "        actions: [");
  const actions = actionsBlock
    .split("\n")
    .slice(1)
    .map((line) => line.match(/^ {10}'([^']+)'$/)?.[1]);
  assert.ok(!actions.includes(undefined), actionsBlock);
  assert.equal(new Set(actions).size, actions.length, `${symbol}: repeated`);
  for (const key of ["notActions", "dataActions", "notDataActions"])
    assert.match(
      permissions,
      new RegExp(`^ {8}${key}: \\[\\]$`, "m"),
      `${symbol}: ${key}`,
    );
  assert.equal(
    count(permissions, /^ {8}\w+:/gm),
    4,
    `${symbol}: actions, notActions, dataActions, notDataActions only`,
  );
  return actions;
};

// The text of a `var` in main.bicep, up to the next declaration or comment.
const varText = (name) => {
  const from = main.indexOf(`\nvar ${name} = `);
  assert.ok(from >= 0, name);
  const rest = main.slice(from + 1);
  const end = rest
    .slice(1)
    .search(/\n(?:var |func |resource |module |\/\/|\n)/);
  return rest.slice(0, end + 2);
};

// Every per-resource assignment of the release identities in main.bicep:
// the role, the resource type and the resource names it is assigned on,
// read from the `existing` loop that is its scope and the name list behind
// that loop. `<p>` stands for the name prefix, `<app>` for appName.
const releaseAccess = () => {
  const jobNames = Object.fromEntries(
    [
      ...objectBlock(main, "var jobNames = {").matchAll(/(\w+): '([a-z-]+)'/g),
    ].map((m) => [m[1], m[2]]),
  );
  const identityNames = Object.fromEntries(
    declarations(main)
      .filter(
        (d) =>
          d.type === "Microsoft.ManagedIdentity/userAssignedIdentities" &&
          !d.existing,
      )
      .map((d) => [
        d.symbol,
        d.body
          .match(/name: '(id-\$\{namePrefix\}-[a-z-]+)'/)[1]
          .replace("${namePrefix}", "<p>"),
      ]),
  );
  const resolve = (expression) =>
    [
      ...expression.matchAll(
        /'\$\{appName\}(-[a-z]+)'|jobNames\.(\w+)|(\w+Identity)\.name|\b(appName|environmentName|registryName)\b/g,
      ),
    ].map(([, suffix, job, identity, plain]) => {
      if (suffix) return `<app>${suffix}`;
      if (job) return jobNames[job] ?? `unknown job ${job}`;
      if (identity) return identityNames[identity] ?? `unknown ${identity}`;
      return (
        { appName: "<app>", environmentName: "<environment>" }[plain] ??
        "<registry>"
      );
    });
  const roleSymbols = Object.fromEntries(
    [
      ...main.matchAll(
        /^var (\w+) = subscriptionResourceId\('Microsoft\.Authorization\/roleDefinitions', (\w+)\)$/gm,
      ),
    ].map((m) => [
      m[1],
      declarations(main).find(
        (d) =>
          d.type === "Microsoft.Authorization/roleDefinitions" &&
          d.body.includes(`\n  name: ${m[2]}\n`),
      )?.symbol,
    ]),
  );
  return declarations(main)
    .filter(
      (d) =>
        d.type === "Microsoft.Authorization/roleAssignments" &&
        d.body.includes("grant.principalId"),
    )
    .map((d) => {
      const loop = d.body.match(
        /^resource \w+ '[^']+' = \[\n {2}for \(grant, i\) in (\w+): \{\n {4}name: guid\((\w+)\[i\]\.id, grant\.principalId, (\w+)\)\n {4}scope: \2\[i\]\n/,
      );
      assert.ok(loop, `${d.symbol}: a loop over grants, scoped per grant`);
      const [, grants, target, roleVar] = loop;
      assert.match(
        d.body,
        new RegExp(
          `\\n {6}roleDefinitionId: ${roleVar}\\n {6}principalId: grant\\.principalId\\n {6}principalType: 'ServicePrincipal'\\n`,
        ),
        d.symbol,
      );
      const scope = declaration(main, target);
      assert.ok(scope.existing, `${d.symbol}: scope ${target} is existing`);
      assert.match(
        scope.body,
        new RegExp(
          `= \\[\\n {2}for grant in ${grants}: \\{\\n {4}name: grant\\.name\\n {2}\\}\\n\\]$`,
        ),
        target,
      );
      // Every grant list pairs the two release identities with one list
      // of names; releasePrincipalIds holds nothing else.
      const names = varText(grants).match(
        new RegExp(
          `^var ${grants} = releaseGrants\\(releasePrincipalIds, (.+)\\)\\n$`,
        ),
      )?.[1];
      assert.ok(names, `${grants}: releaseGrants(releasePrincipalIds, ...)`);
      return {
        symbol: d.symbol,
        role: roleSymbols[roleVar],
        type: scope.type,
        names: resolve(/^\w+$/.test(names) ? varText(names) : names),
      };
    });
};

test("release roles (DG-64): three custom roles limited to a release, never Contributor, each with a fixed name", () => {
  const assignments = roleAssignments();
  // The release workflow's principal (in the registry module: the push
  // principal), the registry release task's identity (there: the task's
  // pull principal), and in the per-resource loops either of them.
  const releasePrincipals = [
    "deploymentPrincipalId",
    "releaseTaskPrincipalId",
    "pushPrincipalId",
    "taskPullPrincipalId",
    "grant.principalId",
  ];
  for (const a of assignments)
    if (releasePrincipals.includes(a.principal))
      assert.ok(
        !["Contributor", "Owner", "User Access Administrator"].includes(a.role),
        `${a.file} ${a.symbol}: ${a.role} on ${a.scope} to ${a.principal}; a release identity gets the custom release roles, never ${a.role}`,
      );
  assert.match(infra["modules/registry.bicep"], /^param pushPrincipalId /m);
  assert.match(main, /^ {4}pushPrincipalId: deploymentPrincipalId\n/m);
  // A loop's principal is one of the two release identities, never another.
  assert.match(
    main,
    /^var releasePrincipalIds = filter\(\[deploymentPrincipalId, releaseTaskPrincipalId\], id => !empty\(id\)\)$/m,
  );
  assert.match(
    main,
    /^func releaseGrants\(principalIds array, names array\) array =>\n {2}flatten\(map\(principalIds, id => map\(names, name => \{ principalId: id, name: name \}\)\)\)$/m,
  );
  assert.equal(count(main, /grant\.principalId/g), 12, "six loops, two each");
  assert.equal(count(main, /releasePrincipalIds/g), 7);

  // Three custom role definitions in all templates, each scoped to the
  // resource group, with a fixed name and exactly its actions.
  assert.deepEqual(
    Object.entries(infra).flatMap(([file, text]) =>
      declarations(text)
        .filter((d) => d.type === "Microsoft.Authorization/roleDefinitions")
        .map((d) => `${file} ${d.symbol}`),
    ),
    [
      "main.bicep releaseRoleDefinition",
      "main.bicep releaseResourceRoleDefinition",
      "main.bicep releaseJobImageRoleDefinition",
    ],
  );
  for (const [symbol, name, key] of [
    ["releaseRoleDefinition", "releaseRoleName", "atlas-release-role"],
    [
      "releaseResourceRoleDefinition",
      "releaseResourceRoleName",
      "atlas-release-resource-role",
    ],
    [
      "releaseJobImageRoleDefinition",
      "releaseJobImageRoleName",
      "atlas-release-job-image-role",
    ],
  ]) {
    const definition = declaration(main, symbol).body;
    assert.match(
      definition,
      new RegExp(
        `= if \\(!empty\\(deploymentPrincipalId\\) \\|\\| !empty\\(releaseTaskPrincipalId\\)\\) \\{\\n {2}name: ${name}\\n`,
      ),
      symbol,
    );
    assert.match(
      main,
      new RegExp(
        `^var ${name} = guid\\(resourceGroup\\(\\)\\.id, '${key}'\\)$`,
        "m",
      ),
      symbol,
    );
    assert.match(definition, /^ {4}type: 'CustomRole'$/m, symbol);
    assert.match(
      definition,
      /^ {4}assignableScopes: \[\n {6}resourceGroup\(\)\.id\n {4}\]$/m,
      symbol,
    );
    assert.deepEqual(
      [...roleActions(symbol)].sort(),
      [...RELEASE_ROLES[symbol]].sort(),
      `${symbol}: its actions`,
    );
  }
  // Display names are unique in a tenant: no two roles share one, and the
  // per-resource role does not take the name the group-wide role had before
  // it narrowed (a redeploy renames that one while it creates this one).
  const displayNames = Object.keys(RELEASE_ROLES).map(
    (symbol) =>
      declaration(main, symbol).body.match(/^ {4}roleName: '([^']+)'$/m)[1],
  );
  assert.equal(new Set(displayNames).size, 3);
  assert.ok(
    !displayNames.includes(
      "Atlas release (${resourceGroup().name}, ${suffix})",
    ),
  );

  // The group-wide assignments keep their fixed names, so a redeploy
  // narrows them in place, and wait for the definition.
  for (const [symbol, principal] of [
    ["deployerRelease", "deploymentPrincipalId"],
    ["releaseTaskRelease", "releaseTaskPrincipalId"],
  ])
    assert.match(
      declaration(main, symbol).body,
      new RegExp(
        `= if \\(!empty\\(${principal}\\)\\) \\{\\n {2}name: guid\\(resourceGroup\\(\\)\\.id, ${principal}, releaseRole\\)\\n {2}dependsOn: \\[\\n {4}releaseRoleDefinition\\n {2}\\]\\n`,
      ),
      symbol,
    );
  // Each per-resource assignment waits for its role definition and, for an
  // app or a job, for the module that creates it.
  for (const [symbol, waits] of [
    ["releaseAppAccess", ["app", "render", "convert"]],
    ["releaseRunJobAccess", ["jobs"]],
    ["releaseImageJobAccess", ["jobs"]],
    ["releaseEnvironmentAccess", ["environment"]],
    ["releaseRegistryAccess", ["registry"]],
    ["releaseIdentityAccess", []],
  ]) {
    const body = declaration(main, symbol).body;
    const role = body.match(/roleDefinitionId: (\w+)/)[1];
    const definition = {
      releaseRole: "releaseRoleDefinition",
      releaseResourceRole: "releaseResourceRoleDefinition",
      releaseJobImageRole: "releaseJobImageRoleDefinition",
    }[role];
    assert.deepEqual(
      arrayBlock(body, "    dependsOn: [")
        .split("\n")
        .slice(1)
        .map((line) => line.trim()),
      [...waits, definition],
      symbol,
    );
  }
});

test("release roles (DG-64): assigned on exactly the resources a release touches", () => {
  assert.deepEqual(
    roleAssignments()
      .filter((a) => a.file === "main.bicep")
      .map((a) => `${a.symbol}: ${a.role} on ${a.scope} to ${a.principal}`)
      .sort(),
    [
      "deployerRelease: custom role releaseRoleDefinition on resourceGroup to deploymentPrincipalId",
      "releaseAppAccess: custom role releaseResourceRoleDefinition on Microsoft.App/containerApps to grant.principalId",
      "releaseEnvironmentAccess: custom role releaseResourceRoleDefinition on Microsoft.App/managedEnvironments to grant.principalId",
      "releaseIdentityAccess: custom role releaseResourceRoleDefinition on Microsoft.ManagedIdentity/userAssignedIdentities to grant.principalId",
      "releaseImageJobAccess: custom role releaseJobImageRoleDefinition on Microsoft.App/jobs to grant.principalId",
      "releaseRegistryAccess: custom role releaseResourceRoleDefinition on Microsoft.ContainerRegistry/registries to grant.principalId",
      "releaseRunJobAccess: custom role releaseResourceRoleDefinition on Microsoft.App/jobs to grant.principalId",
      "releaseTaskRelease: custom role releaseRoleDefinition on resourceGroup to releaseTaskPrincipalId",
    ],
  );
  assert.deepEqual(
    releaseAccess().map(
      (a) => `${a.symbol}: ${a.role} on ${a.type} ${a.names.join(", ")}`,
    ),
    [
      "releaseAppAccess: releaseResourceRoleDefinition on Microsoft.App/containerApps <app>, <app>-render, <app>-convert",
      "releaseRunJobAccess: releaseResourceRoleDefinition on Microsoft.App/jobs atlas-migrate, atlas-db-roles",
      "releaseImageJobAccess: releaseJobImageRoleDefinition on Microsoft.App/jobs atlas-db-roles-init, atlas-backup, atlas-admin",
      "releaseEnvironmentAccess: releaseResourceRoleDefinition on Microsoft.App/managedEnvironments <environment>",
      "releaseRegistryAccess: releaseResourceRoleDefinition on Microsoft.ContainerRegistry/registries <registry>",
      "releaseIdentityAccess: releaseResourceRoleDefinition on Microsoft.ManagedIdentity/userAssignedIdentities id-<p>-app, id-<p>-db-roles, id-<p>-migrate, id-<p>-admin, id-<p>-backup, id-<p>-render, id-<p>-convert",
    ],
  );
  // The apps and the jobs exist only with the workloads, so their lists are
  // empty without them; the render and convert names only with the service.
  for (const name of [
    "releaseAppNames",
    "releaseRunJobNames",
    "releaseImageJobNames",
  ])
    assert.match(varText(name), /^var \w+ = deployWorkloads\n? *\? /, name);
  assert.match(
    varText("releaseAppNames"),
    /renderService \? \['\$\{appName\}-render'\] : \[\], convertService \? \['\$\{appName\}-convert'\] : \[\]/,
  );
  assert.match(
    varText("releaseIdentityNames"),
    /renderService \? \[renderIdentity\.name\] : \[\],\n {2}convertService \? \[convertIdentity\.name\] : \[\]\n/,
  );
  // The jobs a release runs and the jobs it only updates are the ones
  // azure-release.sh names (`job.sh run` and `job.sh update`).
  const release = read("scripts/deploy/azure-release.sh");
  const access = Object.fromEntries(
    releaseAccess().map((a) => [a.symbol, a.names]),
  );
  assert.deepEqual(
    [...release.matchAll(/job\.sh" run "\$\{app\}-([a-z-]+)"/g)].map(
      (m) => `atlas-${m[1]}`,
    ),
    access.releaseRunJobAccess,
  );
  assert.deepEqual(
    release
      .match(
        /^for job in ([a-z -]+); do\n {2}bash "\$\{here\}\/job\.sh" update /m,
      )[1]
      .split(" ")
      .map((job) => `atlas-${job}`),
    access.releaseImageJobAccess,
  );
});

test("release roles (DG-64, DG-80): no release identity can read, change or start the restore job, read its executions or assign its identity", () => {
  const jobNames = Object.fromEntries(
    [
      ...objectBlock(main, "var jobNames = {").matchAll(/(\w+): '([a-z-]+)'/g),
    ].map((m) => [m[1], m[2]]),
  );
  assert.equal(jobNames.restore, "atlas-restore");
  const actionsOf = Object.fromEntries(
    Object.keys(RELEASE_ROLES).map((symbol) => [symbol, roleActions(symbol)]),
  );
  const reaches = (actions, prefix) =>
    actions.some(
      (a) =>
        a === "*" ||
        a.startsWith(prefix) ||
        prefix.startsWith(a.replace(/\*$/, "")),
    );
  // Azure grants a role on its scope and everything below it. The restore
  // job is a top-level resource of the group, so only an assignment on the
  // group or on the job itself reaches it (the subscription is outside the
  // template). (1) The group-wide assignments of a release identity hold no
  // job action and nothing on identities.
  const releasePrincipals = [
    "deploymentPrincipalId",
    "releaseTaskPrincipalId",
    "grant.principalId",
  ];
  for (const a of roleAssignments())
    if (
      a.file === "main.bicep" &&
      a.scope === "resourceGroup" &&
      releasePrincipals.includes(a.principal)
    ) {
      const symbol = a.role.replace(/^custom role /, "");
      assert.ok(actionsOf[symbol], `${a.symbol}: ${a.role} is a release role`);
      for (const prefix of [
        "Microsoft.App/jobs/",
        "Microsoft.ManagedIdentity/",
      ])
        assert.ok(
          !reaches(actionsOf[symbol], prefix),
          `${a.symbol}: ${a.role} on the whole resource group grants ${prefix}*, which reaches ${jobNames.restore}`,
        );
    }
  // (2) No per-resource assignment names the restore job or its identity.
  const access = releaseAccess();
  for (const a of access)
    for (const name of a.names) {
      assert.notEqual(name, jobNames.restore, a.symbol);
      assert.notEqual(name, "id-<p>-restore", a.symbol);
      assert.ok(!name.startsWith("unknown"), `${a.symbol}: ${name}`);
    }
  // (3) Starting a job and reading its executions (which carry the session
  // token of a restore and the first administrator of a bootstrap) reach
  // only the two jobs a release runs.
  for (const a of access)
    if (a.type === "Microsoft.App/jobs") {
      const actions = actionsOf[a.role];
      if (
        reaches(actions, "Microsoft.App/jobs/start/action") ||
        reaches(actions, "Microsoft.App/jobs/executions/read")
      )
        assert.deepEqual(
          a.names,
          [jobNames.migrate, jobNames.dbRoles],
          `${a.symbol}: starts jobs or reads executions`,
        );
    }
  // (4) The job module declares the restore job under that name, so the
  // names above are the deployed ones.
  assert.match(
    jobs,
    /^resource restore 'Microsoft\.App\/jobs@[^']+' = if \(restoreJob\) \{\n {2}name: jobNames\.restore\n/m,
  );
});

test("release task identity (DG-64): AcrPull on the registry and the release roles, all only when releaseTaskPrincipalId is set", () => {
  // The main template's parameter behind a module's parameter.
  const passed = (file, name) => {
    if (file === "main.bicep") return name;
    const module = declarations(main).find(
      (d) => d.kind === "module" && d.type === file,
    );
    return module?.body.match(new RegExp(`^ {4}${name}: (\\w+)$`, "m"))?.[1];
  };
  // The single assignments that name the task's identity. Each one's
  // `if (!empty(...))` condition must be that same parameter: that condition
  // is the proof that an empty releaseTaskPrincipalId creates none of them.
  const set = roleAssignments()
    .filter((a) => passed(a.file, a.principal) === "releaseTaskPrincipalId")
    .map((a) => {
      const condition = declaration(infra[a.file], a.symbol).body.match(
        /^resource \w+ '[^']+' = if \(!empty\((\w+)\)\) \{\n/,
      )?.[1];
      assert.equal(
        passed(a.file, condition),
        "releaseTaskPrincipalId",
        `${a.file} ${a.symbol}: exists only with releaseTaskPrincipalId`,
      );
      return `${a.file} ${a.symbol}: ${a.role} on ${a.scope}`;
    })
    .sort();
  assert.deepEqual(set, [
    "main.bicep releaseTaskRelease: custom role releaseRoleDefinition on resourceGroup",
    "modules/registry.bicep taskPull: AcrPull on Microsoft.ContainerRegistry/registries",
  ]);
  // The per-resource loops reach it through releasePrincipalIds, which
  // drops an empty parameter (checked in the role test above). The
  // parameter reaches nothing else (no workload's pull list, no push): its
  // declaration, the registry module, releasePrincipalIds, the three role
  // definitions' conditions and the group-wide assignment's condition, name
  // and principal.
  assert.equal(count(main, /releaseTaskPrincipalId/g), 9);
  assert.match(
    infra["modules/registry.bicep"],
    /^param taskPullPrincipalId string = ''$/m,
  );
});

// What each `az` command in scripts/deploy/ needs from Azure (DG-64).
// `actions` must be granted by the release role assigned where the command
// acts: a Container Apps action on the apps (`at: "group"`: on the resource
// group), a job action on every job a release updates (`jobs: "run"`: only
// on the jobs it runs), an environment, identity or registry action on that
// resource. `other` says what else grants the call, or why it needs no Azure
// role. start-restore.sh and start-admin-bootstrap.sh run under the
// operator's own sign-in, never a release identity: what they do to the
// restore and administrator jobs is deliberately not granted to a release
// identity (the restore test above). A new `az` command fails the test
// below until it is added here.
const REGISTRY_READ = "Microsoft.ContainerRegistry/registries/read";
const AZ_COMMANDS = {
  login: { other: "signs in with the task's identity; no resource" },
  "account set": { other: "a local CLI setting; no resource" },
  "extension add": { other: "installs a CLI extension; no resource" },
  "acr show": { actions: [REGISTRY_READ] },
  "acr repository show": {
    actions: [REGISTRY_READ],
    other: "AcrPull or AcrPush (the registry's data plane)",
  },
  "acr task show-run": {
    actions: ["Microsoft.ContainerRegistry/registries/runs/read"],
  },
  "acr task list-runs": {
    actions: [
      "Microsoft.ContainerRegistry/registries/runs/read",
      "Microsoft.ContainerRegistry/registries/tasks/read",
    ],
  },
  "containerapp list": {
    actions: ["Microsoft.App/containerApps/read"],
    at: "group",
  },
  "containerapp show": { actions: ["Microsoft.App/containerApps/read"] },
  "containerapp update": {
    actions: [
      "Microsoft.App/containerApps/read",
      "Microsoft.App/containerApps/write",
      "Microsoft.App/managedEnvironments/join/action",
      "Microsoft.ManagedIdentity/userAssignedIdentities/assign/action",
    ],
  },
  "containerapp ingress traffic show": {
    actions: ["Microsoft.App/containerApps/read"],
  },
  "containerapp ingress traffic set": {
    actions: [
      "Microsoft.App/containerApps/read",
      "Microsoft.App/containerApps/write",
    ],
  },
  // DG-531: the rollout's way out of service; it reads and rewrites the
  // app's ingress, as a traffic change does.
  "containerapp ingress disable": {
    actions: [
      "Microsoft.App/containerApps/read",
      "Microsoft.App/containerApps/write",
    ],
  },
  // DG-531: the rollout reopens a fenced app, after counting the replicas
  // of every revision (revisions/* covers the replicas).
  "containerapp ingress enable": {
    actions: [
      "Microsoft.App/containerApps/read",
      "Microsoft.App/containerApps/write",
    ],
  },
  "containerapp replica list": {
    actions: ["Microsoft.App/containerApps/revisions/replicas/read"],
  },
  "containerapp revision show": {
    actions: ["Microsoft.App/containerApps/revisions/read"],
  },
  "containerapp revision list": {
    actions: ["Microsoft.App/containerApps/revisions/read"],
  },
  "containerapp revision deactivate": {
    actions: ["Microsoft.App/containerApps/revisions/deactivate/action"],
  },
  "containerapp job show": { actions: ["Microsoft.App/jobs/read"] },
  "containerapp job update": {
    actions: [
      "Microsoft.App/jobs/read",
      "Microsoft.App/jobs/write",
      "Microsoft.App/managedEnvironments/join/action",
      "Microsoft.ManagedIdentity/userAssignedIdentities/assign/action",
    ],
  },
  "containerapp job start": {
    actions: ["Microsoft.App/jobs/start/action"],
    jobs: "run",
  },
  "containerapp job stop": {
    actions: ["Microsoft.App/jobs/stop/action"],
    jobs: "run",
  },
  "containerapp job execution show": {
    actions: ["Microsoft.App/jobs/executions/read"],
    jobs: "run",
  },
};

test("release roles (DG-64): every az command in scripts/deploy/ maps to a release role action where it acts, or a named exclusion", () => {
  const dir = new URL("../../scripts/deploy/", import.meta.url);
  const scripts = readdirSync(dir).filter((name) => name.endsWith(".sh"));
  // The actions each kind of scope holds: the group-wide role, and the role
  // of each per-resource assignment.
  const kinds = {
    releaseAppAccess: "app",
    releaseRunJobAccess: "runJob",
    releaseImageJobAccess: "imageJob",
    releaseEnvironmentAccess: "environment",
    releaseRegistryAccess: "registry",
    releaseIdentityAccess: "identity",
  };
  const granted = { group: roleActions("releaseRoleDefinition") };
  for (const a of releaseAccess()) {
    assert.ok(kinds[a.symbol], a.symbol);
    granted[kinds[a.symbol]] = roleActions(a.role);
  }
  const scopesOf = (action, needs) => {
    if (action.startsWith("Microsoft.App/containerApps/"))
      return [needs.at ?? "app"];
    if (action.startsWith("Microsoft.App/jobs/"))
      return needs.jobs === "run" ? ["runJob"] : ["runJob", "imageJob"];
    if (action.startsWith("Microsoft.App/managedEnvironments/"))
      return ["environment"];
    if (action.startsWith("Microsoft.ManagedIdentity/")) return ["identity"];
    if (action.startsWith("Microsoft.ContainerRegistry/")) return ["registry"];
    assert.fail(`no scope for ${action}`);
  };
  const grants = (action, needs) =>
    scopesOf(action, needs).every((kind) =>
      (granted[kind] ?? []).some((g) =>
        g.endsWith("/*") ? action.startsWith(g.slice(0, -1)) : g === action,
      ),
    );
  const used = new Set();
  let calls = 0;
  for (const name of scripts) {
    const text = readFileSync(new URL(name, dir), "utf8");
    // Whatever a script sources is in scripts/deploy/ too, so it is read here.
    for (const m of text.matchAll(/^\s*(?:source|\.) "\$\{here\}\/([^"]+)"/gm))
      assert.ok(scripts.includes(m[1]), `${name} sources ${m[1]}`);
    text.split("\n").forEach((line, index) => {
      const where = `scripts/deploy/${name}:${index + 1}`;
      if (/^\s*#/.test(line)) return;
      // The text of an error message is not a call: drop it before reading.
      const code = line.replace(/\bfail "(?:[^"\\]|\\.)*"/g, "");
      const commands = [
        ...code.matchAll(
          /(?:^|\$\(|\(|\|\|?|&&|;|!|\b(?:if|then|else|do|while|until|command|exec))\s*az((?: [a-z][a-z-]*)+)(?= |$)/g,
        ),
      ];
      // Every other `az` is a call this test cannot read, and fails it.
      assert.equal(
        count(code, /\baz [a-z]/g),
        commands.length,
        `${where}: an az call this test cannot read`,
      );
      for (const m of commands) {
        const command = m[1].trim();
        const needs = AZ_COMMANDS[command];
        assert.ok(
          needs,
          `${where}: az ${command} maps to no role action and no exclusion`,
        );
        used.add(command);
        calls += 1;
        for (const action of needs.actions ?? [])
          assert.ok(
            grants(action, needs),
            `${where}: az ${command} needs ${action} on ${scopesOf(action, needs).join(" and ")}, where no release role grants it`,
          );
      }
    });
  }
  assert.ok(calls > 30, `${calls} az calls read`);
  // No entry for a command no script runs any more.
  assert.deepEqual(
    Object.keys(AZ_COMMANDS).filter((command) => !used.has(command)),
    [],
  );
});

test("Key Vault access: each workload identity can read exactly the secrets its workload references", () => {
  const secretNames = Object.fromEntries(
    [
      ...objectBlock(main, "var secretNames = {").matchAll(
        /(\w+): '(atlas-[a-z-]+)'/g,
      ),
    ].map((m) => [m[1], m[2]]),
  );
  const secret = (key) => {
    assert.ok(key in secretNames, key);
    return secretNames[key];
  };
  const jobNames = Object.fromEntries(
    [
      ...objectBlock(main, "var jobNames = {").matchAll(/(\w+): '([a-z-]+)'/g),
    ].map((m) => [m[1], m[2]]),
  );
  // Identity symbol -> resource name, with `<p>` for the name prefix.
  const identities = Object.fromEntries(
    declarations(main)
      .filter(
        (d) =>
          d.type === "Microsoft.ManagedIdentity/userAssignedIdentities" &&
          !d.existing,
      )
      .map((d) => [
        d.symbol,
        d.body
          .match(/name: '(id-\$\{namePrefix\}-[a-z-]+)'/)[1]
          .replace("${namePrefix}", "<p>"),
      ]),
  );
  assert.deepEqual(
    Object.values(identities).sort(),
    Object.keys(SECRET_ACCESS).sort(),
  );
  // Every identity pulls images; nothing else in the registry module.
  assert.deepEqual(
    [
      ...arrayBlock(main, "    pullPrincipalIds: [").matchAll(
        /(\w+)\.properties\.principalId/g,
      ),
    ]
      .map((m) => identities[m[1]])
      .sort(),
    Object.keys(SECRET_ACCESS).sort(),
  );

  // Granted: the template's secretAccess list, through workloadPrincipalIds.
  const principalOf = Object.fromEntries(
    [
      ...objectBlock(main, "var workloadPrincipalIds = {").matchAll(
        /(\w+): (\w+)\.properties\.principalId/g,
      ),
    ].map((m) => [m[1], identities[m[2]]]),
  );
  const access = arrayBlock(main, "var secretAccess = [");
  const entries = [
    ...access.matchAll(/identity: '(\w+)'\s+secrets: \[([^\]]*)\]/g),
  ];
  assert.equal(entries.length, count(access, /identity:/g));
  const granted = {};
  for (const [, key, list] of entries) {
    const identity = principalOf[key];
    assert.ok(identity, key);
    assert.ok(!(identity in granted), `${identity} is listed once`);
    granted[identity] = [...list.matchAll(/secretNames\.(\w+)/g)]
      .map((m) => secret(m[1]))
      .sort();
    assert.equal(
      granted[identity].length,
      count(list, /\S+/g),
      `${identity}: only secretNames entries`,
    );
  }

  // Referenced: each workload's Key Vault references and the identity they
  // go through, which must be the workload's only identity.
  const referenced = {};
  const use = (identity, workloads, secrets) => {
    referenced[identity] ??= { workloads: [], secrets: [] };
    referenced[identity].workloads.push(...workloads);
    referenced[identity].secrets.push(...secrets);
  };
  const appModule = declaration(main, "app").body;
  const appIdentity = appModule.match(/identityId: (\w+)\.id\n/)[1];
  const appRefs = [
    ...appModule.matchAll(
      /kvSecret\('[a-z-]+', secretNames\.(\w+), vault\.outputs\.uri, (\w+)\.id\)/g,
    ),
  ];
  assert.equal(appRefs.length, count(appModule, /kvSecret\(/g));
  for (const ref of appRefs) assert.equal(ref[2], appIdentity, ref[0]);
  assert.match(main, /param appName string = 'atlas'/);
  use(
    identities[appIdentity],
    ["atlas"],
    appRefs.map((m) => secret(m[1])),
  );
  assert.equal(count(app, /userAssignedIdentities/g), 1);
  assert.match(
    app,
    /userAssignedIdentities: \{\n\s+'\$\{identityId\}': \{\}\n\s+\}/,
  );
  assert.match(app, /server: registryServer\n\s+identity: identityId\n/);

  // The render service (modules/render.bicep), named <appName>-render.
  const renderModule = declaration(main, "render").body;
  const renderIdentity = renderModule.match(/identityId: (\w+)\.id\n/)[1];
  const renderRefs = [
    ...renderModule.matchAll(
      /kvSecret\('[a-z-]+', secretNames\.(\w+), vault\.outputs\.uri, (\w+)\.id\)/g,
    ),
  ];
  assert.equal(renderRefs.length, count(renderModule, /kvSecret\(/g));
  for (const ref of renderRefs) assert.equal(ref[2], renderIdentity, ref[0]);
  assert.match(renderModule, /appName: '\$\{appName\}-render'\n/);
  use(
    identities[renderIdentity],
    ["atlas-render"],
    renderRefs.map((m) => secret(m[1])),
  );
  assert.equal(count(render, /userAssignedIdentities/g), 1);
  assert.match(
    render,
    /userAssignedIdentities: \{\n\s+'\$\{identityId\}': \{\}\n\s+\}/,
  );
  assert.match(render, /server: registryServer\n\s+identity: identityId\n/);

  // The convert service (modules/convert.bicep), named <appName>-convert.
  const convertModule = declaration(main, "convert").body;
  const convertIdentity = convertModule.match(/identityId: (\w+)\.id\n/)[1];
  const convertRefs = [
    ...convertModule.matchAll(
      /kvSecret\('[a-z-]+', secretNames\.(\w+), vault\.outputs\.uri, (\w+)\.id\)/g,
    ),
  ];
  assert.equal(convertRefs.length, count(convertModule, /kvSecret\(/g));
  for (const ref of convertRefs) assert.equal(ref[2], convertIdentity, ref[0]);
  assert.match(convertModule, /appName: '\$\{appName\}-convert'\n/);
  use(
    identities[convertIdentity],
    ["atlas-convert"],
    convertRefs.map((m) => secret(m[1])),
  );
  assert.equal(count(convert, /userAssignedIdentities/g), 1);
  assert.match(
    convert,
    /userAssignedIdentities: \{\n\s+'\$\{identityId\}': \{\}\n\s+\}/,
  );
  assert.match(convert, /server: registryServer\n\s+identity: identityId\n/);

  const jobsModule = declaration(main, "jobs").body;
  const jobIdentity = Object.fromEntries(
    [
      ...objectBlock(jobsModule, "    identityIds: {").matchAll(
        /(\w+): (\w+)\.id/g,
      ),
    ].map((m) => [m[1], identities[m[2]]]),
  );
  const jobResources = declarations(jobs).filter(
    (d) => d.type === "Microsoft.App/jobs",
  );
  assert.equal(jobResources.length, 5);
  for (const job of jobResources) {
    const keys = new Set(
      [...job.body.matchAll(/identityIds\.(\w+)/g)].map((m) => m[1]),
    );
    assert.equal(keys.size, 1, `${job.symbol} uses one identity`);
    const [key] = keys;
    assert.equal(count(job.body, /userAssignedIdentities/g), 1, job.symbol);
    assert.match(
      job.body,
      new RegExp(
        `userAssignedIdentities: \\{\\n\\s+'\\$\\{identityIds\\.${key}\\}': \\{\\}\\n\\s+\\}`,
      ),
      job.symbol,
    );
    assert.match(
      job.body,
      new RegExp(
        `registries: \\[\\n\\s+\\{\\n\\s+server: registryServer\\n\\s+identity: identityIds\\.${key}\\n\\s+\\}\\n\\s+\\]`,
      ),
      job.symbol,
    );
    const refs = [
      ...job.body.matchAll(
        /kvSecret\('[a-z-]+', secretNames\.(\w+), keyVaultUri, identityIds\.(\w+)\)/g,
      ),
    ];
    assert.equal(refs.length, count(job.body, /kvSecret\(/g), job.symbol);
    const names = job.body.includes("for job in dbRolesJobs:")
      ? [
          ...arrayBlock(jobs, "var dbRolesJobs = [").matchAll(
            /name: jobNames\.(\w+)/g,
          ),
        ].map((m) => jobNames[m[1]])
      : [jobNames[job.body.match(/^ {2}name: jobNames\.(\w+)$/m)[1]]];
    use(
      jobIdentity[key],
      names,
      refs.map((m) => secret(m[1])),
    );
  }

  for (const entry of Object.values(referenced)) {
    entry.workloads.sort();
    entry.secrets = [...new Set(entry.secrets)].sort();
  }
  assert.deepEqual(referenced, SECRET_ACCESS);
  assert.deepEqual(
    granted,
    Object.fromEntries(
      Object.entries(SECRET_ACCESS).map(([id, { secrets }]) => [id, secrets]),
    ),
  );
  // Every listed secret is read by some workload, and no identity reads all.
  assert.deepEqual(
    [...new Set(Object.values(granted).flat())].sort(),
    Object.values(secretNames).sort(),
  );

  // The contract documents the same table.
  const section = contract.slice(
    contract.indexOf("## Key Vault secrets"),
    contract.indexOf("## Jobs"),
  );
  const documented = Object.fromEntries(
    [
      ...section.matchAll(/^\| `(id-<p>-[a-z-]+)` +\|([^|]+)\|([^|]+)\|$/gm),
    ].map((m) => [
      m[1],
      {
        workloads: [...m[2].matchAll(/`([a-z-]+)`/g)].map((w) => w[1]).sort(),
        secrets: [...m[3].matchAll(/`(atlas-[a-z-]+)`/g)]
          .map((s) => s[1])
          .sort(),
      },
    ]),
  );
  assert.deepEqual(documented, SECRET_ACCESS);
});

test("jobs: contract names, ops image, no retries, nightly backup, fixed phases, no argument overrides", () => {
  assert.deepEqual(
    [...objectBlock(main, "var jobNames = {").matchAll(/(\w+): '([a-z-]+)'/g)]
      .map((m) => [m[1], m[2]])
      .sort(),
    [
      ["admin", "atlas-admin"],
      ["backup", "atlas-backup"],
      ["dbRoles", "atlas-db-roles"],
      ["dbRolesInit", "atlas-db-roles-init"],
      ["migrate", "atlas-migrate"],
      ["restore", "atlas-restore"],
    ],
  );
  // Five job resources, the first a loop over the two database role jobs.
  assert.equal(
    [...jobs.matchAll(/^resource \w+ 'Microsoft\.App\/jobs@/gm)].length,
    5,
  );
  assert.equal([...jobs.matchAll(/replicaRetryLimit: 0/g)].length, 5);
  assert.equal([...jobs.matchAll(/image: image/g)].length, 5);
  assert.match(
    jobs,
    /resource dbRoles 'Microsoft\.App\/jobs@[0-9-]+' = \[\s+for job in dbRolesJobs:/,
  );
  const dbRolesJobs = objectBlock(jobs, "var dbRolesJobs = [");
  assert.deepEqual(
    [
      ...dbRolesJobs.matchAll(
        /name: jobNames\.(\w+)\s+args: \[\s+'([^']+)'\s+\]/g,
      ),
    ].map((m) => [m[1], m[2]]),
    [
      ["dbRoles", "--phase=grants"],
      ["dbRolesInit", "--phase=roles"],
    ],
  );
  assert.match(
    jobs,
    /output names array = concat\(\s+\[\s+dbRoles\[0\]\.name\s+dbRoles\[1\]\.name\s+migrate\.name\s+backup\.name\s+admin\.name\s+\],\s+restoreJob \? \[jobNames\.restore\] : \[\]\s+\)/,
  );
  assert.match(main, /output jobNames object = jobNames/);
  // The administrator bootstrap: identity settings as a value (an execution
  // template cannot carry a volume mount), the session token only at start.
  assert.doesNotMatch(
    jobs,
    /volumeMounts|volumes:|storageType|admin-identity-config/,
  );
  assert.match(
    jobs,
    /name: 'ATLAS_ADMIN_IDENTITY_CONFIG_JSON', value: string\(adminIdentityConfig\)/,
  );
  assert.doesNotMatch(
    jobs,
    /ATLAS_ADMIN_SESSION_TOKEN'|name: 'ATLAS_ADMIN_IDENTITY_CONFIG'/,
  );
  assert.match(jobs, /cronExpression: backupSchedule/);
  assert.match(main, /param backupSchedule string = '0 2 \* \* \*'/);
  for (const script of [
    "scripts/db-roles-managed.mjs",
    "scripts/migrate-managed.mjs",
    "scripts/backup-nightly.mjs",
    "scripts/admin-managed.mjs",
    "scripts/restore-job.mjs",
  ])
    assert.ok(jobs.includes(`'${script}'`), script);
  assert.match(jobs, /'--phase=grants'/);
  assert.match(jobs, /'--phase=roles'/);
  for (const name of [
    "ATLAS_DB_ADMIN_URL",
    "ATLAS_DB_MIGRATOR_PASSWORD",
    "ATLAS_DB_RUNTIME_PASSWORD",
    "ATLAS_DB_BACKUP_PASSWORD",
    "ATLAS_MIGRATION_DATABASE_URL",
    "ATLAS_BACKUP_DATABASE_URL",
    "ATLAS_BACKUP_GIT_URL",
    "ATLAS_BACKUP_GIT_SSH_KEY",
    "ATLAS_ADMIN_DATABASE_URL",
    "ATLAS_ADMIN_CLIENT_SECRET",
    "ATLAS_RESTORE_DATABASE_URL",
    "ATLAS_RESTORE_CLIENT_SECRET",
    "ATLAS_RESTORE_GIT_URL",
    "ATLAS_RESTORE_GIT_SSH_KEY",
  ])
    assert.match(jobs, new RegExp(`name: '${name}', secretRef: '`), name);
  assert.match(jobs, /name: 'ATLAS_BACKUP_TENANT_ID', value: tenantId/);
});

test("restore job (DG-80): manual only, off by default, read-only deploy key, never the push key", () => {
  const restore = declaration(jobs, "restore");
  assert.equal(restore.type, "Microsoft.App/jobs");
  // Deployed only on request: the owner adds the read-only key first.
  assert.match(main, /param restoreJob bool = false/);
  assert.match(jobs, /^param restoreJob bool$/m);
  assert.match(
    restore.body,
    /^resource restore 'Microsoft\.App\/jobs@[0-9-]+' = if \(restoreJob\) \{/,
  );
  assert.match(
    declaration(main, "jobs").body,
    /\n {4}restoreJob: restoreJob\n/,
  );
  // Its identity reads nothing while the job is off.
  const granted = main.slice(
    main.indexOf("var grantedSecretAccess = filter("),
    main.indexOf("\n)\n", main.indexOf("var grantedSecretAccess = filter(")),
  );
  assert.match(granted, /&& \(restoreJob \|\| access\.identity != 'restore'\)/);
  // Manual only: no schedule, no event trigger, one replica, no retry.
  assert.match(restore.body, /triggerType: 'Manual'\n/);
  assert.match(restore.body, /manualTriggerConfig: manual\n/);
  assert.doesNotMatch(
    restore.body,
    /scheduleTriggerConfig|eventTriggerConfig|cronExpression|triggerType: '(?!Manual)/,
  );
  assert.match(restore.body, /replicaRetryLimit: 0\n/);
  assert.match(
    restore.body,
    /command: \[\n\s+'node'\n\s+'scripts\/restore-job\.mjs'\n\s+\]/,
  );
  assert.doesNotMatch(restore.body, /\bargs:/);
  // The read-only deploy key, never the backup job's push key or its
  // database role.
  assert.match(main, /backupGitReadKey: 'atlas-backup-git-read-key'\n/);
  assert.match(
    restore.body,
    /kvSecret\('backup-git-read-key', secretNames\.backupGitReadKey, keyVaultUri, identityIds\.restore\)/,
  );
  assert.match(
    restore.body,
    /name: 'ATLAS_RESTORE_GIT_SSH_KEY', secretRef: 'backup-git-read-key'/,
  );
  assert.doesNotMatch(
    restore.body,
    /backupGitSshKey|backup-git-ssh-key|ATLAS_BACKUP_|backupDatabaseUrl/,
  );
  // The session token and arguments arrive only with an execution.
  assert.match(
    restore.body,
    /name: 'ATLAS_RESTORE_IDENTITY_CONFIG_JSON', value: string\(adminIdentityConfig\)/,
  );
  assert.doesNotMatch(restore.body, /ATLAS_RESTORE_SESSION_TOKEN/);
  assert.match(main, /restore: restoreIdentity\.properties\.clientId\n/);
});

test("PostgreSQL: version 16, private access, TLS required, retention placeholder", () => {
  const postgres = read("infra/azure/modules/postgres.bicep");
  assert.match(postgres, /version: '16'/);
  assert.match(postgres, /publicNetworkAccess: 'Disabled'/);
  assert.match(
    postgres,
    /name: 'require_secure_transport'\s+properties: \{\s+value: 'on'/,
  );
  // DG-245: migration 044 creates pg_trgm, which Azure allows only when listed.
  assert.match(
    postgres,
    /name: 'azure.extensions'\s+properties: \{\s+value: 'PG_TRGM'/,
  );
  assert.match(main, /param postgresBackupRetentionDays int = 35/);
  assert.match(main, /param postgresGeoRedundantBackup bool = false/);
  assert.match(main, /G-RETENTION/);
  const registry = read("infra/azure/modules/registry.bicep");
  assert.match(registry, /adminUserEnabled: false/);
  const vault = read("infra/azure/modules/keyvault.bicep");
  assert.match(vault, /enableRbacAuthorization: true/);
  assert.match(vault, /enablePurgeProtection: true/);
});

test("example parameters: template parameters only, placeholder values only", () => {
  const params = new Set(
    [...main.matchAll(/^param (\w+) /gm)].map((m) => m[1]),
  );
  for (const name of Object.keys(example.parameters))
    assert.ok(params.has(name), name);
  assert.ok(!("postgresAdminPassword" in example.parameters));
  const text = JSON.stringify(example);
  for (const uuid of text.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
  ) ?? [])
    assert.equal(uuid, "00000000-0000-0000-0000-000000000000");
  assert.match(
    example.parameters.publicOrigin.value,
    /^https:\/\/[a-z.]+\.example\.com$/,
  );
});

test("the vault refuses template deployments, so a deployer cannot read secrets through a parameter reference", () => {
  const vault = read("infra/azure/modules/keyvault.bicep");
  assert.match(vault, /enabledForTemplateDeployment: false/);
  assert.match(vault, /enabledForDeployment: false/);
  assert.match(vault, /enableRbacAuthorization: true/);
  assert.match(vault, /enablePurgeProtection: true/);
});

test("existing network: database and vault get private endpoints, and public access stays only during a move", () => {
  const postgres = read("infra/azure/modules/postgres.bicep");
  const vault = read("infra/azure/modules/keyvault.bicep");
  const endpoints = read("infra/azure/modules/private-endpoints.bicep");
  assert.match(
    main,
    /var dataPublicAccess = !privateNetwork && \(!existingNetwork \|\| keepPublicDataAccess\)/,
  );
  assert.match(main, /param keepPublicDataAccess bool = false/);
  assert.match(
    main,
    /module privateEndpoints 'modules\/private-endpoints.bicep' = if \(existingNetwork\)/,
  );
  assert.match(
    main,
    /infrastructureSubnetId: privateNetwork \? network!.outputs.appsSubnetId : existingAppsSubnetId/,
  );
  // The Azure-services rule admits every Azure customer: only without a network.
  assert.match(
    postgres,
    /firewallRules@[^']+' = if \(empty\(delegatedSubnetId\) && publicAccess\)/,
  );
  assert.match(
    postgres,
    /publicNetworkAccess: publicAccess \? 'Enabled' : 'Disabled'/,
  );
  assert.match(
    vault,
    /publicNetworkAccess: publicAccess \? 'Enabled' : 'Disabled'/,
  );
  for (const [zone, group] of [
    ["privatelink.postgres.database.azure.com", "postgresqlServer"],
    ["privatelink.vaultcore.azure.net", "vault"],
  ]) {
    assert.ok(endpoints.includes(`zone: '${zone}'`), zone);
    assert.ok(endpoints.includes(`groupId: '${group}'`), group);
  }
  // The app, the render and convert services and the jobs start only once
  // the endpoints exist.
  assert.equal(count(main, /^ {4}privateEndpoints$/gm), 4);
});

// DG-531: after a point-in-time restore the database lives on a new server.
// The template must manage that one from then on, and the runbook must place
// it with the names the template gives, or the next run adds a second
// endpoint, fails on a setting Azure fixes at creation, or falls back to the
// old server.
test("after a restore the template adopts the restored server by name, and the runbook places it as the template would", () => {
  const runbooks = read("docs/managed-runbooks.md");
  const network = read("infra/azure/modules/network.bicep");
  const endpoints = read("infra/azure/modules/private-endpoints.bicep");

  // One optional name, the derived one by default, used for every reference.
  assert.match(main, /^param postgresServerName string = ''$/m);
  assert.match(
    main,
    /^var postgresName = empty\(postgresServerName\) \? 'psql-\$\{namePrefix\}-\$\{suffix\}' : postgresServerName$/m,
  );
  assert.match(
    objectBlock(main, "module postgres 'modules/postgres.bicep' = {"),
    /\n {4}serverName: postgresName\n/,
  );
  for (const [path, text] of Object.entries(infra))
    assert.equal(
      count(text, /'psql-/g),
      path === "main.bicep" ? 1 : 0,
      `${path} derives the server name itself`,
    );
  // Everything else follows the module's outputs, so it moves with the name.
  assert.match(main, /postgresServerId: postgres\.outputs\.id/);
  assert.match(main, /postgresServerName: postgres\.outputs\.name/);
  assert.match(
    main,
    /output postgresServerName string = postgres\.outputs\.name/,
  );
  assert.equal(example.parameters.postgresServerName.value, "");

  const section = runbooks.slice(
    runbooks.indexOf("### 8b. Point-in-time restore of the database"),
    runbooks.indexOf("**Expected audit record.**", runbooks.indexOf("### 8b.")),
  );
  const step3 = section.slice(
    section.indexOf("3. **Restore into isolation.**"),
    section.indexOf("4. **Check the schema"),
  );
  assert.match(
    step3,
    /az postgres flexible-server restore --resource-group <rg> --name <new server> --source-server <old server> --restore-time <T>/,
  );

  // Private network: the original's delegated subnet and DNS zone.
  assert.match(network, /name: 'vnet-\$\{namePrefix\}'/);
  assert.match(network, /name: 'snet-postgres'/);
  assert.match(
    network,
    /name: '\$\{namePrefix\}\.private\.postgres\.database\.azure\.com'/,
  );
  assert.match(
    step3,
    /--subnet <ID of vnet-<p>\/snet-postgres> --private-dns-zone <p>\.private\.postgres\.database\.azure\.com/,
  );

  // Existing network: the endpoint and its zone group under the template's names.
  assert.match(
    endpoints,
    /name: 'pe-\$\{last\(split\(endpoint\.targetId, '\/'\)\)\}'/,
  );
  assert.match(
    endpoints,
    /key: 'postgres'\n\s+zone: 'privatelink\.postgres\.database\.azure\.com'\n\s+subnetId: postgresSubnetId\n\s+targetId: postgresServerId\n\s+groupId: 'postgresqlServer'/,
  );
  assert.match(
    endpoints,
    /privateLinkServiceConnections: \[\n\s+\{\n\s+name: endpoint\.key\n/,
  );
  assert.match(
    endpoints,
    /privateDnsZoneGroups@[^']+' = \[\n {2}for \(endpoint, i\) in endpoints: \{\n {4}parent: privateEndpoints\[i\]\n {4}name: 'default'\n/,
  );
  assert.match(
    endpoints,
    /privateDnsZoneConfigs: \[\n\s+\{\n\s+name: endpoint\.key\n/,
  );
  assert.match(
    step3,
    /az network private-endpoint create --resource-group <rg> --name pe-<new server> --subnet <postgresEndpointSubnetId, or privateEndpointSubnetId> --private-connection-resource-id <new server's resource ID> --group-id postgresqlServer --connection-name postgres`/,
  );
  assert.match(
    step3,
    /az network private-endpoint dns-zone-group create --resource-group <rg> --endpoint-name pe-<new server> --name default --private-dns-zone privatelink\.postgres\.database\.azure\.com --zone-name postgres`/,
  );

  // Geo-redundant backup is fixed at creation, and a restore leaves it off.
  assert.match(
    read("infra/azure/modules/postgres.bicep"),
    /geoRedundantBackup: geoRedundantBackup \? 'Enabled' : 'Disabled'/,
  );
  assert.match(
    step3,
    /\(`postgresGeoRedundantBackup=true`\): add `--geo-redundant-backup Enabled`/,
  );

  // The cut-over sets the name, so the next run keeps the restored server.
  assert.match(
    section,
    /Then set `postgresServerName` to the new server's name in your template parameter file and keep it there\./,
  );
});

test("monitoring (DG-81): off without recipients, email only, log alerts on the tables and lines the code writes, budget only with an amount", () => {
  const monitoring = infra["modules/monitoring.bicep"];
  // Nothing of it is deployed, and nothing billed, until recipients are set.
  assert.match(main, /^param alertEmails string\[\] = \[\]$/m);
  assert.match(main, /^param budgetAmount int = 0$/m);
  assert.match(main, /^param budgetStartDate string = ''$/m);
  const module = declaration(main, "monitoring");
  assert.match(
    module.body,
    /^module monitoring 'modules\/monitoring\.bicep' = if \(!empty\(alertEmails\)\) \{/,
  );
  assert.match(
    module.body,
    /logAnalyticsWorkspaceId: environment\.outputs\.logAnalyticsWorkspaceId/,
  );
  // The budget needs an amount and a start as well.
  assert.match(
    declaration(monitoring, "budget").body,
    /= if \(budgetAmount > 0 && !empty\(budgetStartDate\)\) \{/,
  );
  // Email receivers only, and no secret of any kind.
  const group = declaration(monitoring, "actionGroup").body;
  assert.deepEqual(
    [...group.matchAll(/^ {4}(\w+Receivers):/gm)].map((m) => m[1]),
    ["emailReceivers"],
  );
  for (const forbidden of [
    /secretRef/,
    /listKeys/,
    /@secure/,
    /webhook/i,
    /sms/i,
    /voice/i,
    /logicApp/i,
    /azureFunction/i,
    /runbook[A-Z]/,
  ])
    assert.doesNotMatch(monitoring, forbidden);
  // The environment writes the classic Log Analytics tables (destination
  // 'log-analytics'); every log alert reads one of them.
  assert.match(environmentModule, /destination: 'log-analytics'/);
  const queries = [...monitoring.matchAll(/^ {4}query: '(.+)'$/gm)].map(
    (m) => m[1],
  );
  assert.equal(queries.length, 7);
  for (const query of queries)
    assert.match(
      query,
      /^(ContainerAppConsoleLogs_CL|ContainerAppSystemLogs_CL) \| /,
    );
  // Every JSON line an alert or the dashboard looks for is still written by
  // the code.
  const sources = [
    "scripts/backup-nightly.mjs",
    "scripts/migrate-managed.mjs",
    "scripts/db-roles-managed.mjs",
    "server/managed/http.mjs",
    "server/managed/routes/auth.mjs",
    "server/managed/identity.mjs",
    "server/managed/app.mjs",
    "server/managed/start.mjs",
    "server/managed/db-telemetry.mjs",
    "server/managed/restore-test-status.mjs",
    "scripts/restore-test.mjs",
  ].map(read);
  const lines = [...monitoring.matchAll(/"(\w+)":"([a-z-]+)"/g)].map((m) => [
    m[1],
    m[2],
  ]);
  assert.deepEqual(lines.map(([key, value]) => `${key}:${value}`).sort(), [
    "backup:failed",
    "backup:pushed",
    "backup:unchanged",
    "dbRoles:failed",
    "event:db-telemetry",
    "event:directory-check",
    "event:login-refused",
    "event:request-complete",
    "event:request-failed",
    "event:request-failed",
    "event:server-started",
    "migration:failed",
    "outcome:unavailable",
    "restoreTest:failed",
    "restoreTest:overdue",
  ]);
  // DG-81: the session directory check logs its outcome as an argument of
  // logCheck (identity.mjs), not as a `key: "value"` literal.
  const identity = read("server/managed/identity.mjs");
  for (const [key, value] of lines)
    assert.ok(
      sources.some((text) => text.includes(`${key}: "${value}"`)) ||
        (key === "outcome" &&
          identity.includes(`logCheck("blocking", "${value}"`) &&
          identity.includes(`logCheck("background", "${value}"`)),
      `${key}: "${value}" is no longer written`,
    );
  // The directory alert counts only checks without an answer, never a
  // revocation (`lost`).
  const directoryQuery = queries.find((q) => q.includes("directory-check"));
  assert.match(directoryQuery, /"outcome":"unavailable"/);
  assert.doesNotMatch(directoryQuery, /lost/);
  assert.match(main, /param alertDirectoryUnavailableThreshold int = 5\n/);
  assert.match(
    main,
    /directoryUnavailableThreshold: alertDirectoryUnavailableThreshold\n/,
  );
  // DG-572: the number of days a restore test stays good reaches the app,
  // which says `overdue`.
  assert.match(main, /param alertRestoreTestDays int = 90\n/);
  assert.match(
    main.match(/^var appEnv = [\s\S]*?^\)$/m)[0],
    /name: 'ATLAS_RESTORE_TEST_DAYS', value: string\(alertRestoreTestDays\)/,
  );
  // The contract documents the switch.
  assert.match(contract, /alertEmails/);
});

test("monitoring dashboard (DG-81): the workbook holds exactly the documented log queries, the app's name in place of 'atlas'", () => {
  const monitoring = infra["modules/monitoring.bicep"];
  const start = contract.indexOf("### Queries for the logs");
  const documented = [
    ...contract
      .slice(start, contract.indexOf("\n### ", start + 1))
      .matchAll(/```kusto\n([\s\S]*?)\n```/g),
  ].map((m) => m[1]);
  assert.equal(documented.length, 5);
  const panels = [
    ...monitoring.matchAll(
      /^ {4}query: replace\('''([\s\S]*?)''', 'ContainerAppName_s == \\'atlas\\'', 'ContainerAppName_s == \\'\$\{appName\}\\''\)$/gm,
    ),
  ].map((m) => m[1]);
  assert.deepEqual(panels, documented);
  // Every query that names the app names it the documented way, so the
  // replacement reaches it.
  for (const query of documented.filter((q) =>
    q.includes("ContainerAppName_s"),
  ))
    assert.match(query, /ContainerAppName_s == 'atlas'/);
  // One shared workbook on the workspace, deployed with the alerts.
  const workbook = declaration(monitoring, "workbook").body;
  assert.match(
    workbook,
    /^resource workbook 'Microsoft\.Insights\/workbooks@[\d-]+' = \{/,
  );
  assert.match(workbook, /kind: 'shared'/);
  assert.match(workbook, /sourceId: logAnalyticsWorkspaceId/);
  assert.match(workbook, /serializedData: string\(workbookContent\)/);
  assert.match(monitoring, /map\(workbookQueries, panel => \{/);
});

test("the fencing checklist names every container app and job the templates provision (DG-531)", () => {
  const appNameDefault = /^param appName string = '([^']+)'$/m.exec(main)?.[1];
  assert.equal(appNameDefault, "atlas");
  const jobNamesBlock = /^var jobNames = \{\n([\s\S]*?)\n\}/m.exec(main)?.[1];
  assert.ok(jobNamesBlock, "main.bicep declares jobNames");
  const jobNameValues = [
    ...jobNamesBlock.matchAll(/^\s+\w+: '([^']+)'$/gm),
  ].map((match) => match[1]);
  assert.ok(jobNameValues.length >= 6);
  const provisioned = new Set(jobNameValues);
  // Every job a module creates takes its name from jobNames (jobs.bicep's
  // role jobs loop over entries named by it), and main.bicep creates none.
  const created = (type) =>
    new RegExp(`^resource \\w+ '${type}@[^']+' = (?!existing)`, "gm");
  assert.doesNotMatch(main, created("Microsoft\\.App/jobs"));
  assert.doesNotMatch(main, created("Microsoft\\.App/containerApps"));
  const moduleFiles = readdirSync(
    new URL("../../infra/azure/modules/", import.meta.url),
  ).filter((file) => file.endsWith(".bicep"));
  for (const file of moduleFiles) {
    const text = read(`infra/azure/modules/${file}`);
    for (const match of text.matchAll(created("Microsoft\\.App/jobs"))) {
      const head = text.slice(match.index, match.index + 400);
      assert.match(
        head,
        /\n\s+name: (jobNames\.\w+|job\.name)\n/,
        `${file}: a job named outside jobNames`,
      );
    }
    if (/name: job\.name/.test(text))
      for (const match of text.matchAll(/^\s+name: (jobNames\.\w+)$/gm))
        assert.ok(
          new RegExp(`^\\s+${match[1].split(".")[1]}: '`, "m").test(
            jobNamesBlock,
          ),
          `${file}: ${match[1]} is in jobNames`,
        );
    // A container app's name comes from the module's appName parameter.
    if (!created("Microsoft\\.App/containerApps").test(text)) continue;
    const call = new RegExp(
      `^module \\w+ 'modules/${file.replace(".", "\\.")}' = [^\\n]*\\{\\n([\\s\\S]*?)\\n\\}`,
      "m",
    ).exec(main)?.[1];
    assert.ok(call, `main.bicep deploys ${file}`);
    const value = /^\s+appName: (.+)$/m.exec(call)?.[1];
    assert.ok(value, `${file} gets an appName`);
    provisioned.add(
      value === "appName"
        ? appNameDefault
        : value.replace(/^'|'$/g, "").replace("${appName}", appNameDefault),
    );
  }
  assert.ok(provisioned.has("atlas") && provisioned.has("atlas-render"));
  const section = /### Fencing the writers\n([\s\S]*?)\n### /.exec(
    contract,
  )?.[1];
  assert.ok(section, "managed-deployment.md has the fencing checklist");
  const rows = [...section.matchAll(/^\| `([^`]+)`\s+\|/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual([...rows].sort(), [...provisioned].sort());
});
