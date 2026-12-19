// The deploy kit of the edition template (DG-402): the one entry deploy/deploy.sh <target>,
// the azure target's deploy.sh (the registry task started and waited for), the compose
// target's backup.sh, and the rules every target keeps: settings.json holds names only, and
// no command prints a value of the env file other than the images. docker, az and curl are
// stubs on PATH: no container, no Azure, no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";

const root = new URL("../../", import.meta.url).pathname;
const template = join(root, "edition-template");
const made = [];
after(() =>
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true })),
);

const hex = (c) => `sha256:${c.repeat(64)}`;
const DIGEST = `cratlas.azurecr.io/acme-atlas@${hex("a")}`;
const OPS = `cratlas.azurecr.io/atlas-ops@${hex("c")}`;
const RENDER = `cratlas.azurecr.io/atlas-render@${hex("d")}`;
const CONVERT = `cratlas.azurecr.io/atlas-convert@${hex("e")}`;
/** A value no command may print: it stands for every secret of an env file. */
const SECRET = "s3cret-Value-0f-the-env-file";
const AZURE_SETTINGS = {
  $comment: "names only",
  target: "azure",
  azure: {
    subscription: "sub-1",
    resourceGroup: "rg-acme",
    registry: "cratlas",
    registryTask: "acme-release",
    containerApp: "acme-atlas",
    postgresServer: "pg-acme",
    host: "atlas.acme.example",
    decommissionedHosts: [],
  },
  repository: { slug: "acme/acme-atlas", branch: "main" },
};
const AZURE_ENV = `# the azure target's env file
ATLAS_OPS_IMAGE=${OPS}
ATLAS_RENDER_IMAGE=${RENDER}
SOMETHING_ELSE=${SECRET}
`;

/** A copy of the template's deploy folder, with the files given (path: content). */
function edition(files = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "atlas-deploy-kit-")));
  made.push(dir);
  const repo = join(dir, "edition");
  mkdirSync(repo);
  cpSync(join(template, "deploy"), join(repo, "deploy"), { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), content);
  }
  return { dir, repo };
}

/**
 * Fake az and docker in `dir/bin`, each call logged as one NUL-separated line. az answers
 * `run` to `acr task run` and the statuses in `statuses`, one per `acr task show-run`.
 */
function stubs(dir, { statuses = ["Succeeded"], run = "ca9", fail = [] } = {}) {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "calls.log");
  writeFileSync(join(dir, "statuses"), statuses.join("\n") + "\n");
  const logLine = (tool) =>
    `printf '%s\\0' ${tool} "$@" >> "${log}"; printf '\\n' >> "${log}"`;
  const failing = fail
    .map(
      ([pattern, status]) => `case "$*" in ${pattern}) exit ${status} ;; esac`,
    )
    .join("\n");
  writeFileSync(
    join(bin, "az"),
    `#!/bin/sh
${logLine("az")}
${failing}
case "$*" in
  "acr task run "*) echo "${run}" ;;
  "acr task show-run "*)
    status=$(head -n 1 "${dir}/statuses")
    if [ "$(wc -l < "${dir}/statuses")" -gt 1 ]; then sed -i.bak 1d "${dir}/statuses"; fi
    echo "$status" ;;
esac
`,
  );
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/sh
${logLine("docker")}
${failing}
`,
  );
  writeFileSync(join(bin, "sleep"), "#!/bin/sh\nexit 0\n");
  for (const tool of ["az", "docker", "sleep"])
    chmodSync(join(bin, tool), 0o755);
  return { bin, log };
}
const calls = (log) =>
  (existsSync(log) ? readFileSync(log, "utf8") : "")
    .split("\0\n")
    .filter(Boolean)
    .map((call) => call.split("\0"));

function run(
  repo,
  script,
  args,
  { bin, system = "/usr/bin:/bin", env = {} } = {},
) {
  return spawnSync("/bin/sh", [join(repo, script), ...args], {
    encoding: "utf8",
    cwd: dirname(repo),
    env: { PATH: `${bin}:${system}`, ...env },
    timeout: 60_000,
  });
}
// The system directories without one tool. GitHub's Ubuntu runners install the Azure CLI in
// /usr/bin, so "no az" needs a PATH that shadows those directories minus az.
function systemWithout(tool, dir) {
  const system = ["/usr/bin", "/bin"];
  if (!system.some((place) => existsSync(join(place, tool))))
    return system.join(":");
  const shadow = join(dir, "system-without-" + tool);
  mkdirSync(shadow);
  // Track names, not existsSync: existsSync follows links, so a broken link in /usr/bin reads as
  // absent and is linked a second time when /bin is the same folder (merged /usr, as on Ubuntu).
  const linked = new Set([tool]);
  for (const place of system)
    for (const name of readdirSync(place))
      if (!linked.has(name)) {
        linked.add(name);
        symlinkSync(join(place, name), join(shadow, name));
      }
  return shadow;
}
const lastLine = (stdout) => stdout.trim().split("\n").at(-1);

// The entry ------------------------------------------------------------------------------------

test("deploy/deploy.sh: an unknown or malformed target, or none, exits 2, names the targets and runs nothing", () => {
  for (const args of [
    [],
    ["kubernetes"],
    ["../compose"],
    ["Compose"],
    ["-h"],
    [DIGEST],
  ]) {
    const { dir, repo } = edition();
    const { bin, log } = stubs(dir);
    const result = run(repo, "deploy/deploy.sh", args, { bin });
    assert.equal(result.status, 2, `${args} ${result.stderr}`);
    assert.match(result.stderr, /\(targets: azure compose\)/, String(args));
    assert.match(result.stderr, /usage: deploy\/deploy\.sh <target>/);
    assert.deepEqual(calls(log), [], String(args));
  }
});

test("deploy/deploy.sh: a folder whose settings.json names another target, or none, is refused", () => {
  const settings = readFileSync(
    join(template, "deploy/compose/settings.json"),
    "utf8",
  );
  for (const [content, named] of [
    [settings.replace('"target": "compose"', '"target": "azure"'), "azure"],
    [settings.replace(/\s*"target": "compose"/, ""), ""],
    [
      settings.replace(
        '"target": "compose"',
        '"target": "compose",\n  "target": "compose"',
      ),
      "compose\ncompose",
    ],
  ]) {
    const { dir, repo } = edition({
      "deploy/compose/settings.json": content,
    });
    const { bin, log } = stubs(dir);
    const result = run(repo, "deploy/deploy.sh", ["compose", DIGEST], { bin });
    assert.equal(result.status, 2, result.stderr);
    assert.ok(
      result.stderr.includes(
        `deploy/compose/settings.json names the target "${named}", not "compose"`,
      ),
      result.stderr,
    );
    assert.deepEqual(calls(log), []);
  }
  // A folder without its own deploy.sh is no target.
  const { dir, repo } = edition({
    "deploy/k8s/settings.json": '{"target": "k8s"}\n',
  });
  const { bin } = stubs(dir);
  const result = run(repo, "deploy/deploy.sh", ["k8s"], { bin });
  assert.equal(result.status, 2);
  assert.match(
    result.stderr,
    /no target k8s: deploy\/k8s\/ holds no settings\.json and deploy\.sh/,
  );
});

test("every deploy folder of the template is a target the entry accepts, and atlas.edition.json lists them", () => {
  const folders = readdirSync(join(template, "deploy"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(folders, ["azure", "compose"]);
  for (const folder of folders) {
    const settings = JSON.parse(
      readFileSync(join(template, "deploy", folder, "settings.json"), "utf8"),
    );
    assert.equal(settings.target, folder);
    assert.ok(existsSync(join(template, "deploy", folder, "deploy.sh")));
    assert.ok(existsSync(join(template, "deploy", folder, "env.example")));
  }
  const declared = JSON.parse(
    readFileSync(join(template, "atlas.edition.json"), "utf8"),
  ).targets;
  assert.deepEqual([...declared].sort(), folders);
});

// The azure target -----------------------------------------------------------------------------

test("deploy/deploy.sh azure: starts the registry task with the digest and the settings' names, waits for its run, and prints the digest", () => {
  const { dir, repo } = edition({
    "deploy/azure/settings.json": JSON.stringify(AZURE_SETTINGS, null, 2),
    "deploy/azure/.env": AZURE_ENV,
    ".atlas-release/digest": `${DIGEST}\n`,
  });
  const { bin, log } = stubs(dir, {
    statuses: ["Queued", "Running", "Running", "Succeeded"],
  });
  const result = run(repo, "deploy/deploy.sh", ["azure"], {
    bin,
    env: { ATLAS_DEPLOY_POLL_SECONDS: "0" },
  });
  assert.equal(result.status, 0, result.stderr);
  const showRun = [
    "az",
    "acr",
    "task",
    "show-run",
    "--subscription",
    "sub-1",
    "--registry",
    "cratlas",
    "--run-id",
    "ca9",
    "--query",
    "status",
    "--output",
    "tsv",
  ];
  assert.deepEqual(calls(log), [
    [
      "az",
      "acr",
      "task",
      "run",
      "--subscription",
      "sub-1",
      "--registry",
      "cratlas",
      "--name",
      "acme-release",
      "--set",
      `editionImage=${DIGEST}`,
      "--set",
      `opsImage=${OPS}`,
      "--set",
      `renderImage=${RENDER}`,
      "--set",
      "convertImage=none",
      "--set",
      "subscription=sub-1",
      "--set",
      "resourceGroup=rg-acme",
      "--set",
      "containerApp=acme-atlas",
      "--no-logs",
      "--query",
      "runId",
      "--output",
      "tsv",
    ],
    showRun,
    showRun,
    showRun,
    showRun,
  ]);
  assert.equal(lastLine(result.stdout), DIGEST);
  assert.match(result.stderr, /run ca9 succeeded: acme-atlas serves/);
});

test("deploy/deploy.sh azure passes the convert image the env file names, or none", () => {
  for (const [line, value] of [
    [`ATLAS_CONVERT_IMAGE=${CONVERT}\n`, CONVERT],
    ["ATLAS_CONVERT_IMAGE=none\n", "none"],
    ["", "none"],
  ]) {
    const { dir, repo } = edition({
      "deploy/azure/settings.json": JSON.stringify(AZURE_SETTINGS, null, 2),
      "deploy/azure/.env": `${AZURE_ENV}${line}`,
    });
    const { bin, log } = stubs(dir);
    const result = run(repo, "deploy/deploy.sh", ["azure", DIGEST], {
      bin,
      env: { ATLAS_DEPLOY_POLL_SECONDS: "0" },
    });
    assert.equal(result.status, 0, result.stderr);
    const [taskRun] = calls(log);
    assert.equal(
      taskRun[taskRun.indexOf(`renderImage=${RENDER}`) + 2],
      `convertImage=${value}`,
      line,
    );
    assert.match(result.stderr, new RegExp(`, convert ${value}\n`));
  }
});

test("the registry task file passes exactly the values deploy.sh sets, and runs the kit's release.sh", () => {
  const task = readFileSync(
    join(template, "deploy/azure/release-task.yaml"),
    "utf8",
  );
  const values = [...task.matchAll(/\{\{\.Values\.([A-Za-z]+)\}\}/g)]
    .map((m) => m[1])
    .sort();
  const script = readFileSync(join(template, "deploy/azure/deploy.sh"), "utf8");
  const set = [...script.matchAll(/--set "([A-Za-z]+)=/g)]
    .map((m) => m[1])
    .sort();
  assert.deepEqual(values, set);
  assert.match(
    task,
    /cmd: mcr\.microsoft\.com\/azure-cli:[0-9.]+ bash deploy\/azure\/release\.sh$/m,
  );
});

test("deploy/deploy.sh azure: a run that does not succeed, or does not finish in time, exits 1 and names its log", () => {
  for (const [stub, env, message] of [
    [
      { statuses: ["Running", "Failed"] },
      {},
      /run ca9 ended Failed\. The app was not switched or was switched back/,
    ],
    [{ statuses: ["Canceled"] }, {}, /run ca9 ended Canceled/],
    [
      { statuses: ["Running"] },
      { ATLAS_DEPLOY_TIMEOUT_SECONDS: "0" },
      /run ca9 is still Running after 0 s/,
    ],
    [
      { fail: [['"acr task run "*', 1]] },
      {},
      /starting the task acme-release failed \(status 1\); nothing was deployed/,
    ],
    [{ run: "" }, {}, /answered no run ID/],
  ]) {
    const { dir, repo } = edition({
      "deploy/azure/settings.json": JSON.stringify(AZURE_SETTINGS, null, 2),
      "deploy/azure/.env": AZURE_ENV,
    });
    const { bin } = stubs(dir, stub);
    const result = run(repo, "deploy/deploy.sh", ["azure", DIGEST], {
      bin,
      env: { ATLAS_DEPLOY_POLL_SECONDS: "0", ...env },
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, message);
    assert.ok(!result.stdout.includes(DIGEST));
    if (!stub.fail && stub.run !== "")
      assert.ok(
        result.stderr.includes(
          "az acr task logs --subscription sub-1 --registry cratlas --run-id ca9",
        ),
      );
  }
});

test("deploy/deploy.sh azure refuses a tag, the template's placeholders, a missing or malformed image line, extra arguments, or no az, and starts nothing", () => {
  const filled = JSON.stringify(AZURE_SETTINGS, null, 2);
  const cases = [
    [{}, ["cratlas.azurecr.io/acme-atlas:2.3.0-atlas1.4.2"], /never a tag/],
    // The template's own settings.json: every name still a placeholder.
    [
      { settings: null },
      [DIGEST],
      /azure\.subscription is "<your-subscription>"/,
    ],
    [
      { settings: filled.replace('"rg-acme"', '"rg acme"') },
      [DIGEST],
      /azure\.resourceGroup is "rg acme"/,
    ],
    [{ env: null }, [DIGEST], /no env file at .*deploy\/azure\/\.env/],
    [
      { env: AZURE_ENV.replace(/^ATLAS_RENDER_IMAGE=.*\n/m, "") },
      [DIGEST],
      /has 0 ATLAS_RENDER_IMAGE lines/,
    ],
    [
      { env: AZURE_ENV.replace(OPS, "cratlas.azurecr.io/atlas-ops:1.4.2") },
      [DIGEST],
      /ATLAS_OPS_IMAGE in .* is not <image>@sha256:<64 hex>/,
    ],
    [
      {
        env: `${AZURE_ENV}ATLAS_CONVERT_IMAGE=cratlas.azurecr.io/atlas-convert:1.4.2\n`,
      },
      [DIGEST],
      /ATLAS_CONVERT_IMAGE in .* is not <image>@sha256:<64 hex>/,
    ],
    [
      {
        env: `${AZURE_ENV}ATLAS_CONVERT_IMAGE=${CONVERT}\nATLAS_CONVERT_IMAGE=none\n`,
      },
      [DIGEST],
      /has 2 ATLAS_CONVERT_IMAGE lines/,
    ],
    [{}, [DIGEST, "--wait"], /unexpected argument "--wait"/],
    [{ noAz: true }, [DIGEST], /az not found/],
  ];
  for (const [setup, args, message] of cases) {
    const files = {};
    if (setup.settings !== null)
      files["deploy/azure/settings.json"] = setup.settings ?? filled;
    if (setup.env !== null) files["deploy/azure/.env"] = setup.env ?? AZURE_ENV;
    const { dir, repo } = edition(files);
    const { bin, log } = stubs(dir);
    if (setup.noAz) rmSync(join(bin, "az"));
    const system = setup.noAz ? systemWithout("az", dir) : undefined;
    const result = run(repo, "deploy/deploy.sh", ["azure", ...args], {
      bin,
      system,
    });
    assert.equal(result.status, 2, `${message} ${result.stderr}`);
    assert.match(result.stderr, message);
    assert.deepEqual(calls(log), [], String(message));
  }
});

// The backup of the compose target -------------------------------------------------------------

test("deploy/compose/backup.sh runs the backup service once, from the env file, and returns its status", () => {
  for (const status of [0, 3]) {
    const { dir, repo } = edition({
      "deploy/compose/.env": `COMPOSE_PROJECT_NAME=acme-atlas\nATLAS_BACKUP_GIT_SSH_KEY="${SECRET}"\n`,
    });
    const { bin, log } = stubs(dir, {
      fail: status ? [['*" run --rm backup"', status]] : [],
    });
    const result = run(repo, "deploy/compose/backup.sh", [], {
      bin,
      env: { COMPOSE_PROJECT_NAME: "from-the-shell" },
    });
    assert.equal(result.status, status, result.stderr);
    assert.deepEqual(calls(log), [
      [
        "docker",
        "compose",
        "--env-file",
        ".env",
        "-f",
        "compose.yaml",
        "--profile",
        "backup",
        "run",
        "--rm",
        "backup",
      ],
    ]);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(SECRET));
  }
  const { dir, repo } = edition();
  const { bin, log } = stubs(dir);
  const result = run(repo, "deploy/compose/backup.sh", [], { bin });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no env file at .*\.env/);
  assert.deepEqual(calls(log), []);
});

// Names only, never a secret -------------------------------------------------------------------

const SECRET_KEY =
  /password|secret|token|pepper|key|credential|connection|sas/i;
const SECRET_VALUE =
  /-----BEGIN|AccountKey=|SharedAccessSignature|sig=|:\/\/[^/\s]*:[^@/\s]*@|^[A-Za-z0-9+/_-]{40,}={0,2}$|^[0-9a-f]{32,}$/;

test("no deploy/*/settings.json, in the template or in Atlas, holds a secret-looking key or value", () => {
  const files = [template, root].flatMap((base) =>
    readdirSync(join(base, "deploy"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(base, "deploy", entry.name, "settings.json"))
      .filter((file) => existsSync(file)),
  );
  assert.deepEqual(files.map((file) => file.slice(root.length)).sort(), [
    "deploy/azure/settings.json",
    "edition-template/deploy/azure/settings.json",
    "edition-template/deploy/compose/settings.json",
  ]);
  for (const file of files) {
    const walk = (node, path) => {
      if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${path}[${i}]`));
      else if (node && typeof node === "object")
        for (const [key, value] of Object.entries(node)) {
          if (key !== "$comment")
            assert.doesNotMatch(key, SECRET_KEY, `${file}: ${path}.${key}`);
          walk(value, `${path}.${key}`);
        }
      else if (typeof node === "string" && !path.endsWith(".$comment"))
        assert.doesNotMatch(node, SECRET_VALUE, `${file}: ${path}`);
    };
    walk(JSON.parse(readFileSync(file, "utf8")), "");
  }
  // The rule itself catches what it is for.
  assert.match("ATLAS_AUTH_SECRET", SECRET_KEY);
  assert.match("postgresql://atlas:pw@db/atlas", SECRET_VALUE);
  assert.match("a".repeat(64), SECRET_VALUE);
  // The edition's azure settings hold Atlas's keys, nothing more.
  const keys = (file) => {
    const settings = JSON.parse(readFileSync(file, "utf8"));
    return [Object.keys(settings.azure), Object.keys(settings.repository)];
  };
  assert.deepEqual(
    keys(join(template, "deploy/azure/settings.json")),
    keys(join(root, "deploy/azure/settings.json")),
  );
});

test("the azure target's env file names images only: no secret is kept beside the edition", () => {
  const example = readFileSync(
    join(template, "deploy/azure/env.example"),
    "utf8",
  )
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(
    example.map((line) => line.slice(0, line.indexOf("="))),
    ["ATLAS_OPS_IMAGE", "ATLAS_RENDER_IMAGE", "ATLAS_CONVERT_IMAGE"],
  );
  for (const folder of ["azure", "compose"])
    assert.match(
      readFileSync(join(template, "deploy", folder, ".gitignore"), "utf8"),
      /^\.env$/m,
    );
});

test("the azure target prints no value of its env file but the two images", () => {
  for (const stub of [{}, { statuses: ["Failed"] }]) {
    const { dir, repo } = edition({
      "deploy/azure/settings.json": JSON.stringify(AZURE_SETTINGS, null, 2),
      "deploy/azure/.env": AZURE_ENV,
    });
    const { bin, log } = stubs(dir, stub);
    const result = run(repo, "deploy/deploy.sh", ["azure", DIGEST], {
      bin,
      env: { ATLAS_DEPLOY_POLL_SECONDS: "0" },
    });
    assert.ok(!`${result.stdout}${result.stderr}`.includes(SECRET));
    // Nor does it pass it on.
    assert.ok(!readFileSync(log, "utf8").includes(SECRET));
  }
});
