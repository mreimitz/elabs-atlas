// What a test file really loads and reads (DG-597): an opt-in preload for checking the gate's
// test selection against a real run. Nothing loads it by default, and it does nothing unless
// ATLAS_TEST_TRACE names a folder:
//
//   ATLAS_TEST_TRACE=<dir> node --import ./scripts/register-css-test-loader.mjs \
//     --import ./scripts/test-trace.mjs scripts/tests/<name>.test.mjs
//
// When the process exits it writes `<dir>/<pid>.json`: { entry, loads, reads, lists, probes,
// spawns }, each a sorted list of repository-relative paths.
// - loads: every module Node resolves to a repository file (in-thread resolve hook);
// - reads: every repository file whose content fs reads (read, stream, open, copy). Vite reads
//   the source it serves to `ssrLoadModule` through `fs.promises.readFile`, so modules a test
//   loads through Vite arrive here;
// - lists: every repository folder whose entries fs lists (readdir, opendir);
// - probes: every repository path only checked or resolved (stat, exists, access, realpath);
//   Vite's resolver probes many files that do not exist;
// - spawns: every repository path among a spawned process's command and arguments. A child
//   inherits the trace through NODE_OPTIONS when it inherits this process's environment, and then
//   writes its own file; one started with an environment of its own is seen only by its command.
//
// What it cannot see: files a native addon or another program reads (esbuild, a browser), and a
// child started with its own environment beyond its command line.
import childProcess from "node:child_process";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = process.env.ATLAS_TEST_TRACE;
if (dir) start(path.resolve(dir));

function start(out) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const original = {
    writeFileSync: fs.writeFileSync,
    mkdirSync: fs.mkdirSync,
  };
  const seen = {
    loads: new Set(),
    reads: new Set(),
    lists: new Set(),
    probes: new Set(),
    spawns: new Set(),
  };
  const inRepo = (absolute) => {
    const relative = path.relative(root, absolute);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
      return null;
    if (/^(node_modules|\.git)(\/|$)/.test(relative)) return null;
    return relative.split(path.sep).join("/");
  };
  const asPath = (value) => {
    if (value instanceof URL)
      return value.protocol === "file:" ? fileURLToPath(value) : null;
    if (Buffer.isBuffer(value)) value = value.toString();
    if (typeof value !== "string") return null;
    if (value.startsWith("file:")) return fileURLToPath(value);
    return path.resolve(value);
  };
  const note = (kind, value) => {
    let absolute;
    try {
      absolute = asPath(value);
    } catch {
      return;
    }
    const relative = absolute && inRepo(absolute);
    if (relative) seen[kind].add(relative);
  };

  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      if (result.url?.startsWith("file:")) note("loads", result.url);
      return result;
    },
  });

  // Path-first fs functions: the first argument is the path read (its content), or only listed,
  // checked or resolved (a probe: Vite's resolver asks for many files that do not exist).
  const READS = [
    "readFile",
    "readFileSync",
    "createReadStream",
    "open",
    "openSync",
    "copyFile",
    "copyFileSync",
    "cp",
    "cpSync",
  ];
  const LISTS = ["readdir", "readdirSync", "opendir", "opendirSync"];
  const PROBES = [
    "stat",
    "statSync",
    "lstat",
    "lstatSync",
    "existsSync",
    "access",
    "accessSync",
    "realpath",
    "realpathSync",
  ];
  const wrap = (target, name, kind) => {
    const fn = target[name];
    if (typeof fn !== "function") return;
    const wrapped = function (first, ...rest) {
      note(kind, first);
      return fn.call(this, first, ...rest);
    };
    for (const key of Object.keys(fn)) wrapped[key] = fn[key];
    target[name] = wrapped;
  };
  for (const [names, kind] of [
    [READS, "reads"],
    [LISTS, "lists"],
    [PROBES, "probes"],
  ])
    for (const name of names) {
      wrap(fs, name, kind);
      wrap(fs.promises, name, kind);
    }

  const SPAWNS = [
    "spawn",
    "spawnSync",
    "execFile",
    "execFileSync",
    "fork",
    "exec",
    "execSync",
  ];
  for (const name of SPAWNS) {
    const fn = childProcess[name];
    childProcess[name] = function (command, ...rest) {
      const words = [command, ...(Array.isArray(rest[0]) ? rest[0] : [])];
      for (const word of words)
        if (typeof word === "string")
          for (const part of word.split(/\s+/))
            if (/[./]/.test(part) && !part.startsWith("-"))
              note("spawns", part);
      return fn.call(this, command, ...rest);
    };
  }
  module.syncBuiltinESMExports();

  // Children that inherit the environment trace themselves.
  const self = `--import ${pathToFileURL(fileURLToPath(import.meta.url)).href}`;
  if (!(process.env.NODE_OPTIONS ?? "").includes(self))
    process.env.NODE_OPTIONS =
      `${process.env.NODE_OPTIONS ?? ""} ${self}`.trim();

  process.on("exit", () => {
    const entry = process.argv[1]
      ? inRepo(path.resolve(process.argv[1]))
      : null;
    const list = (set) => [...set].sort();
    try {
      original.mkdirSync.call(fs, out, { recursive: true });
      original.writeFileSync.call(
        fs,
        path.join(out, `${process.pid}.json`),
        `${JSON.stringify(
          {
            entry,
            loads: list(seen.loads),
            reads: list(seen.reads),
            lists: list(seen.lists),
            probes: list(seen.probes),
            spawns: list(seen.spawns),
          },
          null,
          2,
        )}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `test-trace: could not write the trace: ${error.message}\n`,
      );
    }
  });
}
