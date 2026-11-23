#!/usr/bin/env node
// DG-91 D1 — managed platform equivalence for the dialect `kind` spine. For every frozen corpus
// file, every dialect fixture (*.yaml and *.yaml.txt) and every kind-baseline probe, the managed
// engine's inspectContent (status, ok, canPublish, supported, dialectVersion, issue code /
// severity / message) and its default upgradeText result must equal what the pre-D1 engine
// produced. managed.json was captured once from an engine built at commit 256af9f (equal to
// f8beec4 outside scripts/) in a temporary `git worktree` with this script and the current
// inputs copied in; regenerate it only that way.
//
//   node scripts/kind-managed-baseline.mjs            build the engine here and compare
//   node scripts/kind-managed-baseline.mjs --update   capture from the engine built here
//                                                     (refused when CI is set)
//
// The one allowed difference (DG-103): the platform now reads dialect 2. A `diagram: "2"` file may
// differ in `status`, `ok`, `supported`, `canPublish` and its issue list, provided the current
// engine reports it `supported: true` with `canPublish === ok`. v0 and v1 files stay identical.
// The second (DG-443): an input past a YAML write bound (no write can store it since DG-64) is
// never parsed; it must now report `invalid`, not ok, not publishable, with exactly the bound's
// `content-unreadable` error. Its upgrade result stays identical.
// The entries of inputs the active organization pack keeps (kind-baseline.mjs) live in that
// pack's `checks/fixtures/kind-baseline/managed.json`, layered over this one by name.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createContentCompatibility } from "../server/managed/content-compatibility.mjs";
import {
  YAML_WRITE_LIMITS,
  yamlWriteProblem,
} from "../server/managed/safe-yaml.mjs";
import { buildManagedEngine } from "./build-managed-engine.mjs";
import {
  baselineDir,
  canonical,
  inputs,
  packBaselineDir,
  splitByOrigin,
} from "./kind-baseline.mjs";
import { dialectFixtureEntries } from "./tests/helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
export const managedFile = join(baselineDir, "managed.json");
const packManagedFile = join(packBaselineDir, "managed.json");
const sha = (text) =>
  createHash("sha256").update(text).digest("hex").slice(0, 12);

/** The kind-baseline inputs plus the fixtures that are not valid YAML (`*.yaml.txt`). */
export async function managedInputs() {
  const all = await inputs();
  for (const { rel, file, origin } of dialectFixtureEntries().filter(
    (e) => !e.rel.includes("/") && e.rel.endsWith(".yaml.txt"),
  ))
    all.push({
      name: `fixtures/${rel}`,
      text: await readFile(file, "utf8"),
      origin,
    });
  return all.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Build the private content engine from this checkout into a temporary folder. */
export async function buildEngine() {
  const dir = await mkdtemp(join(tmpdir(), "atlas-kind-managed-engine-"));
  await buildManagedEngine({ outDir: dir });
  const engine = await import(
    pathToFileURL(join(dir, "content-engine.mjs")).href
  );
  return { engine, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** What the platform reports for each input, and what its default upgrade would do. */
export async function captureManaged(engine) {
  const adapter = createContentCompatibility({ loadEngine: () => engine });
  const out = {};
  for (const { name, text } of await managedInputs()) {
    const r = await adapter.inspectContent({ yamlText: text });
    let upgrade;
    try {
      const u = engine.upgradeText(text);
      upgrade = {
        from: u.from,
        changed: u.changed,
        lines: u.lines,
        reason: u.reason ?? null,
        text: sha(u.text),
      };
    } catch {
      upgrade = "threw";
    }
    out[name] = {
      status: r.status,
      ok: r.ok,
      canPublish: r.canPublish,
      supported: r.supported,
      dialectVersion: r.dialectVersion,
      issues: r.issues.map((i) => ({
        code: i.code,
        severity: i.severity,
        message: i.message,
      })),
      upgrade,
      // DG-443: the YAML write bound this input is past, or null (not part of managed.json).
      pastBound: yamlWriteProblem(text, YAML_WRITE_LIMITS)?.bound ?? null,
    };
  }
  return out;
}

const UNPUBLISHABLE = ["unsupported", false, false, "2"];
const gate = (r) => [r.status, r.supported, r.canPublish, r.dialectVersion];
const readable = (r) =>
  r.supported === true && r.dialectVersion === "2" && r.canPublish === r.ok;

/**
 * Differences from the pre-D1 engine (empty when equivalent). The only allowed difference
 * (DG-103): a dialect "2" file, unsupported on the pre-D1 engine, is now supported and
 * publishable exactly when it compiles clean (`canPublish === ok`).
 */
export function diffManaged(expected, actual) {
  const lines = [];
  const names = [
    ...new Set([...Object.keys(expected), ...Object.keys(actual)]),
  ].sort();
  for (const name of names) {
    const want = expected[name];
    const got = actual[name];
    if (!want || !got) {
      lines.push(`${name}: ${want ? "no longer an input" : "not captured"}`);
      continue;
    }
    if (canonical(want.upgrade) !== canonical(got.upgrade))
      lines.push(
        `${name}: upgrade ${JSON.stringify(want.upgrade)} -> ${JSON.stringify(got.upgrade)}`,
      );
    if (got.pastBound) {
      const issues = got.issues.map((i) => `${i.severity}:${i.code}`);
      if (
        got.status !== "invalid" ||
        got.ok !== false ||
        got.canPublish !== false ||
        canonical(issues) !== canonical(["error:content-unreadable"]) ||
        !/past a server limit/.test(got.issues[0]?.message ?? "")
      )
        lines.push(
          `${name}: past the ${got.pastBound} bound, it must read as unreadable, got ${JSON.stringify(gate(got))} ok=${got.ok} issues=${JSON.stringify(issues)}`,
        );
      continue;
    }
    if (want.dialectVersion === "2") {
      if (canonical(gate(want)) !== canonical(UNPUBLISHABLE))
        lines.push(`${name}: the pre-D1 engine did not report it unsupported`);
      if (!readable(got))
        lines.push(
          `${name}: a v2 file must now be supported with canPublish === ok, got ${JSON.stringify(gate(got))} ok=${got.ok}`,
        );
      continue;
    }
    for (const key of [
      "status",
      "ok",
      "canPublish",
      "supported",
      "dialectVersion",
      "issues",
    ])
      if (canonical(want[key]) !== canonical(got[key]))
        lines.push(
          `${name}: ${key} ${JSON.stringify(want[key])} -> ${JSON.stringify(got[key])}`,
        );
  }
  return lines;
}

/** The committed entries: the base file's with the active pack's layered over them. */
export async function readManaged() {
  const base = JSON.parse(await readFile(managedFile, "utf8")).files;
  const pack = existsSync(packManagedFile)
    ? JSON.parse(await readFile(packManagedFile, "utf8")).files
    : {};
  return { ...base, ...pack };
}

function serialize(captured) {
  const lines = Object.keys(captured)
    .sort()
    .map(
      (name) =>
        // `pastBound` is this run's own note (DG-443), never part of the baseline.
        `    ${JSON.stringify(name)}: ${JSON.stringify({ ...captured[name], pastBound: undefined })}`,
    );
  return `{\n  "version": 1,\n  "files": {\n${lines.join(",\n")}\n  }\n}\n`;
}

export async function main(
  argv,
  env = process.env,
  out = (s) => process.stdout.write(s),
) {
  const update = argv.includes("--update");
  const unknown = argv.filter((a) => a !== "--update");
  if (unknown.length) throw new Error(`Unknown argument: ${unknown[0]}`);
  if (update && env.CI) {
    out(
      "Refusing to rewrite the managed kind baseline: CI is set. Capture it deliberately from a pre-D1 checkout.\n",
    );
    return 2;
  }
  const { engine, cleanup } = await buildEngine();
  try {
    const actual = await captureManaged(engine);
    if (update) {
      const [base, pack] = await splitByOrigin(actual, await managedInputs());
      await writeFile(managedFile, serialize(base));
      if (Object.keys(pack).length || existsSync(packManagedFile)) {
        await mkdir(packBaselineDir, { recursive: true });
        await writeFile(packManagedFile, serialize(pack));
      }
      out(
        `Wrote ${Object.keys(actual).length} entries to ${relative(root, managedFile)}.\n`,
      );
      return 0;
    }
    const lines = diffManaged(await readManaged(), actual);
    out(
      lines.length
        ? `${lines.join("\n")}\n`
        : `${Object.keys(actual).length} entries equal the pre-D1 engine.\n`,
    );
    return lines.length ? 1 : 0;
  } finally {
    await cleanup();
  }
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
