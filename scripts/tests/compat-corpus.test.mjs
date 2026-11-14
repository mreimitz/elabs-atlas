import assert from "node:assert/strict";
import { after, test } from "node:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { main, parseArgs, runCorpus } from "../compat-corpus.mjs";

const corpusDir = fileURLToPath(
  new URL("../fixtures/managed-compatibility/", import.meta.url),
);
const work = await mkdtemp(join(tmpdir(), "atlas-compat-corpus-test-"));
after(() => rm(work, { recursive: true, force: true }));
await buildManagedEngine({ outDir: work });
const engine = await import(
  pathToFileURL(join(work, "content-engine.mjs")).href
);

const copyCorpus = async (name) => {
  const dir = join(work, name);
  await cp(corpusDir, dir, { recursive: true });
  return dir;
};

test("passes on the real frozen corpus", async () => {
  const { ok, results } = await runCorpus({ engine });
  assert.deepEqual(
    results.filter((r) => !r.ok),
    [],
  );
  assert.ok(ok);
  assert.ok(results.length >= 9);
});

test("detects an injected expectation regression with actionable detail", async () => {
  const dir = await copyCorpus("tampered-expectation");
  const corpus = JSON.parse(await readFile(join(dir, "corpus.json"), "utf8"));
  corpus.cases[0].nodes = ["reader", "not-a-node"];
  corpus.cases[1].issueCodes = [];
  await writeFile(join(dir, "corpus.json"), JSON.stringify(corpus));
  const { ok, results } = await runCorpus({ engine, corpusDir: dir });
  assert.equal(ok, false);
  const failed = results.filter((r) => !r.ok);
  assert.deepEqual(
    failed.map((r) => r.file),
    [corpus.cases[0].file, corpus.cases[1].file],
  );
  assert.match(failed[0].failures.join("\n"), /nodes: expected/);
  assert.match(failed[1].failures.join("\n"), /diagnostic codes: expected/);
});

test("detects a broken engine (upgrade not idempotent, source not preserved)", async () => {
  const broken = {
    ...engine,
    upgradeText: (text) => {
      const r = engine.upgradeText(text);
      return { ...r, text: `${r.text}#`, changed: true };
    },
  };
  const { ok, results } = await runCorpus({ engine: broken });
  assert.equal(ok, false);
  assert.match(
    results.flatMap((r) => r.failures).join("\n"),
    /upgrade idempotence/,
  );
});

test("detects drifted frozen fixture bytes", async () => {
  const dir = await copyCorpus("tampered-fixture");
  await writeFile(join(dir, "current.yaml"), "# drift\n", { flag: "a" });
  const { ok, results } = await runCorpus({ engine, corpusDir: dir });
  assert.equal(ok, false);
  assert.match(
    results.find((r) => r.file === "current.yaml").failures[0],
    /fixture bytes hash/,
  );
});

test("refuses --update when CI is set and writes nothing", async () => {
  const before = await readFile(join(corpusDir, "corpus.json"), "utf8");
  let output = "";
  const code = await main(["--update"], { CI: "true" }, (s) => (output += s));
  assert.equal(code, 2);
  assert.match(output, /Refusing --update/);
  assert.equal(await readFile(join(corpusDir, "corpus.json"), "utf8"), before);
});

test("argument parsing rejects unknown and incomplete options", () => {
  assert.throws(() => parseArgs(["--nope"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--engine"]), /needs a value/);
  assert.equal(parseArgs(["--json"]).json, true);
});
