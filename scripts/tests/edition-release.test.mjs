// Steps 3 to 5 of contract C5 in the edition template (DG-393 milestone 4): smoke.sh (the
// stack answers ready), push.sh (the C6 tag pushed, its digest printed), deploy/compose/deploy.sh
// (rolled out by digest, through a checked candidate first, DG-402), and the disabled workflow that runs the same plain commands
// (Contract C, criterion 6). Docker and curl are stubs on PATH: no container, no registry.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { parse } from "yaml";

const root = new URL("../../", import.meta.url).pathname;
const template = join(root, "edition-template");
const workflowPath = join(template, ".github/workflows/release.yml");
/** The workflow, read inside each test, so a tree without it fails those tests only. */
function loadWorkflow() {
  const text = readFileSync(workflowPath, "utf8");
  const workflow = parse(text);
  return { text, workflow, job: workflow.jobs.release };
}
const made = [];
after(() =>
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true })),
);

/** The plain commands of contract C5, in its order (steps 1 and 2 are one script). */
const PLAIN = [
  "./build.sh",
  "./smoke.sh",
  "./push.sh",
  "./deploy/deploy.sh compose",
];
const TAG = "registry.example/acme/acme-atlas:2.3.0-atlas1.4.2";
const SHA = `sha256:${"a".repeat(64)}`;
const DIGEST = `registry.example/acme/acme-atlas@${SHA}`;
const OLD = `registry.example/acme/acme-atlas@sha256:${"b".repeat(64)}`;
/** The release the edition image's labels name, and /api/version's answer for it. */
const LABELS = "1.4.2 260101.120000 0123abc";
const VERSION = `{"version":1,"mode":"managed","releaseVersion":null,"releaseCommit":null,"release":{"version":"1.4.2","build":"260101.120000","commit":"0123abc"}}`;
const LABEL_FORMAT =
  '{{index .Config.Labels "org.opencontainers.image.version"}} {{index .Config.Labels "org.atlas.build"}} {{index .Config.Labels "org.opencontainers.image.revision"}}';
const ENV = `# a filled-in env file
EDITION_IMAGE=${OLD}
ATLAS_OPS_IMAGE=registry.example/atlas/atlas-ops@sha256:${"c".repeat(64)}
EDITION_PORT=8080
COMPOSE_PROJECT_NAME=acme-atlas
ATLAS_AUTH_SECRET=keep-this-line
`;

// ---------------------------------------------------------------------------------------------
// The workflow (criterion 6)

test("the workflow runs the plain commands of C5, each once, in order, and no other command", () => {
  const { workflow, job } = loadWorkflow();
  assert.deepEqual(Object.keys(workflow.jobs), ["release"]);
  const runs = job.steps.filter((step) => "run" in step);
  assert.deepEqual(
    runs.map((step) => step.run.trim()),
    PLAIN,
  );
  // The other steps only provide a checkout and a registry sign-in, each pinned by commit.
  const others = job.steps.filter((step) => !("run" in step));
  assert.deepEqual(
    others.map((step) => step.uses.replace(/@[0-9a-f]{40}$/, "@<sha>")),
    ["actions/checkout@<sha>", "docker/login-action@<sha>"],
  );
  // Each plain command is a script of the template that runs as it stands.
  for (const command of PLAIN) {
    const file = join(template, command.split(" ")[0]);
    assert.ok(existsSync(file), `${command} exists`);
    assert.ok(statSync(file).mode & 0o100, `${command} is executable`);
  }
  // The docs give the same commands, in the same order, for a machine without Actions.
  const docs = readFileSync(join(root, "docs/edition-repository.md"), "utf8");
  const at = PLAIN.map((command) => docs.indexOf("`" + command));
  assert.ok(
    at.every((i) => i >= 0),
    `docs name ${PLAIN.join(", ")}`,
  );
  assert.deepEqual(
    [...at].sort((a, b) => a - b),
    at,
  );
});

test("the workflow is disabled: the job is if: false, a manual dispatch is the only trigger", () => {
  const { text: workflowText, workflow, job } = loadWorkflow();
  assert.equal(job.if, false);
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.match(workflowText, /^# .*DISABLED: the job is\s*$/m);
  assert.match(workflowText, /owner decision 2026-11-06/);
});

test("the workflow holds no secret value and interpolates nothing into a command", () => {
  const { workflow, job } = loadWorkflow();
  const values = [];
  const walk = (node, key) => {
    if (Array.isArray(node)) node.forEach((item) => walk(item, key));
    else if (node && typeof node === "object")
      Object.entries(node).forEach(([k, v]) => walk(v, k));
    else if (typeof node === "string") values.push([key, node]);
  };
  walk(workflow, "");
  for (const [key, value] of values) {
    if (/secrets\./.test(value))
      assert.match(value, /^\$\{\{ secrets\.[A-Z_]+ \}\}$/, key);
    if (/password|token|secret/i.test(key))
      assert.match(value, /^\$\{\{ secrets\.[A-Z_]+ \}\}$/, key);
  }
  assert.equal(
    job.steps[1].with.password,
    "${{ secrets.EDITION_REGISTRY_TOKEN }}",
  );
  for (const value of Object.values(job.env))
    assert.match(value, /^\$\{\{ vars\.[A-Z_]+ \}\}$/);
  for (const step of job.steps.filter((s) => "run" in s)) {
    assert.doesNotMatch(step.run, /\$\{\{/);
    assert.equal(step.env, undefined);
  }
});

// ---------------------------------------------------------------------------------------------
// The scripts, against stubs

/** A copy of the template's step 3 to 5 files, with `.env` and any extra files. */
function edition({ env = ENV, files = {} } = {}) {
  // The real path: the scripts see /private/var where tmpdir() says /var (macOS).
  const dir = realpathSync(
    mkdtempSync(join(tmpdir(), "atlas-edition-release-")),
  );
  made.push(dir);
  const repo = join(dir, "edition");
  for (const file of [
    "smoke.sh",
    "push.sh",
    "deploy/deploy.sh",
    "deploy/compose/deploy.sh",
    "deploy/compose/compose.yaml",
    "deploy/compose/settings.json",
  ]) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    cpSync(join(template, file), join(repo, file));
  }
  if (env !== null) writeFileSync(join(repo, "deploy/compose/.env"), env);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), content);
  }
  return { dir, repo };
}

/**
 * Fake docker and curl in `dir/bin`. Each call is logged with the EDITION_IMAGE,
 * EDITION_PORT and COMPOSE_PROJECT_NAME it saw. `fail` is a list of `[shell pattern, status]`;
 * `curlFail` a pattern. The app (atlas, container cid1, port 6391) runs `running`, the
 * candidate (cid2, no port, asked by docker compose exec) `candidate`; the image's labels are
 * `labels`, and /api/version answers `version` (inside the candidate `candidateVersion`). A
 * docker call matching `hang`, or a curl call matching `curlHang`, touches `dir/hung` and
 * sleeps 30 s.
 */
function stubs(
  dir,
  {
    fail = [],
    curlFail,
    pushOut = `2.3.0-atlas1.4.2: digest: ${SHA} size: 1234\n`,
    repoDigests = "",
    running = DIGEST,
    candidate = DIGEST,
    labels = LABELS,
    version = VERSION,
    candidateVersion = version,
    curl = true,
    hang,
    curlHang,
  } = {},
) {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "docker.log");
  const curlLog = join(dir, "curl.log");
  writeFileSync(join(dir, "push.out"), pushOut);
  writeFileSync(join(dir, "repo-digests.out"), repoDigests);
  writeFileSync(join(dir, "running.out"), `${running}\n`);
  writeFileSync(join(dir, "candidate.out"), `${candidate}\n`);
  writeFileSync(join(dir, "labels.out"), `${labels}\n`);
  writeFileSync(join(dir, "version.out"), version);
  writeFileSync(join(dir, "candidate-version.out"), candidateVersion);
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/sh
printf '%s\\0' "EDITION_IMAGE=\${EDITION_IMAGE-<unset>}" "EDITION_PORT=\${EDITION_PORT-<unset>}" "COMPOSE_PROJECT_NAME=\${COMPOSE_PROJECT_NAME-<unset>}" "$@" >> "${log}"
printf '\\n' >> "${log}"
${fail.map(([pattern, status]) => `case "$*" in ${pattern}) exit ${status} ;; esac`).join("\n")}
${hang ? `case "$*" in ${hang}) : > "${dir}/hung"; exec sleep 30 ;; esac` : ""}
case "$*" in
  *" port atlas 8080") echo 127.0.0.1:6391 ;;
  *" ps -q atlas") echo cid1 ;;
  "inspect --format {{.Config.Image}} cid1") cat "${dir}/running.out" ;;
  *" ps -q candidate") echo cid2 ;;
  *" exec -T candidate node --input-type=module -e "*" /api/version") cat "${dir}/candidate-version.out" ;;
  *" exec -T candidate node --input-type=module -e "*" /health/ready") printf '{"status":"ready"}' ;;
  "inspect --format {{.Config.Image}} cid2") cat "${dir}/candidate.out" ;;
  "image inspect --format {{index .Config.Labels "*) cat "${dir}/labels.out" ;;
  "push "*) cat "${dir}/push.out" ;;
  "image inspect "*) cat "${dir}/repo-digests.out" ;;
esac
`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  if (curl) {
    writeFileSync(
      join(bin, "curl"),
      `#!/bin/sh
echo "$*" >> "${curlLog}"
${curlFail ? `case "$*" in ${curlFail}) exit 22 ;; esac` : ""}
${curlHang ? `case "$*" in ${curlHang}) : > "${dir}/hung"; exec sleep 30 ;; esac` : ""}
case "$*" in
  */api/version) cat "${dir}/version.out" ;;
  *) printf '{"status":"ready"}' ;;
esac
`,
    );
    chmodSync(join(bin, "curl"), 0o755);
  }
  return { bin, log, curlLog };
}

/** Only the tools the scripts use, without curl. */
function toolsWithoutCurl(dir) {
  const tools = join(dir, "tools");
  mkdirSync(tools);
  for (const tool of [
    "cat",
    "dirname",
    "grep",
    "mkdir",
    "mktemp",
    "mv",
    "rm",
    "sed",
    "sort",
    "tail",
  ]) {
    const found = spawnSync("/bin/sh", ["-c", `command -v ${tool}`], {
      encoding: "utf8",
    }).stdout.trim();
    symlinkSync(found, join(tools, tool));
  }
  return tools;
}

function run(repo, script, args, { bin, env = {}, path } = {}) {
  const result = spawnSync("/bin/sh", [join(repo, script), ...args], {
    encoding: "utf8",
    cwd: dirname(repo),
    env: { PATH: path ?? `${bin}:/usr/bin:/bin`, ...env },
  });
  return result;
}

const calls = (log) =>
  (existsSync(log) ? readFileSync(log, "utf8") : "")
    .split("\0\n")
    .filter(Boolean)
    .map((call) => call.split("\0"));
const curls = (log) =>
  existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
const lastLine = (stdout) => stdout.trim().split("\n").at(-1);
const read = (repo, file) =>
  existsSync(join(repo, file)) ? readFileSync(join(repo, file), "utf8") : null;

// smoke.sh -------------------------------------------------------------------------------------

test("smoke.sh: the built tag in its own compose project, up --wait, then /health/ready on the published port", () => {
  const { dir, repo } = edition({
    files: { ".atlas-release/tag": `${TAG}\n` },
  });
  const { bin, log, curlLog } = stubs(dir);
  const result = run(repo, "smoke.sh", ["--pull", "never"], {
    bin,
    env: { ATLAS_SMOKE_PORT: "6391", EDITION_IMAGE: "from-the-shell" },
  });
  assert.equal(result.status, 0, result.stderr);
  // The default env file, named from the template folder the script runs in.
  const env = "deploy/compose/.env";
  const stack = [
    "compose",
    "-p",
    "acme-atlas-smoke",
    "--env-file",
    env,
    "-f",
    "deploy/compose/compose.yaml",
  ];
  const seen = [
    `EDITION_IMAGE=${TAG}`,
    "EDITION_PORT=6391",
    "COMPOSE_PROJECT_NAME=<unset>",
  ];
  assert.deepEqual(calls(log), [
    [...seen, ...stack, "up", "--wait", "--pull", "never"],
    [...seen, ...stack, "port", "atlas", "8080"],
    [...seen, ...stack, "down", "-v", "--remove-orphans"],
  ]);
  assert.deepEqual(curls(curlLog), [
    "-fsS --max-time 10 http://127.0.0.1:6391/health/ready",
  ]);
  assert.equal(read(repo, ".atlas-release/ready"), `${TAG}\n`);
  assert.equal(lastLine(result.stdout), TAG);
});

test("smoke.sh refuses without a C6 tag, an env file, curl or a project of its own, and starts nothing", () => {
  const cases = [
    [{}, [], {}, /no tag: pass <image>:<tag>, or run \.\/build\.sh first/],
    [
      {},
      ["registry.example/acme/acme-atlas:latest"],
      {},
      /not a tag of contract C6/,
    ],
    [
      {},
      ["registry.example/acme/acme-atlas:latest-atlas"],
      {},
      /not a tag of contract C6/,
    ],
    [{}, ["acme:2.3.0-atlas"], {}, /not a tag of contract C6/],
    [{}, [DIGEST], {}, /not an image tag/],
    [{ env: null }, [TAG], {}, /no env file at .*deploy\/compose\/\.env/],
    [
      {},
      [TAG],
      { ATLAS_SMOKE_PROJECT: "acme-atlas" },
      /the smoke project acme-atlas is the deployment's own project/,
    ],
    // The env file's name as Docker Compose reads it: any case, blanks, a comment, export,
    // a colon, a quoted value followed by a comment.
    ...[
      "COMPOSE_PROJECT_NAME=Acme-Atlas",
      "COMPOSE_PROJECT_NAME=acme-atlas # prod",
      "  COMPOSE_PROJECT_NAME =  acme-atlas  ",
      "export COMPOSE_PROJECT_NAME=acme-atlas",
      "COMPOSE_PROJECT_NAME: acme-atlas",
      'COMPOSE_PROJECT_NAME="acme-atlas" # prod',
      "COMPOSE_PROJECT_NAME='acme-atlas' # prod",
    ].map((line) => [
      { env: ENV.replace("COMPOSE_PROJECT_NAME=acme-atlas", line) },
      [TAG],
      { ATLAS_SMOKE_PROJECT: "acme-atlas" },
      /the smoke project acme-atlas is the deployment's own project/,
    ]),
    // Any other name must end in -smoke: the stack it names is removed with its volumes.
    [
      {},
      [TAG],
      { ATLAS_SMOKE_PROJECT: "acme-staging" },
      /the smoke project acme-staging does not end in -smoke/,
    ],
    // The project is not a docker compose option of the smoke run.
    ...[
      ["-p", "acme-atlas"],
      ["-pacme-atlas"],
      ["--project-name", "acme-atlas"],
      ["--project-name=acme-atlas"],
    ].map((options) => [
      {},
      [TAG, "--pull", "never", ...options],
      {},
      /the smoke project is set by ATLAS_SMOKE_PROJECT, not by a docker compose option/,
    ]),
    // No COMPOSE_PROJECT_NAME in the env file: compose.yaml's default, atlas-edition.
    [
      { env: ENV.replace("COMPOSE_PROJECT_NAME=acme-atlas\n", "") },
      [TAG],
      { ATLAS_SMOKE_PROJECT: "atlas-edition" },
      /the smoke project atlas-edition is the deployment's own project/,
    ],
    // A quoted value names the project without its quotes.
    [
      {
        env: ENV.replace(
          "COMPOSE_PROJECT_NAME=acme-atlas",
          'COMPOSE_PROJECT_NAME="acme-atlas"',
        ),
      },
      [TAG],
      { ATLAS_SMOKE_PROJECT: "acme-atlas" },
      /the smoke project acme-atlas is the deployment's own project/,
    ],
    // A COMPOSE_PROJECT_NAME exported in the shell wins over the env file's.
    [
      {},
      [TAG],
      { COMPOSE_PROJECT_NAME: "prod", ATLAS_SMOKE_PROJECT: "prod" },
      /the smoke project prod is the deployment's own project/,
    ],
    [{}, [TAG], { curl: false }, /curl not found/],
  ];
  for (const [setup, args, options, message] of cases) {
    const { dir, repo } = edition(setup);
    const { curl = true, ...env } = options;
    const { bin, log } = stubs(dir, { curl });
    const path = curl ? undefined : `${bin}:${toolsWithoutCurl(dir)}`;
    const result = run(repo, "smoke.sh", args, { bin, env, path });
    assert.equal(result.status, 2, `${args} ${result.stderr}`);
    assert.match(result.stderr, message);
    assert.deepEqual(calls(log), [], "docker was not called");
    assert.equal(read(repo, ".atlas-release/ready"), null);
  }
});

test("smoke.sh: a failed start or smoke request exits 1, removes the stack and records nothing", () => {
  for (const stub of [
    { fail: [['*" up --wait"*', 1]] },
    { curlFail: "*/health/ready" },
  ]) {
    const { dir, repo } = edition({
      files: { ".atlas-release/ready": `${TAG}\n` },
    });
    const { bin, log } = stubs(dir, stub);
    const result = run(repo, "smoke.sh", [TAG], { bin });
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      /smoke\.sh: .* failed \(status \d+\); .* is not shown ready/,
    );
    const last = calls(log).at(-1);
    assert.deepEqual(last.slice(-3), ["down", "-v", "--remove-orphans"]);
    assert.equal(
      read(repo, ".atlas-release/ready"),
      null,
      "the stale ready file is gone",
    );
  }
});

// push.sh --------------------------------------------------------------------------------------

test("push.sh: pushes the tag step 3 showed ready and prints and records its digest", () => {
  const { dir, repo } = edition({
    files: {
      ".atlas-release/tag":
        "registry.example/acme/acme-atlas:9.9.9-atlas9.9.9\n",
      ".atlas-release/ready": `${TAG}\n`,
    },
  });
  const { bin, log } = stubs(dir);
  const result = run(repo, "push.sh", [], { bin });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    calls(log).map((call) => call.slice(3)),
    [["push", TAG]],
  );
  assert.equal(lastLine(result.stdout), DIGEST);
  assert.equal(read(repo, ".atlas-release/digest"), `${DIGEST}\n`);
});

test("push.sh: without a digest in docker push's answer, the one digest Docker recorded for the image", () => {
  const { dir, repo } = edition();
  const { bin, log } = stubs(dir, {
    pushOut: "pushed\n",
    repoDigests: `registry.example/other/acme-atlas@sha256:${"d".repeat(64)}\n${DIGEST}\n`,
  });
  const result = run(repo, "push.sh", [TAG], { bin });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(calls(log)[1][3], "image");
  assert.equal(lastLine(result.stdout), DIGEST);
  // Two digests for the image: none is chosen.
  const two = edition();
  const twoStubs = stubs(two.dir, {
    pushOut: "pushed\n",
    repoDigests: `${DIGEST}\n${OLD}\n`,
  });
  const refused = run(two.repo, "push.sh", [TAG], { bin: twoStubs.bin });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /was pushed, but Docker names no single digest/);
  assert.equal(read(two.repo, ".atlas-release/digest"), null);
});

test("push.sh refuses without a tag that passed step 3, or with a tag not of C6, and pushes nothing", () => {
  const cases = [
    [
      { ".atlas-release/tag": `${TAG}\n` },
      [],
      /no tag: pass <image>:<tag>, or run \.\/smoke\.sh first/,
    ],
    [
      {},
      ["registry.example/acme/acme-atlas:stable"],
      /not a tag of contract C6/,
    ],
    [{}, ["registry.example:5000/acme-atlas"], /not a tag of contract C6/],
    [
      {},
      ["registry.example/acme/acme-atlas:latest-atlas"],
      /not a tag of contract C6/,
    ],
    [{}, [TAG, TAG], /one argument at most/],
  ];
  for (const [files, args, message] of cases) {
    const { dir, repo } = edition({ files });
    const { bin, log } = stubs(dir);
    const result = run(repo, "push.sh", args, { bin });
    assert.equal(result.status, 2, `${args} ${result.stderr}`);
    assert.match(result.stderr, message);
    assert.deepEqual(calls(log), []);
  }
});

test("push.sh: a failed push exits 1 and leaves no digest, not even an earlier one", () => {
  const { dir, repo } = edition({
    files: { ".atlas-release/digest": `${OLD}\n` },
  });
  const { bin } = stubs(dir, { fail: [['"push "*', 1]] });
  const result = run(repo, "push.sh", [TAG], { bin });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /step 4, docker push .* failed \(status 1\)/);
  assert.equal(read(repo, ".atlas-release/digest"), null);
});

// deploy/compose/deploy.sh ---------------------------------------------------------------------

/** The docker compose prefix deploy.sh uses with the default env file, from deploy/compose. */
const STACK = ["compose", "--env-file", ".env", "-f", "compose.yaml"];
const CANDIDATE = [...STACK, "--profile", "rollout"];
/** What every call saw: the shell's image, port and project unset, except the candidate's image. */
const UNSET = [
  "EDITION_IMAGE=<unset>",
  "EDITION_PORT=<unset>",
  "COMPOSE_PROJECT_NAME=<unset>",
];
const AS_CANDIDATE = [`EDITION_IMAGE=${DIGEST}`, ...UNSET.slice(1)];
/** DG-522: the script the candidate's own node runs for each request, read from deploy.sh. */
const PROBE = readFileSync(
  join(template, "deploy/compose/deploy.sh"),
  "utf8",
).match(/^probe='([^']+)'$/m)?.[1];
/** DG-522: a request to the candidate, from inside its container. */
const inside = (path) => [
  ...AS_CANDIDATE,
  ...CANDIDATE,
  "exec",
  "-T",
  "candidate",
  "node",
  "--input-type=module",
  "-e",
  PROBE,
  path,
];
/** The calls of a rollout whose candidate passed, then of the switch. */
const CANDIDATE_CALLS = [
  [...AS_CANDIDATE, ...CANDIDATE, "up", "--wait", "candidate"],
  [...UNSET, "image", "inspect", "--format", LABEL_FORMAT, DIGEST],
  [...AS_CANDIDATE, ...CANDIDATE, "ps", "-q", "candidate"],
  [...UNSET, "inspect", "--format", "{{.Config.Image}}", "cid2"],
  inside("/api/version"),
  inside("/health/ready"),
  [...AS_CANDIDATE, ...CANDIDATE, "rm", "-fsv", "candidate"],
];
const SWITCH_CALLS = [
  [...UNSET, ...STACK, "up", "--wait"],
  [...UNSET, ...STACK, "ps", "-q", "atlas"],
  [...UNSET, "inspect", "--format", "{{.Config.Image}}", "cid1"],
  [...UNSET, ...STACK, "port", "atlas", "8080"],
];

test("deploy/deploy.sh compose: the candidate runs the digest and answers its release and ready, then the env file switches, the stack comes up and the app answers the same", () => {
  const { dir, repo } = edition({
    files: { ".atlas-release/digest": `${DIGEST}\n` },
  });
  const { bin, log, curlLog } = stubs(dir);
  const result = run(repo, "deploy/deploy.sh", ["compose"], {
    bin,
    env: {
      EDITION_IMAGE: "from-the-shell",
      EDITION_PORT: "9999",
      COMPOSE_PROJECT_NAME: "from-the-shell",
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const env = join(repo, "deploy/compose/.env");
  // Only the EDITION_IMAGE line changed.
  assert.equal(
    readFileSync(env, "utf8"),
    ENV.replace(`EDITION_IMAGE=${OLD}`, `EDITION_IMAGE=${DIGEST}`),
  );
  assert.equal(statSync(env).mode & 0o777, 0o600);
  // The candidate first (its up starts the migration jobs before it), removed once checked;
  // only then the app.
  assert.deepEqual(calls(log), [...CANDIDATE_CALLS, ...SWITCH_CALLS]);
  // DG-522: the candidate publishes no port; only the app is asked through one.
  assert.deepEqual(curls(curlLog), [
    "-fsS --max-time 10 http://127.0.0.1:6391/api/version",
    "-fsS --max-time 10 http://127.0.0.1:6391/health/ready",
  ]);
  assert.match(result.stderr, new RegExp(`EDITION_IMAGE is ${OLD}`));
  assert.ok(result.stderr.includes(`(was ${OLD})`), result.stderr);
  assert.equal(lastLine(result.stdout), DIGEST);
});

test("the candidate's service starts after the migration and the grants, as the app does", () => {
  const compose = parse(
    readFileSync(join(template, "deploy/compose/compose.yaml"), "utf8"),
    { merge: true },
  );
  assert.deepEqual(Object.keys(compose.services.candidate.depends_on), [
    "db-grants",
    "render",
  ]);
  assert.deepEqual(Object.keys(compose.services["db-grants"].depends_on), [
    "migrate",
  ]);
});

test("deploy.sh: a candidate that fails at any check is removed; the app is not switched and the env file is unchanged", () => {
  const cases = [
    [
      { fail: [['*" up --wait candidate"', 1]] },
      /docker compose up --wait failed \(status 1\)/,
    ],
    [
      { fail: [['"image inspect "*', 1]] },
      /docker image inspect of .* failed \(status 1\)/,
    ],
    [{ labels: "" }, /labels of .* are missing or not plain: ""/],
    [
      { labels: "1.4.2 260101.120000" },
      /labels of .* are missing or not plain/,
    ],
    [{ labels: '1.4.2 x" 0123abc' }, /labels of .* are missing or not plain/],
    [
      { fail: [['*" ps -q candidate"', 1]] },
      /docker compose ps candidate \(status 1\)/,
    ],
    [
      { candidate: OLD },
      new RegExp(
        `the image check: candidate runs ${OLD.replace(/[.]/g, "\\.")}, not`,
      ),
    ],
    [
      { fail: [['*" /api/version"', 22]] },
      /the request to \/api\/version inside the candidate \(status 22\)/,
    ],
    [
      { candidateVersion: VERSION.replace("0123abc", "fedcba9") },
      /the version check: candidate answered .*fedcba9.*, not "release":\{"version":"1\.4\.2","build":"260101\.120000","commit":"0123abc"\}/,
    ],
    [
      { fail: [['*" /health/ready"', 1]] },
      /the request to \/health\/ready inside the candidate \(status 1\)/,
    ],
  ];
  for (const [stub, message] of cases) {
    const { dir, repo } = edition();
    const { bin, log } = stubs(dir, stub);
    const result = run(repo, "deploy/deploy.sh", ["compose", DIGEST], { bin });
    const label = JSON.stringify(stub);
    assert.equal(result.status, 1, `${label} ${result.stderr}`);
    assert.match(result.stderr, message, label);
    assert.ok(
      result.stderr.includes(
        `The app was not switched: it still runs ${OLD}, and the env file is unchanged.`,
      ),
      result.stderr,
    );
    assert.equal(read(repo, "deploy/compose/.env"), ENV, label);
    const seen = calls(log);
    // The candidate's own up first, its removal last; nothing without the rollout profile
    // touches the stack, and nothing names the app.
    assert.deepEqual(seen[0], CANDIDATE_CALLS[0], label);
    assert.deepEqual(seen.at(-1), CANDIDATE_CALLS.at(-1), label);
    for (const call of seen) {
      if (call.includes("compose"))
        assert.ok(call.includes("--profile"), `${label} ${call.join(" ")}`);
      assert.ok(!call.includes("atlas"), `${label} ${call.join(" ")}`);
    }
    assert.ok(!result.stdout.includes(DIGEST), label);
    assert.doesNotMatch(result.stderr, /To roll back/, label);
  }
});

/** Runs the kit in its own process group; once a stub hangs, sends `signal` to the group. */
function interrupt(repo, args, { bin, dir, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", [join(repo, "deploy/deploy.sh"), ...args], {
      cwd: dirname(repo),
      env: { PATH: `${bin}:/usr/bin:/bin` },
      detached: true,
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdout.resume();
    const started = Date.now();
    const poll = setInterval(() => {
      if (existsSync(join(dir, "hung"))) {
        clearInterval(poll);
        process.kill(-child.pid, signal);
      } else if (Date.now() - started > 10000) {
        clearInterval(poll);
        process.kill(-child.pid, "SIGKILL");
        reject(new Error(`no stub hung within 10 s: ${stderr}`));
      }
    }, 20);
    child.on("close", (status, killedBy) => {
      clearInterval(poll);
      resolve({ status, signal: killedBy, stderr });
    });
  });
}

test("deploy.sh: a rollout interrupted (HUP, INT, TERM) while the candidate starts or is checked removes the candidate; the app is not switched and the env file is unchanged", async () => {
  const cases = [
    [{ hang: '*" up --wait candidate"' }, "SIGTERM"],
    [{ hang: '*" /api/version"' }, "SIGTERM"],
    [{ hang: '*" /health/ready"' }, "SIGINT"],
    [{ hang: '*" up --wait candidate"' }, "SIGHUP"],
  ];
  for (const [stub, signal] of cases) {
    const { dir, repo } = edition();
    const { bin, log } = stubs(dir, stub);
    const label = `${JSON.stringify(stub)} ${signal}`;
    const result = await interrupt(repo, ["compose", DIGEST], {
      bin,
      dir,
      signal,
    });
    assert.equal(
      result.status,
      1,
      `${label} ${result.signal} ${result.stderr}`,
    );
    assert.match(result.stderr, /the rollout was interrupted/, label);
    assert.ok(
      result.stderr.includes(
        `The app was not switched: it still runs ${OLD}, and the env file is unchanged.`,
      ),
      result.stderr,
    );
    assert.equal(read(repo, "deploy/compose/.env"), ENV, label);
    const seen = calls(log);
    assert.deepEqual(seen[0], CANDIDATE_CALLS[0], label);
    assert.deepEqual(seen.at(-1), CANDIDATE_CALLS.at(-1), label);
    for (const call of seen) {
      if (call.includes("compose"))
        assert.ok(call.includes("--profile"), `${label} ${call.join(" ")}`);
      assert.ok(!call.includes("atlas"), `${label} ${call.join(" ")}`);
    }
  }
});

// DG-522: one rollout at a time ----------------------------------------------------------------

/** The lock folder deploy.sh takes beside the default env file. */
const LOCK = "deploy/compose/.atlas-rollout.lock";
const OTHER = `registry.example/acme/acme-atlas@sha256:${"d".repeat(64)}`;
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Starts the kit in its own process group, without waiting for it. */
function start(repo, args, { bin }) {
  const child = spawn("/bin/sh", [join(repo, "deploy/deploy.sh"), ...args], {
    cwd: dirname(repo),
    env: { PATH: `${bin}:/usr/bin:/bin` },
    detached: true,
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdout.resume();
  const closed = new Promise((resolve) =>
    child.on("close", (status, signal) => resolve({ status, signal, stderr })),
  );
  return { child, closed };
}

async function until(condition, what) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > 10000)
      throw new Error(`not within 10 s: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Stubs of their own in a new folder of `dir`, for a second run beside a first. */
function moreStubs(dir, name, options) {
  const other = join(dir, name);
  mkdirSync(other);
  return stubs(other, options);
}

test("DG-522: a second rollout while one runs is refused, naming the running one, and changes nothing; the first releases the lock when interrupted", async () => {
  const { dir, repo } = edition();
  const { bin } = stubs(dir, { hang: '*" up --wait candidate"' });
  const first = start(repo, ["compose", DIGEST], { bin });
  try {
    await until(
      () => existsSync(join(dir, "hung")),
      "the first rollout's candidate",
    );
    // The lock names the running rollout: its process, start (UTC) and digest.
    assert.match(
      read(repo, `${LOCK}/owner`),
      new RegExp(
        `^pid=${first.child.pid}\nstarted=\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ\ndigest=${escaped(DIGEST)}\n$`,
      ),
    );
    const second = moreStubs(dir, "second");
    const result = run(repo, "deploy/deploy.sh", ["compose", OTHER], {
      bin: second.bin,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(
      result.stderr,
      new RegExp(
        `another rollout is running \\(process ${first.child.pid}, started \\d{4}-[^,]+Z, rolling out ${escaped(DIGEST)}\\); nothing was changed\\. Run again once it has ended\\.`,
      ),
    );
    // Refused before it read the env file's image or ran anything.
    assert.doesNotMatch(result.stderr, /EDITION_IMAGE is/);
    assert.deepEqual(calls(second.log), []);
    assert.equal(read(repo, "deploy/compose/.env"), ENV);
    // The refused run leaves the running one's lock in place.
    assert.ok(existsSync(join(repo, LOCK, "owner")));
  } finally {
    process.kill(-first.child.pid, "SIGTERM");
  }
  const ended = await first.closed;
  assert.equal(ended.status, 1, ended.stderr);
  assert.match(ended.stderr, /the rollout was interrupted/);
  assert.equal(existsSync(join(repo, LOCK)), false);
  // The interrupted rollout released the lock: the next one runs.
  const third = moreStubs(dir, "third");
  const next = run(repo, "deploy/deploy.sh", ["compose", DIGEST], {
    bin: third.bin,
  });
  assert.equal(next.status, 0, next.stderr);
  assert.equal(lastLine(next.stdout), DIGEST);
});

test("DG-522: a lock whose process no longer runs is named with how to remove it; nothing changes until it is removed", () => {
  const { dir, repo } = edition();
  const { bin, log } = stubs(dir);
  // A process that has ended.
  const gone = spawnSync("/bin/sh", ["-c", "echo $$"], {
    encoding: "utf8",
  }).stdout.trim();
  const lock = join(repo, LOCK);
  mkdirSync(lock);
  writeFileSync(
    join(lock, "owner"),
    `pid=${gone}\nstarted=2026-12-01T10:00:00Z\ndigest=${OLD}\n`,
  );
  const result = run(repo, "deploy/deploy.sh", ["compose", DIGEST], { bin });
  assert.equal(result.status, 1, result.stderr);
  assert.ok(
    result.stderr.includes(
      `a rollout left its lock at ${lock} (process ${gone}, started 2026-12-01T10:00:00Z, rolling out ${OLD}), and that process no longer runs. If no rollout is running, remove the lock (rm -r ${lock}) and run again.`,
    ),
    result.stderr,
  );
  assert.deepEqual(calls(log), []);
  assert.equal(read(repo, "deploy/compose/.env"), ENV);
  assert.ok(existsSync(join(lock, "owner")), "a refused run removes no lock");
  // Removed as the message says, the rollout runs.
  rmSync(lock, { recursive: true });
  const next = run(repo, "deploy/deploy.sh", ["compose", DIGEST], { bin });
  assert.equal(next.status, 0, next.stderr);
  assert.equal(lastLine(next.stdout), DIGEST);
});

test("DG-522: the lock is released however a rollout ends: rolled out, the candidate failed, or failed after the switch", () => {
  for (const stub of [
    {},
    { labels: "" },
    { fail: [['*" /health/ready"', 22]] },
    { fail: [['*"compose.yaml up --wait"', 1]] },
    { curlFail: "*6391/health/ready" },
  ]) {
    const { dir, repo } = edition();
    const { bin } = stubs(dir, stub);
    const result = run(repo, "deploy/deploy.sh", ["compose", DIGEST], { bin });
    const label = JSON.stringify(stub);
    assert.equal(
      result.status,
      label === "{}" ? 0 : 1,
      `${label} ${result.stderr}`,
    );
    assert.equal(existsSync(join(repo, LOCK)), false, label);
  }
});

test("deploy.sh refuses without a digest, with a tag, or without an env file with one EDITION_IMAGE, and changes nothing", () => {
  const twice = `${ENV}EDITION_IMAGE=${OLD}\n`;
  const cases = [
    [
      {},
      [],
      /no digest: pass <image>@sha256:<digest>, or run \.\/push\.sh first/,
    ],
    [
      {},
      [TAG],
      /is not a digest: deployments pin <image>@sha256:<64 hex>, never a tag/,
    ],
    [
      {},
      [`registry.example/acme/acme-atlas@sha256:${"a".repeat(63)}`],
      /is not <image>@sha256:<64 hex>/,
    ],
    [
      {},
      [`registry.example/acme/acme-atlas@sha256:${"A".repeat(64)}`],
      /is not <image>@sha256:<64 hex>/,
    ],
    [{}, [`@${SHA}`], /is not <image>@sha256:<64 hex>/],
    [{ env: null }, [DIGEST], /no env file at .*\.env/],
    [{ env: twice }, [DIGEST], /has 2 EDITION_IMAGE lines; keep exactly one/],
    [
      { env: "EDITION_PORT=8080\n" },
      [DIGEST],
      /has 0 EDITION_IMAGE lines; keep exactly one/,
    ],
  ];
  for (const [setup, args, message] of cases) {
    const { dir, repo } = edition(setup);
    const before = read(repo, "deploy/compose/.env");
    const { bin, log } = stubs(dir);
    const result = run(repo, "deploy/compose/deploy.sh", args, { bin });
    assert.equal(result.status, 2, `${args} ${result.stderr}`);
    assert.match(result.stderr, message);
    assert.deepEqual(calls(log), []);
    assert.equal(read(repo, "deploy/compose/.env"), before);
  }
});

test("deploy.sh: a rollout that fails after the switch exits 1 and names the kit's command that rolls back", () => {
  for (const stub of [
    { fail: [['*"compose.yaml up --wait"', 1]] },
    { running: OLD },
    { version: VERSION.replace("1.4.2", "1.4.1"), candidateVersion: VERSION },
    { curlFail: "*6391/health/ready" },
  ]) {
    const { dir, repo } = edition();
    const { bin, log } = stubs(dir, stub);
    const entry = join(repo, "deploy/deploy.sh");
    const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], { bin });
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(
      calls(log).slice(0, CANDIDATE_CALLS.length),
      CANDIDATE_CALLS,
    );
    assert.match(result.stderr, /failed after the switch/);
    assert.ok(
      result.stderr.includes(`To roll back: ${entry} compose ${OLD}`),
      result.stderr,
    );
  }
});

test("deploy.sh: a previous EDITION_IMAGE that is no digest is rolled back by hand, not by deploy.sh", () => {
  for (const previous of ["", TAG]) {
    const { dir, repo } = edition({
      env: ENV.replace(`EDITION_IMAGE=${OLD}`, `EDITION_IMAGE=${previous}`),
    });
    const { bin } = stubs(dir, { fail: [['*"compose.yaml up --wait"', 1]] });
    const entry = join(repo, "deploy/deploy.sh");
    const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], { bin });
    assert.equal(result.status, 1, result.stderr);
    assert.ok(
      result.stderr.includes(
        `To roll back: set EDITION_IMAGE=${previous} in ${join(repo, "deploy/compose/.env")} and run docker compose up --wait`,
      ),
      result.stderr,
    );
    assert.ok(!result.stderr.includes(`${entry} `), result.stderr);
  }
});

// DG-64 S3c: the env file holds the deployment's secrets. Before deploy.sh reads it, any
// permission it grants its group or others is removed (chmod go=), and the script says so; an
// owner-only file is left as it is. The checks stop before docker is ever called (a file
// without an EDITION_IMAGE line is refused right after the mode check), so the mode seen
// afterwards is the one the check left, not the switch's rewrite.
const OPEN_TO_OTHERS =
  /was open to its group or others; now only its owner can read or change it/;

test("DG-64: deploy.sh restricts an env file open to its group or others to its owner before it reads it, and says so", () => {
  for (const [before, after] of [
    [0o644, 0o600],
    [0o640, 0o600],
    [0o604, 0o600],
    [0o660, 0o600],
    [0o666, 0o600],
    [0o444, 0o400],
  ]) {
    const label = before.toString(8);
    const { dir, repo } = edition({ env: "EDITION_PORT=8080\n" });
    const env = join(repo, "deploy/compose/.env");
    chmodSync(env, before);
    const { bin, log } = stubs(dir);
    const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], { bin });
    assert.equal(result.status, 2, `${label} ${result.stderr}`);
    assert.match(result.stderr, OPEN_TO_OTHERS, label);
    // Restricted before it was read: the refusal that reads the file came after.
    assert.match(result.stderr, /has 0 EDITION_IMAGE lines/, label);
    assert.ok(
      result.stderr.indexOf("was open") <
        result.stderr.indexOf("EDITION_IMAGE lines"),
      label,
    );
    assert.equal(statSync(env).mode & 0o777, after, label);
    assert.deepEqual(calls(log), [], label);
  }
  // A rollout whose candidate fails never rewrites the env file, so the 600 is the check's.
  const { dir, repo } = edition();
  const env = join(repo, "deploy/compose/.env");
  chmodSync(env, 0o644);
  const { bin } = stubs(dir, { fail: [['*" up --wait candidate"', 1]] });
  const result = run(repo, "deploy/deploy.sh", ["compose", DIGEST], { bin });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, OPEN_TO_OTHERS);
  assert.equal(readFileSync(env, "utf8"), ENV);
  assert.equal(statSync(env).mode & 0o777, 0o600);
});

test("DG-64: deploy.sh leaves an owner-only env file as it is and says nothing about its mode", () => {
  for (const mode of [0o600, 0o400]) {
    const { dir, repo } = edition();
    const env = join(repo, "deploy/compose/.env");
    chmodSync(env, mode);
    const { bin } = stubs(dir, { fail: [['*" up --wait candidate"', 1]] });
    const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], { bin });
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stderr, /open to its group or others/);
    assert.equal(statSync(env).mode & 0o777, mode);
  }
});

test("DG-64: deploy.sh refuses an env file open to others that it cannot restrict, before docker", () => {
  const { dir, repo } = edition();
  const env = join(repo, "deploy/compose/.env");
  chmodSync(env, 0o644);
  const { bin, log } = stubs(dir);
  // A chmod that fails, as it does for a file another account owns.
  writeFileSync(join(bin, "chmod"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(bin, "chmod"), 0o755);
  const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], { bin });
  assert.equal(result.status, 2, result.stderr);
  assert.match(
    result.stderr,
    /is open to its group or others and could not be restricted; run chmod 600 on it as its owner/,
  );
  assert.deepEqual(calls(log), []);
  assert.equal(readFileSync(env, "utf8"), ENV);
});

test("DG-64: the kit's first step creates the env file owner-only (install -m 600), never with a plain cp", () => {
  const sources = {
    "docs/edition-repository.md": join(root, "docs/edition-repository.md"),
    "compose.yaml": join(template, "deploy/compose/compose.yaml"),
    "env.example": join(template, "deploy/compose/env.example"),
  };
  for (const [name, path] of Object.entries(sources)) {
    const text = readFileSync(path, "utf8");
    assert.match(text, /install -m 600 env\.example \.env/, name);
    assert.doesNotMatch(text, /\bcp\s+\S*env\.example\b/, name);
  }
});

test("deploy.sh refuses an env file that is a symbolic link, and changes neither it nor its target", () => {
  const { dir, repo } = edition({ env: null, files: { "../real.env": ENV } });
  symlinkSync(join(dir, "real.env"), join(repo, "deploy/compose/.env"));
  const { bin, log } = stubs(dir);
  const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], { bin });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /\.env is a symbolic link/);
  assert.deepEqual(calls(log), []);
  assert.ok(lstatSync(join(repo, "deploy/compose/.env")).isSymbolicLink());
  assert.equal(readFileSync(join(dir, "real.env"), "utf8"), ENV);
});

test("deploy.sh: an env file with CRLF lines keeps them, and the rollback names the previous digest", () => {
  const crlf = ENV.replace(/\n/g, "\r\n");
  const { dir, repo } = edition({ env: crlf });
  const { bin } = stubs(dir, { fail: [['*"compose.yaml up --wait"', 1]] });
  const entry = join(repo, "deploy/deploy.sh");
  const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], { bin });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(
    readFileSync(join(repo, "deploy/compose/.env"), "utf8"),
    crlf.replace(`EDITION_IMAGE=${OLD}`, `EDITION_IMAGE=${DIGEST}`),
  );
  assert.ok(
    result.stderr.includes(`To roll back: ${entry} compose ${OLD}\n`),
    result.stderr,
  );
});

test("deploy.sh: ATLAS_ENV_FILE is read from where the command was started", () => {
  const { dir, repo } = edition({
    env: null,
    files: { "../edition.env": ENV },
  });
  const { bin, log } = stubs(dir);
  const result = run(repo, "deploy/compose/deploy.sh", [DIGEST], {
    bin,
    env: { ATLAS_ENV_FILE: "edition.env" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(calls(log)[0][5], join(dir, "edition.env"));
  assert.match(
    readFileSync(join(dir, "edition.env"), "utf8"),
    new RegExp(`^EDITION_IMAGE=${DIGEST.replace(/[.]/g, "\\.")}$`, "m"),
  );
});

test("deploy/deploy.sh compose prints no value of the env file but the images, whether it rolls out, keeps the app or fails after the switch", () => {
  const secret = "keep-this-line";
  assert.ok(ENV.includes(`ATLAS_AUTH_SECRET=${secret}`));
  for (const stub of [
    {},
    { fail: [['*" /health/ready"', 22]] },
    { fail: [['*"compose.yaml up --wait"', 1]] },
  ]) {
    const { dir, repo } = edition();
    const { bin } = stubs(dir, stub);
    const result = run(repo, "deploy/deploy.sh", ["compose", DIGEST], { bin });
    assert.ok(
      !`${result.stdout}${result.stderr}`.includes(secret),
      result.stderr,
    );
  }
});
