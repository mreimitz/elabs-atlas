#!/usr/bin/env node
// DG-91 D1 — frozen compile snapshot for the dialect `kind` spine. Every committed workspace
// example, template and component (frozen under fixtures/kind-baseline/corpus/, so the owner can
// keep editing the live workspace) and every dialect fixture (src/spec/dialect/__fixtures__/*.yaml,
// in place) must keep the same AST, FlowSpec, view and issue list (code, severity, path, message,
// range) while `kind` is absent. Probe files (fixtures/kind-baseline/probes/) pin the edge cases:
// a root `kind` in a v0/v1 file, a v2 file and an unsupported version.
//
// The committed compile.json was captured from the pre-D1 code (commit 256af9f, which equals
// f8beec4 outside scripts/) in a temporary `git worktree` with this script copied in, so every
// difference from pre-D1 behaviour is a reviewed line in a later `--update` commit.
//
//   node scripts/kind-baseline.mjs            check; exit 1 and name the changed keys on drift
//   node scripts/kind-baseline.mjs --update   rewrite compile.json (refused when CI is set)
//   node scripts/kind-baseline.mjs --freeze   re-copy the committed workspace YAML and the
//                                             catalog entries it names (refused when CI is set;
//                                             the base corpus only, the pack's stays as it is)
//
// Read-only unless --update or --freeze. Catalog references resolve against the frozen
// catalog.json, never the live catalog, and workspace references against the frozen corpus.
//
// Organization pack: inputs, catalog entries and snapshots that only the active pack's content
// makes meaningful live in `pack/<id>/checks/fixtures/` (dialect fixtures in `dialect/`, the rest
// in `kind-baseline/` laid out like this folder; test-kit/fixtures/layers.mjs). The tool layers
// them over the base files by name and keeps every key as it is (`fixtures/<name>`,
// `corpus/<rel>`), so a snapshot value never depends on where its input lives. `--update` writes
// each snapshot back to the file of its input's origin; another pack never sees the pack's ones.
//
// The pack test kit's layoutHarness() publishes this script and the other measurement scripts
// (layout-baseline, layout-quality, acts-measure), so they import only kit modules and read their
// fixtures through the kit's data (test-kit/data.mjs): a source checkout reads them in place, the
// builder image its staged copy under test-kit/data/.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  BASE_KIND_CORPUS,
  corpusEntries,
  dialectFixtureEntries,
  layeredCorpus,
  layeredDialectFixtures,
  packFixturesPath,
} from "../test-kit/fixtures/layers.mjs";
import { dataRoot } from "../test-kit/data.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
/** scripts/fixtures/kind-baseline/, or the builder image's staged copy (test-kit/data.mjs). */
export const baselineDir = dataRoot("kind-baseline");
/** The active pack's part of this folder (`compile.json`, `managed.json`, `catalog.json`, `corpus/`). */
export const packBaselineDir = packFixturesPath("kind-baseline");
/** The frozen corpus as the active pack layers it: one temporary folder (read it, never write). */
export const corpusDir = layeredCorpus();
/** The dialect fixtures as the active pack layers them: one temporary folder (read only). */
export const fixturesDir = layeredDialectFixtures();
export const probesDir = join(baselineDir, "probes");
const baselineFile = join(baselineDir, "compile.json");
const catalogFile = join(baselineDir, "catalog.json");
const packBaselineFile = join(packBaselineDir, "compile.json");
const packCatalogFile = join(packBaselineDir, "catalog.json");
const FROZEN_FOLDERS = [
  "workspace/examples",
  "workspace/templates",
  "workspace/components",
];
const UNDEFINED = "\u0000undefined";

export async function loadApi() {
  const { module } = await runnerImport(join(root, "src/server-surface.ts"), {
    root,
    configFile: false,
    logLevel: "error",
  });
  return module;
}

/**
 * Sorted-key JSON that keeps a key whose value is `undefined` (as a sentinel), so a new key in
 * the AST or FlowSpec changes the hash even before it carries a value.
 */
export function canonical(value) {
  return JSON.stringify(value === undefined ? UNDEFINED : value, (_key, v) => {
    if (v === undefined) return UNDEFINED;
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, v[k]]),
      );
    return v;
  });
}

const sha = (text) => createHash("sha256").update(text).digest("hex");
const short = (value) => sha(canonical(value)).slice(0, 12);

/** `null`, or one short hash per top-level key (missing and added keys both show up). */
function keyHashes(value) {
  if (value === null || value === undefined) return null;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, short(value[k])]),
  );
}

async function yamlFiles(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await yamlFiles(full, base)));
    else if (entry.isFile() && entry.name.endsWith(".yaml"))
      out.push(relative(base, full).split("\\").join("/"));
  }
  return out.sort();
}

const readJson = async (file, fallback) =>
  existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : fallback;

/**
 * Every snapshot input: `corpus/<rel>`, `fixtures/<name>` and `probes/<name>`, with its text and
 * `origin` ("base", or "pack" for an input the active pack keeps).
 */
export async function inputs() {
  const corpus = corpusEntries().filter((e) => e.rel.endsWith(".yaml"));
  const fixtures = dialectFixtureEntries().filter(
    (e) => !e.rel.includes("/") && e.rel.endsWith(".yaml"),
  );
  const probes = await yamlFiles(probesDir);
  return [
    ...(await Promise.all(
      corpus.map(async ({ rel, file, origin }) => ({
        name: `corpus/${rel}`,
        text: await readFile(file, "utf8"),
        origin,
      })),
    )),
    ...(await Promise.all(
      fixtures.map(async ({ rel, file, origin }) => ({
        name: `fixtures/${rel}`,
        text: await readFile(file, "utf8"),
        origin,
      })),
    )),
    ...(await Promise.all(
      probes.map(async (n) => ({
        name: `probes/${n}`,
        text: await readFile(join(probesDir, n), "utf8"),
        origin: "base",
      })),
    )),
  ];
}

/** The frozen catalog entries: the base file's and the active pack's, sorted by name. */
export async function frozenCatalog() {
  return [
    ...(await readJson(catalogFile, [])),
    ...(await readJson(packCatalogFile, [])),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/** Resolve `ws/` references against the frozen corpus (fixtures included), deterministically. */
export const loadFile = async (path) => {
  try {
    return { text: await readFile(join(corpusDir, path), "utf8"), mtime: 1 };
  } catch {
    return null;
  }
};

/** Text → { ast, spec, view, issues } with the frozen catalog and the frozen corpus. */
export async function compile(api, text, catalog) {
  const checked = await api.checkDiagramResolved(text, loadFile, catalog);
  return checked;
}

/** An issue as committed: everything a reader sees, in plain text so a diff names it. */
const issueOf = (i) => ({
  code: i.code,
  severity: i.severity,
  stage: i.stage,
  path: i.path,
  message: i.message,
  range: i.range
    ? [i.range.start.line, i.range.start.col, i.range.end.line, i.range.end.col]
    : null,
  ...(i.suggestion !== undefined && { suggestion: i.suggestion }),
});

/** One file's committed snapshot. `issues` stay readable so a diff names the moved code. */
export function snapshotOf(text, checked) {
  return {
    source: sha(text).slice(0, 12),
    ok: checked.ok,
    ast: keyHashes(checked.ast),
    spec: keyHashes(checked.spec),
    view: checked.view === null ? null : short(checked.view),
    issues: checked.issues.map(issueOf),
  };
}

export async function snapshotAll(api = undefined) {
  const surface = api ?? (await loadApi());
  const catalog = await frozenCatalog();
  const out = {};
  for (const { name, text } of await inputs())
    out[name] = snapshotOf(text, await compile(surface, text, catalog));
  return out;
}

/** Human-readable differences between two snapshots (empty when identical). */
export function diffSnapshots(expected, actual) {
  const lines = [];
  const names = [
    ...new Set([...Object.keys(expected), ...Object.keys(actual)]),
  ].sort();
  for (const name of names) {
    const want = expected[name];
    const got = actual[name];
    if (!want) {
      lines.push(`${name}: not in the baseline (new input)`);
      continue;
    }
    if (!got) {
      lines.push(`${name}: in the baseline but no longer an input`);
      continue;
    }
    if (want.source !== got.source)
      lines.push(
        `${name}: source bytes changed (frozen inputs must not drift)`,
      );
    for (const part of ["ast", "spec"]) {
      const a = want[part];
      const b = got[part];
      if ((a === null) !== (b === null)) {
        lines.push(
          `${name}: ${part} is ${b === null ? "now null" : "no longer null"}`,
        );
        continue;
      }
      if (a === null) continue;
      for (const key of [
        ...new Set([...Object.keys(a), ...Object.keys(b)]),
      ].sort()) {
        if (!(key in a)) lines.push(`${name}: ${part} gained key "${key}"`);
        else if (!(key in b)) lines.push(`${name}: ${part} lost key "${key}"`);
        else if (a[key] !== b[key])
          lines.push(`${name}: ${part}.${key} changed`);
      }
    }
    if (want.view !== got.view) lines.push(`${name}: view changed`);
    if (want.ok !== got.ok) lines.push(`${name}: ok ${want.ok} -> ${got.ok}`);
    const shown = (list) => list.map((i) => canonical(i));
    const before = shown(want.issues);
    const after = shown(got.issues);
    for (const gone of before.filter((i) => !after.includes(i)))
      lines.push(`${name}: issue removed ${gone}`);
    for (const added of after.filter((i) => !before.includes(i)))
      lines.push(`${name}: issue added ${added}`);
    if (
      before.length === after.length &&
      before.every((i) => after.includes(i)) &&
      canonical(before) !== canonical(after)
    )
      lines.push(`${name}: issues reordered`);
  }
  return lines;
}

/** The committed snapshots: the base file's entries with the active pack's layered over them. */
export async function readBaseline() {
  const base = JSON.parse(await readFile(baselineFile, "utf8"));
  const pack = await readJson(packBaselineFile, { files: {} });
  return { ...base, files: { ...base.files, ...pack.files } };
}

/** Split `snapshots` by the origin of each input: `[base, pack]`. */
export async function splitByOrigin(snapshots, list = undefined) {
  const origin = new Map(
    (list ?? (await inputs())).map((i) => [i.name, i.origin]),
  );
  const base = {};
  const pack = {};
  for (const [name, value] of Object.entries(snapshots))
    (origin.get(name) === "pack" ? pack : base)[name] = value;
  return [base, pack];
}

/** One line per file: compact, and a regenerated baseline diffs file by file. */
function serialize(snapshots) {
  const lines = Object.keys(snapshots)
    .sort()
    .map(
      (name) =>
        `    ${JSON.stringify(name)}: ${JSON.stringify(snapshots[name])}`,
    );
  return `{\n  "version": 2,\n  "files": {\n${lines.join(",\n")}\n  }\n}\n`;
}

/** Write the base snapshots and, when the pack has any (or a file already), the pack's. */
async function writeBaselines(snapshots) {
  const [base, pack] = await splitByOrigin(snapshots);
  await writeFile(baselineFile, serialize(base));
  if (Object.keys(pack).length || existsSync(packBaselineFile)) {
    await mkdir(packBaselineDir, { recursive: true });
    await writeFile(packBaselineFile, serialize(pack));
  }
}

/** Copy the committed workspace YAML into corpus/ and freeze the catalog entries it names. */
async function freeze(api) {
  const listed = execFileSync("git", ["ls-files", "--", ...FROZEN_FOLDERS], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((p) => p.endsWith(".yaml"));
  await rm(BASE_KIND_CORPUS, { recursive: true, force: true });
  for (const path of listed) {
    const text = execFileSync("git", ["show", `HEAD:${path}`], {
      cwd: root,
      encoding: "utf8",
    });
    const target = join(BASE_KIND_CORPUS, path.slice("workspace/".length));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  }
  const { readAll } = await import("../server/catalog-fs.mjs");
  const live = api.catalogLookupOf((await readAll(api.ICON_NAMES)).entries);
  const names = new Set();
  for (const { text } of await inputs())
    for (const m of text.matchAll(/catalog\/([a-z0-9][a-z0-9/-]*)/g))
      names.add(m[1]);
  const picked = new Map();
  for (const name of names) {
    const entry = live.get(name);
    if (!entry) continue;
    picked.set(entry.name, entry);
    const icon = entry.part ? live.get(entry.icon) : undefined;
    if (icon) picked.set(icon.name, icon);
  }
  const entries = [...picked.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  // An entry the active pack's frozen catalog already keeps stays there; the rest is base.
  const packNames = new Set(
    (await readJson(packCatalogFile, [])).map((e) => e.name),
  );
  const write = (file, list) =>
    writeFile(file, `${JSON.stringify(list, null, 2)}\n`);
  await write(
    catalogFile,
    entries.filter((e) => !packNames.has(e.name)),
  );
  if (packNames.size)
    await write(
      packCatalogFile,
      entries.filter((e) => packNames.has(e.name)),
    );
  return { files: listed.length, entries: entries.length };
}

export function parseArgs(argv) {
  const options = { update: false, freeze: false };
  for (const arg of argv) {
    if (arg === "--update") options.update = true;
    else if (arg === "--freeze") options.freeze = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

export async function main(
  argv,
  env = process.env,
  out = (s) => process.stdout.write(s),
) {
  const options = parseArgs(argv);
  if ((options.update || options.freeze) && env.CI) {
    out(
      "Refusing to rewrite the kind baseline: CI is set. Update it deliberately on a developer machine.\n",
    );
    return 2;
  }
  const api = await loadApi();
  if (options.freeze) {
    const { files, entries } = await freeze(api);
    out(`Froze ${files} workspace files and ${entries} catalog entries.\n`);
  }
  const actual = await snapshotAll(api);
  if (options.update || options.freeze) {
    await writeBaselines(actual);
    out(
      `Wrote ${Object.keys(actual).length} snapshots to ${relative(root, baselineFile)}.\n`,
    );
    return 0;
  }
  const lines = diffSnapshots((await readBaseline()).files, actual);
  if (lines.length === 0) {
    out(`${Object.keys(actual).length} snapshots match.\n`);
    return 0;
  }
  out(`${lines.join("\n")}\n`);
  out(
    "The compile output changed. If the change is intended, run node scripts/kind-baseline.mjs --update and explain it in the commit.\n",
  );
  return 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  process.exitCode = await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    return 2;
  });
}
