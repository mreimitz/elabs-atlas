#!/usr/bin/env node
// Frozen-corpus compatibility runner (DG-60). Read-only unless --update (refused when CI is set).
// DG-61: --previous <git-ref> reads the current corpus with that commit's own adapter and engine.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createContentCompatibility,
  hashContent,
} from "../server/managed/content-compatibility.mjs";

const defaultCorpus = fileURLToPath(
  new URL("./fixtures/managed-compatibility/", import.meta.url),
);

const dependencyDefinitions = (read) =>
  [
    {
      kind: "diagram",
      reference: "ws/components/Service.yml",
      documentId: "service",
      revisionId: "s1",
      file: "service.yaml",
    },
    {
      kind: "diagram",
      reference: "ws/components/Storage",
      documentId: "storage",
      revisionId: "s2",
      file: "storage.yaml",
    },
    {
      kind: "catalog",
      reference: "catalog/aws/rds",
      documentId: "rds",
      revisionId: "c1",
      catalogEntry: {
        name: "aws/rds",
        vendor: "aws",
        label: "Pinned RDS",
        icon: "aws/rds",
        kind: "datastore",
      },
    },
  ].map(async ({ file, ...d }) =>
    file ? { ...d, yamlText: await read(file) } : d,
  );

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Run every corpus case against `engine`; returns { ok, results[] }. Never writes. */
export async function runCorpus({ engine, corpusDir = defaultCorpus }) {
  const read = (name) => readFile(join(corpusDir, name), "utf8");
  const corpus = JSON.parse(await read("corpus.json"));
  const adapter = createContentCompatibility({ loadEngine: () => engine });
  const dependencies = await Promise.all(dependencyDefinitions(read));
  const results = [];
  const add = (name, failures) =>
    results.push({ file: name, ok: failures.length === 0, failures });

  const depFailures = [];
  for (const [name, expected] of Object.entries(
    corpus.dependencyContentHashes ?? {},
  )) {
    const actual = hashContent(await read(name));
    if (actual !== expected)
      depFailures.push(
        `${name}: fixture bytes changed (hash ${actual}, frozen ${expected}); fixtures are frozen, add a new fixture instead`,
      );
  }
  add("(dependency snapshots)", depFailures);

  for (const expected of corpus.cases) {
    const failures = [];
    const check = (label, actual, frozen) => {
      if (!same(actual, frozen))
        failures.push(
          `${label}: expected ${JSON.stringify(frozen)}, got ${JSON.stringify(actual)}`,
        );
    };
    try {
      const yamlText = await read(expected.file);
      check("fixture bytes hash", hashContent(yamlText), expected.contentHash);
      const result = await adapter.inspectContent({
        yamlText,
        dependencies: expected.dependencies ? dependencies : [],
      });
      check(
        "source preservation (yamlText)",
        result.yamlText === yamlText,
        true,
      );
      check("contentHash", result.contentHash, expected.contentHash);
      check("status", result.status, expected.status);
      check("dialectVersion", result.dialectVersion, expected.dialectVersion);
      check("canPublish", result.canPublish, expected.status === "valid");
      check(
        "nodes",
        result.spec?.nodes.map((n) => n.id) ?? null,
        expected.nodes,
      );
      check(
        "edges",
        result.spec?.edges.map((e) => [e.source, e.target]) ?? null,
        expected.edges,
      );
      check(
        "diagnostic codes",
        result.issues.map((i) => i.code),
        expected.issueCodes,
      );
      const unlocated = result.issues
        .filter((i) => i.severity === "error" && !i.range)
        .map((i) => i.code);
      check("error diagnostics without source offsets", unlocated, []);

      const once = await adapter.previewUpgrade(yamlText);
      check(
        "upgrade keeps original text",
        once.originalText === yamlText && once.dryRun === true,
        true,
      );
      const twice = await adapter.previewUpgrade(once.text);
      check(
        "upgrade idempotence (upgrade(upgrade(x)) == upgrade(x))",
        twice.text === once.text,
        true,
      );
      check("second upgrade reports no change", twice.changed, false);
      if (expected.status !== "valid" || expected.dialectVersion === "1")
        check(
          "current/invalid content is not rewritten",
          once.text === yamlText,
          true,
        );
      check(
        "fixture unchanged after run",
        hashContent(await read(expected.file)),
        expected.contentHash,
      );
    } catch (error) {
      failures.push(`engine threw: ${error?.message ?? error}`);
    }
    add(expected.file, failures);
  }
  return { ok: results.every((r) => r.ok), results };
}

async function loadEngine(enginePath) {
  if (enginePath) return import(pathToFileURL(resolve(enginePath)).href);
  const { buildManagedEngine } = await import("./build-managed-engine.mjs");
  const dir = await mkdtemp(join(tmpdir(), "atlas-compat-corpus-"));
  await buildManagedEngine({ outDir: dir });
  const engine = await import(
    pathToFileURL(join(dir, "content-engine.mjs")).href
  );
  return {
    ...engine,
    __cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/** Pure argument parser, exported for tests. */
export function parseArgs(argv) {
  const options = {
    json: false,
    update: false,
    engine: null,
    previous: null,
    corpus: defaultCorpus,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--update") options.update = true;
    else if (arg === "--engine" || arg === "--corpus" || arg === "--previous") {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} needs a value`);
      if (arg === "--engine") options.engine = value;
      else if (arg === "--previous") options.previous = value;
      else options.corpus = resolve(value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.previous && (options.engine || options.update))
    throw new Error("--previous cannot be combined with --engine or --update");
  return options;
}

export async function main(
  argv,
  env = process.env,
  out = (s) => process.stdout.write(s),
) {
  const options = parseArgs(argv);
  if (options.update && env.CI) {
    out(
      "Refusing --update: CI is set. Frozen corpus expectations must be updated deliberately on a developer machine.\n",
    );
    return 2;
  }
  if (options.previous) return mainPrevious(options, out);
  const engine = await loadEngine(options.engine);
  try {
    if (options.update) {
      const corpusFile = join(options.corpus, "corpus.json");
      const corpus = JSON.parse(await readFile(corpusFile, "utf8"));
      const adapter = createContentCompatibility({ loadEngine: () => engine });
      const deps = await Promise.all(
        dependencyDefinitions((n) => readFile(join(options.corpus, n), "utf8")),
      );
      for (const c of corpus.cases) {
        const r = await adapter.inspectContent({
          yamlText: await readFile(join(options.corpus, c.file), "utf8"),
          dependencies: c.dependencies ? deps : [],
        });
        Object.assign(c, {
          status: r.status,
          dialectVersion: r.dialectVersion,
          contentHash: r.contentHash,
          nodes: r.spec?.nodes.map((n) => n.id) ?? null,
          edges: r.spec?.edges.map((e) => [e.source, e.target]) ?? null,
          issueCodes: r.issues.map((i) => i.code),
        });
      }
      await writeFile(corpusFile, `${JSON.stringify(corpus, null, 2)}\n`);
      out(`Updated ${corpusFile}. Review the diff before committing.\n`);
      return 0;
    }
    const { ok, results } = await runCorpus({
      engine,
      corpusDir: options.corpus,
    });
    const label = options.engine ?? "current source";
    if (options.json) {
      out(
        `${JSON.stringify(
          {
            ok,
            engine: label,
            total: results.length,
            failed: results.filter((r) => !r.ok).length,
            results,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      for (const r of results) {
        out(`${r.ok ? "PASS" : "FAIL"} ${r.file}\n`);
        for (const f of r.failures) out(`     - ${f}\n`);
      }
      out(
        `\n${ok ? "Corpus compatible" : "COMPATIBILITY REGRESSION"}: ${results.filter((r) => r.ok).length}/${results.length} passed (engine: ${label})\n`,
      );
      if (!ok)
        out(
          "A frozen expectation differs from the engine. Fix the engine, or for an intentional dialect change follow docs/managed-compatibility.md before updating the corpus.\n",
        );
    }
    return ok ? 0 : 1;
  } finally {
    await engine.__cleanup?.();
  }
}

/**
 * DG-61 `--previous <git-ref>`: can that version read everything the current corpus froze?
 * Exit 1 when it would lose or change a saved document after a rollback; documents it would
 * only show as unreadable (text kept) are listed and do not fail the run.
 */
async function mainPrevious(options, out) {
  const { buildPrevious, readCorpus, runPrevious } =
    await import("./compat-previous.mjs");
  const built = await buildPrevious(options.previous, {
    log: (line) => process.stderr.write(`${line}\n`),
  });
  try {
    const read = (name) => readFile(join(options.corpus, name), "utf8");
    const { ok, results } = await runPrevious({
      dir: built.dir,
      corpus: await readCorpus(options.corpus),
      read,
      dependencies: await Promise.all(dependencyDefinitions(read)),
    });
    const unreadable = results.filter((r) => r.unreadable).map((r) => r.file);
    const label = `${options.previous} (${built.sha.slice(0, 8)})`;
    if (options.json) {
      out(
        `${JSON.stringify(
          {
            ok,
            previous: label,
            total: results.length,
            failed: results.filter((r) => !r.ok).length,
            unreadable,
            results,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      for (const r of results) {
        out(
          `${r.ok ? "PASS" : "FAIL"} ${r.file}${r.unreadable ? " (previous version shows it as unreadable, text kept)" : ""}\n`,
        );
        for (const f of r.failures) out(`     - ${f}\n`);
      }
      out(
        `\n${ok ? "Previous version reads the corpus safely" : "ROLLBACK REGRESSION"}: ${results.filter((r) => r.ok).length}/${results.length} passed, ${unreadable.length} shown as unreadable (previous: ${label})\n`,
      );
    }
    return ok ? 0 : 1;
  } finally {
    await built.cleanup();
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
