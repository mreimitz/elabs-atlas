#!/usr/bin/env node
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * A stand-in for the `az` and `curl` commands that scripts/deploy/*.sh run,
 * for scripts/tests/deploy-scripts.test.mjs. It models one Container App with
 * multiple revisions, its traffic weights and its jobs in a JSON state file
 * (AZ_STUB_STATE), records every call, and answers the HTTP checks per
 * revision. It covers exactly the command shapes the scripts use and fails
 * loudly on anything else, so a changed script invocation shows up here.
 * It is not a model of Azure's behaviour beyond what the tests assert.
 *
 *   node azure-cli-stub.mjs az <args...>
 *   node azure-cli-stub.mjs curl <args...>
 */

const file = process.env.AZ_STUB_STATE;
const state = JSON.parse(readFileSync(file, "utf8"));
const save = () => writeFileSync(file, JSON.stringify(state, null, 2));
const [tool, ...args] = process.argv.slice(2);
state.calls.push([tool, ...args]);

function option(name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}
function values(name) {
  const index = args.indexOf(name);
  if (index === -1) return [];
  const out = [];
  for (let i = index + 1; i < args.length && !args[i].startsWith("--"); i++)
    out.push(args[i]);
  return out;
}
function print(value) {
  save();
  process.stdout.write(`${JSON.stringify(value)}\n`);
}
function refuse(message) {
  save();
  process.stderr.write(`stub: ${message}\n`);
  process.exit(2);
}

const domain = "example.azurecontainerapps.io";
const revisionFqdn = (name) => `${name}.${domain}`;
const appFqdn = () => `${state.app}.${domain}`;

function servingRevision() {
  const entries = state.traffic.filter((t) => (t.weight ?? 0) > 0);
  if (entries.length !== 1) return null;
  return (
    entries[0].revisionName ?? (entries[0].latestRevision ? state.latest : null)
  );
}

const SERVICES = ["render", "convert"];

function az() {
  const command = args
    .filter((a) => !a.startsWith("--"))
    .slice(0, 4)
    .join(" ");
  // The private service apps (`<app>-render`, render-release.sh, and
  // `<app>-convert`, convert-release.sh): present when the state has `render`
  // or `convert`; images by `repository:tag` in `images`.
  if (command.startsWith("containerapp list")) {
    const wanted = /^\[\?name=='([^']+)'\]\.name$/.exec(option("--query"))?.[1];
    if (!wanted || option("--output") !== "tsv") refuse("containerapp list");
    save();
    if (
      SERVICES.some(
        (service) => state[service] && wanted === `${state.app}-${service}`,
      )
    )
      process.stdout.write(`${wanted}\n`);
    return;
  }
  if (command.startsWith("acr repository show")) {
    const digest = (state.images ?? {})[option("--image")];
    if (!digest) refuse(`unknown image ${option("--image")}`);
    save();
    process.stdout.write(`${digest}\n`);
    return;
  }
  // The registry task that azure-release.sh runs in (`acr`): its login
  // server and its runs, each `{runId, task, createTime, status}`. A run with
  // `finishAfter: n` reports its status for the first n listings and
  // "Succeeded" after, so a test can watch the queue drain; `listings`
  // counts the listings.
  if (
    (args[0] === "login" && args.includes("--identity")) ||
    command.startsWith("account set") ||
    command.startsWith("extension add")
  )
    return save();
  if (command.startsWith("acr show")) {
    if (option("--query") !== "loginServer" || option("--output") !== "tsv")
      refuse("acr show");
    save();
    process.stdout.write(`${state.acr.loginServer}\n`);
    return;
  }
  if (command.startsWith("acr task show-run")) {
    const run = state.acr.runs.find((r) => r.runId === option("--run-id"));
    if (!run) refuse(`unknown run ${option("--run-id")}`);
    const { finishAfter: _, ...shown } = run;
    return print(shown);
  }
  if (command.startsWith("acr task list-runs")) {
    state.acr.listings = (state.acr.listings ?? 0) + 1;
    const listing = state.acr.listings;
    return print(
      state.acr.runs
        .filter((r) => r.task === option("--name"))
        .map(({ finishAfter, ...run }) => ({
          ...run,
          status:
            finishAfter !== undefined && listing > finishAfter
              ? "Succeeded"
              : run.status,
        })),
    );
  }
  const service = SERVICES.find(
    (name) => option("--name") === `${state.app}-${name}`,
  );
  if (command.startsWith("containerapp update") && service) {
    if (!state[service] || option("--container-name") !== `atlas-${service}`)
      refuse(`${service} update`);
    if (state[service].failUpdate) refuse(`${service} update failed`);
    state[service].image = option("--image");
    return print({});
  }
  if (
    option("--name") !== undefined &&
    args[0] === "containerapp" &&
    args[1] !== "job" &&
    option("--name") !== state.app
  )
    refuse(`unknown app ${option("--name")}`);
  if (command.startsWith("containerapp ingress traffic show"))
    return print(state.traffic);
  // DG-531: the rollout takes the app out of service this way.
  if (command.startsWith("containerapp ingress disable")) {
    if (state.failIngressDisable) refuse("ingress disable failed");
    state.ingressDisabled = true;
    return print({});
  }
  // DG-531: the rollout reopens a fenced app this way, with the settings it
  // was given; `ingressEnabled` records them.
  if (command.startsWith("containerapp ingress enable")) {
    if (state.failIngressEnable) refuse("ingress enable failed");
    if (!option("--type") || !option("--target-port"))
      refuse("ingress enable needs --type and --target-port");
    state.ingressDisabled = false;
    state.ingressEnabled = {
      type: option("--type"),
      targetPort: option("--target-port"),
      transport: option("--transport"),
    };
    return print({});
  }
  // A revision's running replicas: `replicas` when the state sets it, else
  // one for an active revision and none for an inactive one.
  if (command.startsWith("containerapp replica list")) {
    const revision = state.revisions[option("--revision")];
    if (!revision) refuse(`unknown revision ${option("--revision")}`);
    const count = revision.replicas ?? (revision.active ? 1 : 0);
    return print(
      Array.from({ length: count }, (_, i) => ({
        name: `${option("--revision")}-replica-${i}`,
      })),
    );
  }
  if (command.startsWith("containerapp ingress traffic set")) {
    if (state.failTrafficSet) refuse("traffic set failed");
    const weights = values("--revision-weight").map((pair) => {
      const [name, weight] = pair.split("=");
      if (!state.revisions[name]) refuse(`unknown revision ${name}`);
      return { revisionName: name, weight: Number(weight) };
    });
    if (weights.reduce((sum, w) => sum + w.weight, 0) !== 100)
      refuse("weights must add up to 100");
    state.traffic = weights;
    return print(state.traffic);
  }
  if (command.startsWith("containerapp revision show")) {
    const name = option("--revision");
    const revision = state.revisions[name];
    if (!revision) refuse(`unknown revision ${name}`);
    return print({
      name,
      properties: {
        fqdn: revisionFqdn(name),
        active: revision.active,
        provisioningState: revision.provisioningState ?? "Provisioned",
        template: {
          containers: [
            {
              name: "atlas",
              image: revision.image,
              env: [
                ...(revision.version
                  ? [{ name: "ATLAS_RELEASE_VERSION", value: revision.version }]
                  : []),
                ...(revision.commit
                  ? [{ name: "ATLAS_RELEASE_COMMIT", value: revision.commit }]
                  : []),
              ],
            },
          ],
        },
      },
    });
  }
  if (command.startsWith("containerapp revision list"))
    return print(
      Object.entries(state.revisions).map(([name, r]) => ({
        name,
        properties: {
          active: r.active,
          ...(r.createdTime ? { createdTime: r.createdTime } : {}),
        },
      })),
    );
  if (command.startsWith("containerapp revision deactivate")) {
    state.revisions[option("--revision")].active = false;
    return print({});
  }
  if (command.startsWith("containerapp show")) {
    state.appShows = (state.appShows ?? 0) + 1;
    if (
      state.failAppShowAfter !== undefined &&
      state.appShows > state.failAppShowAfter
    )
      refuse("transient failure");
  }
  if (command.startsWith("containerapp show"))
    return print({
      name: state.app,
      properties: {
        latestRevisionName: state.latest,
        // A disabled ingress is absent, as `az containerapp show` reports it.
        configuration: {
          ingress: state.ingressDisabled ? null : { fqdn: appFqdn() },
        },
      },
    });
  if (command.startsWith("containerapp update")) {
    if (option("--container-name") !== "atlas") refuse("container name");
    const name = `${state.app}--${option("--revision-suffix")}`;
    if (state.revisions[name]) refuse("revision exists");
    const env = Object.fromEntries(
      values("--set-env-vars").map((p) => p.split("=")),
    );
    state.revisions[name] = {
      active: true,
      image: option("--image"),
      version: env.ATLAS_RELEASE_VERSION,
      commit: env.ATLAS_RELEASE_COMMIT,
      ...state.newRevision,
    };
    state.latest = name;
    // A "latest revision" traffic entry now points at this revision.
    return print({});
  }
  if (command.startsWith("containerapp job show")) {
    const job = state.jobs[option("--name")];
    if (!job) refuse("unknown job");
    // `container` adds the rest of a job's container (command, args, env,
    // resources, volumeMounts) for the administrator bootstrap tests;
    // `triggerType` the configuration the restore tests check (DG-80).
    return print({
      properties: {
        ...(job.triggerType
          ? { configuration: { triggerType: job.triggerType } }
          : {}),
        template: {
          containers: [
            { name: option("--name"), image: job.image, ...job.container },
          ],
          ...(job.initContainers ? { initContainers: job.initContainers } : {}),
        },
      },
    });
  }
  if (command.startsWith("containerapp job update")) {
    const job = state.jobs[option("--name")];
    if (!job || option("--container-name") !== option("--name"))
      refuse("job update");
    job.image = option("--image");
    return print({});
  }
  if (command.startsWith("containerapp job start")) {
    const job = state.jobs[option("--name")];
    if (!job) refuse("unknown job");
    const file = option("--yaml");
    if (file === undefined) {
      job.executions.push({ image: job.image, polls: 0 });
    } else {
      // An execution template (JSON is YAML). Recorded with the file's
      // mode and directory so the tests can check both after the run.
      const template = JSON.parse(readFileSync(file, "utf8"));
      if (
        Object.keys(template).join() !== "containers" ||
        template.containers.length !== 1
      )
        refuse("execution template shape");
      job.executions.push({
        image: template.containers[0].image,
        polls: 0,
        template,
        file,
        directory: dirname(file),
        mode: statSync(file).mode & 0o777,
        directoryMode: statSync(dirname(file)).mode & 0o777,
      });
    }
    return print({
      id: `/jobs/${option("--name")}/executions/exec${job.executions.length}`,
      name: `${option("--name")}-exec${job.executions.length}`,
    });
  }
  if (command.startsWith("containerapp job execution show")) {
    const job = state.jobs[option("--name")];
    const execution = job.executions.at(-1);
    execution.polls++;
    // Like Azure's, the execution carries its template (here: the token).
    return print({
      name: option("--job-execution-name"),
      properties: {
        status: execution.polls < 2 ? "Running" : job.result,
        template: execution.template ?? null,
      },
    });
  }
  if (command.startsWith("containerapp job stop")) return print({});
  refuse(`unsupported az command: ${args.join(" ")}`);
}

function curl() {
  const url = new URL(args.at(-1));
  const method = option("--request") ?? "GET";
  const output = option("--output");
  let name;
  if (url.host === appFqdn()) {
    name = servingRevision();
    if (state.appBroken || state.ingressDisabled) name = null;
  } else name = url.host.slice(0, -(domain.length + 1));
  const revision = name ? state.revisions[name] : null;
  let status = 503;
  let body = { error: "unavailable" };
  if (revision && revision.active) {
    if (url.pathname === "/health/ready") {
      revision.readinessPolls = (revision.readinessPolls ?? 0) + 1;
      const ready =
        revision.ready !== false &&
        revision.readinessPolls > (revision.readyAfter ?? 0);
      status = ready ? 200 : 503;
      // The readiness body reports the hosted MCP switch ("enabled" unless a
      // test turns it off or removes the field).
      const mcp = "mcp" in revision ? revision.mcp : "enabled";
      body = ready
        ? { status: "ready", mode: "managed", ...(mcp ? { mcp } : {}) }
        : { status: "not-ready" };
    } else if (url.pathname === "/api/version" && method === "GET") {
      status = 200;
      body = {
        version: 1,
        mode: "managed",
        releaseVersion: revision.version ?? null,
      };
    } else if (url.pathname === "/api/session") {
      status = revision.sessionStatus ?? 401;
    } else if (url.pathname === "/mcp" && method === "POST") {
      const mcp = "mcp" in revision ? revision.mcp : "enabled";
      status = revision.mcpStatus ?? (mcp === "enabled" ? 401 : 503);
    } else status = 404;
  }
  save();
  if (output && output !== "/dev/null")
    writeFileSync(output, JSON.stringify(body));
  process.stdout.write(String(status));
}

if (tool === "az") az();
else if (tool === "curl") curl();
else refuse(`unknown tool ${tool}`);
