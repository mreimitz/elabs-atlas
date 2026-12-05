#!/usr/bin/env node
/**
 * The `atlas` command (contract A3, DG-390): `pack check`, `build`, `dev`,
 * `version`, and `edition args` and `edition tag` for the edition template (DG-393). A thin wrapper over the scripts the repository already has; it
 * never touches the network.
 *
 * Exit codes: 0 success, 1 a failed check or child process, 2 wrong usage.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  loadOrganizationPack,
  OrganizationPackError,
  runningAtlasVersion,
} from "../server/organization-pack.mjs";
import { checkEdition } from "./edition-check.mjs";
import {
  builderProblems,
  editionBuildArgs,
  editionTag,
  inBuildProblems,
  readEdition,
} from "./edition-image.mjs";
import {
  coreFolders,
  corePathProbes,
  packCheckFiles,
  packCheckLinks,
  packCheckSources,
} from "./pack-checks.mjs";
import {
  databaseSchemaVersion,
  packContractRange,
  releaseName,
  runtimeBase,
  sourceUrl,
} from "./release/version.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The longest one check file may run before it fails (`--test-timeout` changes it). */
export const DEFAULT_TEST_TIMEOUT_MS = 300000;

export const USAGE = `Usage: atlas <command> [options]

Commands:
  pack check [--pack <id>] [--test-timeout <ms>]
                               validate the organization pack and run its checks
                               (a check file is stopped after --test-timeout, default 300000 ms)
  pack check --edition <path> [--manifest <file>] [--in-build]
                               check an edition repository's atlas.edition.json and its pack
                               (--in-build: also this builder and the image build's arguments)
  build [--pack <id> | --edition <path>] [--out <dir>] [--ops] [--ops-out <dir>]
                               build the managed app and stage /runtime (and /ops)
  edition args <path>          print the edition image's build arguments, one NAME=value a line
  edition tag <path>           print the edition image's tag, <image>:<version>-atlas<atlas version>
  dev [--pack <id>] [--port <n>] [--no-seed]
                               run the app against ATLAS_DATABASE_URL (--port 0: a free port)
  version                      print the release facts as JSON
  help, --help                 print this text

Exit codes: 0 success, 1 a failed check, 2 wrong usage.
`;

class UsageError extends Error {}

const OPTIONS = {
  "pack check": {
    "--pack": "value",
    "--edition": "value",
    "--manifest": "value",
    "--in-build": "flag",
    "--test-timeout": "value",
  },
  build: {
    "--pack": "value",
    "--edition": "value",
    "--out": "value",
    "--ops": "flag",
    "--ops-out": "value",
  },
  dev: { "--pack": "value", "--port": "value", "--no-seed": "flag" },
  version: {},
};

/**
 * Parse argv (without node and script). Returns `{command, options}` or
 * `{help: true}`; throws UsageError for every wrong-usage case.
 * @param {string[]} argv
 */
export function parseAtlasArgs(argv) {
  if (argv.length === 0) throw new UsageError("No command given.");
  const [first, ...rest] = argv;
  if (first === "help" || first === "--help" || first === "-h")
    return { help: true };
  let command = first;
  let args = rest;
  if (first === "pack") {
    if (rest[0] !== "check")
      throw new UsageError(
        rest[0] === undefined
          ? "pack needs a subcommand (check)."
          : `Unknown pack subcommand ${rest[0]}.`,
      );
    command = "pack check";
    args = rest.slice(1);
  }
  if (first === "edition") {
    if (rest[0] !== "args" && rest[0] !== "tag")
      throw new UsageError(
        rest[0] === undefined
          ? "edition needs a subcommand (args, tag)."
          : `Unknown edition subcommand ${rest[0]}.`,
      );
    const path = rest[1];
    if (path === undefined || path.startsWith("--"))
      throw new UsageError(`edition ${rest[0]} needs the edition folder.`);
    if (rest.length > 2) throw new UsageError(`Unknown argument ${rest[2]}.`);
    return { command: `edition ${rest[0]}`, options: { edition: path } };
  }
  const allowed = Object.hasOwn(OPTIONS, command) ? OPTIONS[command] : null;
  if (!allowed) throw new UsageError(`Unknown command ${first}.`);
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    const kind = Object.hasOwn(allowed, flag) ? allowed[flag] : null;
    if (!kind) throw new UsageError(`Unknown argument ${flag}.`);
    if (kind === "flag") {
      options[flag.slice(2)] = true;
      continue;
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--"))
      throw new UsageError(`${flag} needs a value.`);
    options[flag.slice(2)] = value;
    i += 1;
  }
  if (command === "pack check") {
    if (options.manifest !== undefined && options.edition === undefined)
      throw new UsageError("--manifest needs --edition.");
    if (options.edition !== undefined && options.pack !== undefined)
      throw new UsageError("--edition and --pack cannot be combined.");
    if (options["in-build"] && options.edition === undefined)
      throw new UsageError("--in-build needs --edition.");
    if (
      options["test-timeout"] !== undefined &&
      !/^[1-9][0-9]{0,8}$/.test(options["test-timeout"])
    )
      throw new UsageError("--test-timeout needs a number of milliseconds.");
    if (options["test-timeout"] !== undefined && options.edition !== undefined)
      throw new UsageError("--test-timeout cannot be combined with --edition.");
  }
  if (
    command === "build" &&
    options.edition !== undefined &&
    options.pack !== undefined
  )
    throw new UsageError("--edition and --pack cannot be combined.");
  if (command === "dev" && options.port !== undefined) {
    if (
      !/^\d+$/.test(options.port) ||
      Number(options.port) < 0 ||
      Number(options.port) > 65535
    )
      throw new UsageError(`--port ${options.port} is not a port number.`);
  }
  return { command, options };
}

const gitText = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

/**
 * The release facts. Baked env values (ATLAS_VERSION, ATLAS_BUILD,
 * ATLAS_COMMIT, ATLAS_SOURCE; empty means unset) win over git; a value neither gives is
 * null. Reads no network.
 * @param {{env?: object, git?: (...args: string[]) => string, readers?: object}} [deps]
 */
export function versionFacts({
  env = process.env,
  git = gitText,
  readers,
} = {}) {
  const read = {
    schema: () => databaseSchemaVersion(),
    packContract: () => packContractRange(),
    runtimeBase: () => runtimeBase(),
    ...readers,
  };
  const orNull = (fn) => {
    try {
      return fn() ?? null;
    } catch {
      return null;
    }
  };
  const baked = (name) => (env[name] ?? "").trim() || null;
  const commit =
    baked("ATLAS_COMMIT") ??
    orNull(() => {
      const sha = git("rev-parse", "HEAD");
      return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
    });
  const fromGit = commit
    ? orNull(() => releaseName({ channel: "edge", commit }))
    : null;
  return {
    version: baked("ATLAS_VERSION") ?? fromGit?.version ?? null,
    build: baked("ATLAS_BUILD") ?? fromGit?.build ?? null,
    commit,
    packContract: orNull(read.packContract),
    schema: orNull(read.schema),
    runtimeBase: orNull(read.runtimeBase),
    // The builder bakes ATLAS_SOURCE (it has no git remote); normalized like a remote.
    source: orNull(() =>
      sourceUrl(baked("ATLAS_SOURCE") ?? git("remote", "get-url", "origin")),
    ),
  };
}

/**
 * Run a child; returns its exit status (1 when it could not start). With `capture`, the
 * child's output is collected, echoed once it exits, and returned as `{status, output}`.
 */
export function runChild(
  command,
  args,
  { env, cwd = root, capture, stream } = {},
) {
  if (stream) {
    // Output reaches the terminal as it is written, and is also kept for the caller.
    return new Promise((resolvePromise) => {
      let output = "";
      const child = spawn(command, args, {
        cwd,
        env: env ?? process.env,
        stdio: ["inherit", "pipe", "pipe"],
      });
      const tee = (target) => (chunk) => {
        target.write(chunk);
        output = (output + chunk.toString("utf8")).slice(-1024 * 1024);
      };
      child.stdout.on("data", tee(process.stdout));
      child.stderr.on("data", tee(process.stderr));
      let settled = false;
      const settle = (status) => {
        if (settled) return;
        settled = true;
        resolvePromise({ status, output });
      };
      child.on("error", () => settle(1));
      child.on("close", (code) => settle(code ?? 1));
    });
  }
  if (!capture) {
    const result = spawnSync(command, args, {
      cwd,
      env: env ?? process.env,
      stdio: "inherit",
    });
    return result.status ?? 1;
  }
  const result = spawnSync(command, args, {
    cwd,
    env: env ?? process.env,
    stdio: ["inherit", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  return {
    status: result.status ?? 1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

/**
 * `atlas dev`'s child: like runChild, but asynchronous, so SIGINT and SIGTERM reach it.
 * As a container's PID 1 (`docker stop`) this process gets the signal and the child
 * would not; it is passed on, and the child (scripts/dev-managed.mjs) stops the app and
 * exits. A terminal's Ctrl+C reaches both; the child ignores the repeat. Resolves the
 * child's exit status (1 when it could not start or ended by a signal).
 * @param {string} command
 * @param {string[]} args
 * @param {{env?: object, cwd?: string, spawn?: Function, signals?: {on: Function, off: Function}}} [options]
 * @returns {Promise<number>}
 */
export function runForwardingSignals(
  command,
  args,
  { env, cwd = root, spawn: start = spawn, signals = process } = {},
) {
  return new Promise((resolvePromise) => {
    const child = start(command, args, {
      cwd,
      env: env ?? process.env,
      stdio: "inherit",
    });
    const forward = (signal) => child.kill(signal);
    const names = ["SIGINT", "SIGTERM"];
    for (const name of names) signals.on(name, forward);
    let settled = false;
    const settle = (status) => {
      if (settled) return;
      settled = true;
      for (const name of names) signals.off(name, forward);
      resolvePromise(status);
    };
    child.on("error", () => settle(1));
    child.on("exit", (code) => settle(code ?? 1));
  });
}

/**
 * True when failed pack checks could not import the built content engine, which only
 * `atlas build` writes.
 * @param {string} output
 */
export function missingContentEngine(output) {
  return (
    /ERR_MODULE_NOT_FOUND/.test(output) &&
    /\.managed\/content-engine\.mjs/.test(output)
  );
}

/** The one package a pack check may import (docs/organization-pack.md, "The pack test kit"). */
export const PACK_TEST_KIT = "@atlas/pack-test-kit";

/**
 * Whether a pack check at `file` may import `specifier`: a Node built-in module, the pack test
 * kit, or a relative path to a file inside its own pack's `checks/` folder.
 */
export function allowedCheckImport(specifier, file, checksDir) {
  if (typeof specifier !== "string") return false;
  if (specifier === PACK_TEST_KIT) return true;
  // `module` hands out createRequire, which would load core files the static scan cannot see.
  if (specifier === "module" || specifier === "node:module") return false;
  if (isBuiltin(specifier)) return true;
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return false;
  const inside = relative(checksDir, resolve(dirname(file), specifier));
  return inside !== "" && !inside.startsWith("..") && !inside.startsWith(sep);
}

/**
 * Every import of the pack checks `files` that the kit rule refuses, as `{file, line, specifier}`
 * (`specifier` null for an import whose module is computed). Reads static imports, `export … from`,
 * `import()` and `require()` from the parsed source, so a comment or a string never counts.
 */
export function forbiddenCheckImports({ files, checksDir }) {
  // TypeScript's parser reads JavaScript too; the builder image installs it with the build tools.
  const ts = createRequire(import.meta.url)("typescript");
  const found = [];
  for (const file of files) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    const check = (node, argument) => {
      const specifier =
        argument && ts.isStringLiteralLike(argument) ? argument.text : null;
      if (!allowedCheckImport(specifier, file, checksDir))
        found.push({
          file,
          line:
            source.getLineAndCharacterOfPosition(node.getStart(source)).line +
            1,
          specifier,
        });
    };
    const visit = (node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier
      )
        check(node, node.moduleSpecifier);
      else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            node.expression.text === "require"))
      )
        check(node, node.arguments[0]);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/**
 * The steps `atlas build` runs, mirroring the release Dockerfile's build stage:
 * `pnpm build:managed`, then `--stage-runtime`, and with --ops `--stage-ops`.
 */
export function buildPlan(options, env = process.env) {
  const childEnv = { ...env };
  if (options.pack) childEnv.ATLAS_PACK = options.pack;
  const script = resolve(root, "scripts/build-managed.mjs");
  const steps = [
    { command: "node", args: [script], env: childEnv },
    {
      command: "node",
      args: [script, "--stage-runtime", options.out ?? "/runtime"],
      env: childEnv,
    },
  ];
  if (options.ops)
    steps.push({
      command: "node",
      args: [script, "--stage-ops", options["ops-out"] ?? "/ops"],
      env: childEnv,
    });
  return steps;
}

/** The `atlas dev` child. The database URL stays in the environment, never in argv. */
export function devPlan(options, env = process.env) {
  const args = [
    resolve(root, "scripts/dev-managed.mjs"),
    "--external-database",
  ];
  if (options.port) args.push("--port", options.port);
  if (options["no-seed"]) args.push("--no-seed");
  // The pack is chosen as `build` chooses it: by ATLAS_PACK in the child's environment.
  return {
    command: "node",
    args,
    env: options.pack ? { ...env, ATLAS_PACK: options.pack } : env,
  };
}

/**
 * Run the command; returns the exit code (`atlas dev` with the default runner: a promise of it).
 * @param {string[]} argv
 * @param {{env?: object, stdout?: Function, stderr?: Function, run?: Function, runDev?: Function, packRoot?: string, probeScan?: Function, git?: Function, now?: () => Date}} [deps]
 */
export function main(argv, deps = {}) {
  const {
    env = process.env,
    stdout = (text) => process.stdout.write(text),
    stderr = (text) => process.stderr.write(text),
    run = runChild,
    // `atlas dev` runs until stopped and must pass signals on; with a custom `run` and no
    // `runDev`, dev uses `run` too.
    runDev = deps.run ? undefined : runForwardingSignals,
    packRoot = root,
    probeScan = corePathProbes,
    git = gitText,
  } = deps;
  let parsed;
  try {
    parsed = parseAtlasArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (parsed.help) {
    stdout(USAGE);
    return 0;
  }
  const { command, options } = parsed;
  if (command === "version") {
    stdout(`${JSON.stringify(versionFacts({ env, git }))}\n`);
    return 0;
  }
  if (command === "pack check" && options.edition !== undefined) {
    const result = checkEdition({
      path: options.edition,
      manifestFile: options.manifest,
    });
    // Inside the template's build stage: this builder and the build arguments, too.
    if (result.ok && options["in-build"]) {
      const { declaration, range } = readEdition(options.edition);
      result.problems.push(
        ...inBuildProblems({
          declaration,
          range,
          facts: versionFacts({ env, git }),
          env,
          runningVersion: runningAtlasVersion({ env }),
        }),
      );
      result.ok = result.problems.length === 0;
    }
    for (const problem of result.problems) stderr(`${problem}\n`);
    if (!result.ok) {
      stderr(
        `Edition ${result.edition ?? options.edition}: ${result.problems.length} problem${result.problems.length === 1 ? "" : "s"}.\n`,
      );
      return 1;
    }
    const caveat = result.notes.length ? ` (${result.notes.join("; ")})` : "";
    const built = options["in-build"]
      ? "; this builder and the build arguments match"
      : "";
    stdout(
      `Edition ${result.edition}: declaration and pack are valid${built}${caveat}.\n`,
    );
    return 0;
  }
  if (command === "edition args" || command === "edition tag") {
    const result = checkEdition({ path: options.edition });
    if (!result.ok) {
      for (const problem of result.problems) stderr(`${problem}\n`);
      stderr(
        `Edition ${result.edition ?? options.edition}: run atlas pack check --edition first.\n`,
      );
      return 1;
    }
    const { declaration, range } = readEdition(options.edition);
    if (command === "edition tag") {
      stdout(`${editionTag(declaration)}\n`);
      return 0;
    }
    const facts = versionFacts({ env, git });
    // The arguments describe this builder, so it must be the release the declaration names.
    const problems = builderProblems({
      declaration,
      facts,
      runningVersion: runningAtlasVersion({ env }),
      localBuilder: env.ATLAS_BUILDER_LOCAL,
    });
    if (problems.length) {
      for (const problem of problems) stderr(`${problem}\n`);
      return 1;
    }
    const created = (deps.now ?? (() => new Date()))().toISOString();
    for (const [name, value] of editionBuildArgs({
      declaration,
      range,
      facts,
      created,
    }))
      stdout(`${name}=${value}\n`);
    return 0;
  }
  if (command === "pack check") {
    // The loader refuses a pack whose `atlas` range excludes this Atlas, naming both versions.
    let id;
    try {
      const pack = loadOrganizationPack({
        root: packRoot,
        env,
        id: options.pack,
        log: null,
      });
      id = pack.id;
    } catch (error) {
      if (!(error instanceof OrganizationPackError)) throw error;
      stderr(`${error.message}\n`);
      return 1;
    }
    const files = packCheckFiles({ root: packRoot, id });
    const links = packCheckLinks({ root: packRoot, id });
    if (links.length > 0) {
      for (const link of links)
        stderr(
          `${link}: a symbolic link; a pack's checks folder holds no links.\n`,
        );
      stderr(`Pack ${id}: its checks folder holds symbolic links.\n`);
      return 1;
    }
    const forbidden = forbiddenCheckImports({
      files: packCheckSources({ root: packRoot, id }).map((file) =>
        resolve(packRoot, file),
      ),
      checksDir: resolve(packRoot, "pack", id, "checks"),
    });
    if (forbidden.length > 0) {
      for (const { file, line, specifier } of forbidden)
        stderr(
          `${relative(packRoot, file)}:${line}: imports ${specifier === null ? "a computed module" : `"${specifier}"`}; a pack check imports only ${PACK_TEST_KIT}, Node's modules and files of its own checks folder.\n`,
        );
      stderr(`Pack ${id}: its checks import outside the pack test kit.\n`);
      return 1;
    }
    // A path literal into the core is a warning, not a refusal: the check still runs. So is a
    // probe scan that fails (a parser or folder read that throws): it is skipped, named.
    let probes = [];
    try {
      probes = probeScan({
        root: packRoot,
        id,
        folders: coreFolders(root, packRoot),
      });
    } catch (error) {
      stderr(
        `Pack ${id}: probe scan skipped (${error?.message ?? error}); its checks still run.\n`,
      );
    }
    for (const { file, line, literal, folder } of probes)
      stderr(
        `${file}:${line}: warning: "${literal}" names ${folder === "." ? "the repository root" : `the core folder ${folder}`}; a pack check reads the core through ${PACK_TEST_KIT}.\n`,
      );
    if (probes.length > 0)
      stderr(
        `Pack ${id}: ${probes.length} warning${probes.length === 1 ? "" : "s"}; its checks name core folders.\n`,
      );
    const done = () => {
      stdout(
        `Pack ${id}: valid; ${files.length} own check file${files.length === 1 ? "" : "s"} passed.\n`,
      );
      return 0;
    };
    if (files.length === 0) return done();
    // The same flags `pnpm test` gives the pack checks (they import CSS-bearing modules). Node
    // stops a check file that runs past the limit (the limit is per file), and the run ends when
    // the tests are done even if a check left a server or timer open (--test-force-exit).
    const testTimeout = Number(
      options["test-timeout"] ?? DEFAULT_TEST_TIMEOUT_MS,
    );
    const result = run(
      "node",
      [
        "--import",
        resolve(root, "scripts/register-css-test-loader.mjs"),
        "--test",
        "--test-reporter=spec",
        "--test-reporter-destination=stdout",
        `--test-reporter=${resolve(root, "scripts/pack-check-reporter.mjs")}`,
        "--test-reporter-destination=stderr",
        `--test-timeout=${testTimeout}`,
        "--test-force-exit",
        ...files,
      ],
      { env, cwd: packRoot, capture: true, stream: true },
    );
    const finish = (result) => {
      const status = typeof result === "number" ? result : result?.status;
      if (status === 0) return done();
      stderr(`Pack ${id}: its own checks failed.\n`);
      if (
        /still running when the limit ended the file/.test(result?.output ?? "")
      )
        stderr(
          `A check did not finish within ${testTimeout} ms; the test named above as still running is the one that hung (atlas pack check --test-timeout <ms> changes the limit).\n`,
        );
      else if (/test timed out after \d+ms/.test(result?.output ?? ""))
        stderr(
          `A check did not finish within ${testTimeout} ms (atlas pack check --test-timeout <ms> changes the limit).\n`,
        );
      if (missingContentEngine(result?.output ?? ""))
        stderr(
          "The checks need the built content engine (.managed/content-engine.mjs): run atlas build first.\n",
        );
      return 1;
    };
    // The default runner streams, so it answers with a promise; a plain runner answers at once.
    return typeof result?.then === "function"
      ? result.then(finish)
      : finish(result);
  }
  if (command === "build") {
    if (options.edition !== undefined) {
      // The pack the declaration names; its folder is pack/<id>/ of this Atlas.
      const result = checkEdition({ path: options.edition });
      if (!result.ok) {
        for (const problem of result.problems) stderr(`${problem}\n`);
        stderr(
          `Edition ${result.edition ?? options.edition}: ${result.problems.length} problem${result.problems.length === 1 ? "" : "s"}.\n`,
        );
        return 1;
      }
      options.pack = result.edition;
    }
    // Refuse a pack this Atlas cannot build (contract, keys, `atlas` range) before any step.
    try {
      loadOrganizationPack({
        root: packRoot,
        env,
        id: options.pack,
        log: null,
      });
    } catch (error) {
      if (!(error instanceof OrganizationPackError)) throw error;
      stderr(`${error.message}\n`);
      return 1;
    }
    for (const step of buildPlan(options, env)) {
      if (run(step.command, step.args, { env: step.env }) !== 0) {
        stderr("Build step failed.\n");
        return 1;
      }
    }
    return 0;
  }
  // dev
  if (!(env.ATLAS_DATABASE_URL ?? "").trim()) {
    stderr(`atlas dev needs ATLAS_DATABASE_URL in the environment.\n${USAGE}`);
    return 2;
  }
  const plan = devPlan(options, env);
  const status = (runDev ?? run)(plan.command, plan.args, { env: plan.env });
  return typeof status?.then === "function"
    ? status.then((code) => (code === 0 ? 0 : 1))
    : status === 0
      ? 0
      : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  // `atlas dev` resolves when its child exits; the other commands return at once.
  Promise.resolve(main(process.argv.slice(2))).then((code) => {
    process.exitCode = code;
  });
}
