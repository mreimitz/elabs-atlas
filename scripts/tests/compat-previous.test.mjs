/**
 * DG-61: the rollback check of `pnpm compat:corpus --previous <git-ref>`. A previous version
 * that would lose, reword or redraw a saved document fails; one that only shows it as
 * unreadable (text kept) is listed, not failed. Uses stand-in previous versions; the real
 * build from git is exercised by running the command (docs/managed-compatibility.md).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "../compat-corpus.mjs";
import { previousReadFindings, runPrevious } from "../compat-previous.mjs";

const yamlText = "nodes: [a, b]\n";
const current = {
  file: "x.yaml",
  status: "valid",
  nodes: ["a", "b"],
  edges: [["a", "b"]],
};
const good = {
  yamlText,
  status: "valid",
  issues: [],
  spec: {
    nodes: [{ id: "a" }, { id: "b" }],
    edges: [{ source: "a", target: "b" }],
  },
};
const once = { originalText: yamlText, dryRun: true, text: yamlText };
const twice = { text: yamlText, changed: false };
const findings = (over = {}) =>
  previousReadFindings({
    yamlText,
    current,
    inspected: good,
    once,
    twice,
    ...over,
  });

test("a previous version that reads the document the same way passes", () => {
  assert.deepEqual(findings(), { failures: [], unreadable: false });
});

test("a previous version that loses, rewords or redraws a document fails", () => {
  assert.match(
    findings({ inspected: { ...good, yamlText: "nodes: [a]\n" } }).failures[0],
    /exact source text/,
  );
  assert.match(
    findings({
      inspected: {
        ...good,
        spec: { ...good.spec, nodes: [{ id: "a" }] },
      },
    }).failures[0],
    /other nodes/,
  );
  assert.match(
    findings({ inspected: { ...good, spec: { ...good.spec, edges: [] } } })
      .failures[0],
    /other edges/,
  );
  assert.match(
    findings({ once: { ...once, dryRun: false } }).failures[0],
    /not a dry run/,
  );
  assert.match(
    findings({ twice: { text: "other", changed: true } }).failures[0],
    /not idempotent/,
  );
  assert.match(
    findings({
      inspected: {
        ...good,
        status: "invalid",
        issues: [{ severity: "error", code: "unknown-key" }],
      },
    }).failures[0],
    /without a source location: unknown-key/,
  );
});

test("a document the previous version cannot read is listed, not failed", () => {
  const unread = findings({
    inspected: {
      yamlText,
      status: "invalid",
      issues: [{ severity: "error", code: "newer-dialect", range: [0, 1] }],
      spec: null,
    },
  });
  assert.deepEqual(unread, { failures: [], unreadable: true });
  // A document this version refuses too is no news about the previous one.
  assert.deepEqual(
    findings({
      current: { ...current, status: "invalid" },
      inspected: { ...good, status: "invalid", spec: null },
    }),
    { failures: [], unreadable: false },
  );
});

test("--previous takes a ref and refuses --engine and --update", () => {
  assert.equal(parseArgs(["--previous", "abc123"]).previous, "abc123");
  assert.throws(() => parseArgs(["--previous"]), /needs a value/);
  assert.throws(
    () => parseArgs(["--previous", "abc", "--engine", "e.mjs"]),
    /cannot be combined/,
  );
  assert.throws(
    () => parseArgs(["--previous", "abc", "--update"]),
    /cannot be combined/,
  );
});

const work = await mkdtemp(join(tmpdir(), "atlas-compat-previous-test-"));
after(() => rm(work, { recursive: true, force: true }));

/** A stand-in previous version: its own engine and adapter files, as a build leaves them. */
async function previousVersion(name, adapterSource) {
  const dir = join(work, name);
  await mkdir(join(dir, ".managed"), { recursive: true });
  await mkdir(join(dir, "server/managed"), { recursive: true });
  await writeFile(
    join(dir, ".managed/content-engine.mjs"),
    "export const name = 'stand-in';\n",
  );
  await writeFile(
    join(dir, "server/managed/content-compatibility.mjs"),
    adapterSource,
  );
  return dir;
}

test("the previous version's own adapter is used, and a throw fails that document", async () => {
  const dir = await previousVersion(
    "throws-on-b",
    `export function createContentCompatibility({ loadEngine }) {
  if (loadEngine().name !== "stand-in") throw new Error("wrong engine");
  return {
    async inspectContent({ yamlText }) {
      if (yamlText.includes("b")) throw new Error("cannot read b");
      return { yamlText, status: "valid", issues: [], spec: { nodes: [{ id: "a" }], edges: [] } };
    },
    async previewUpgrade(text) {
      return { originalText: text, dryRun: true, text, changed: false };
    },
  };
}
`,
  );
  const files = { "a.yaml": "a\n", "b.yaml": "b\n" };
  const { ok, results } = await runPrevious({
    dir,
    corpus: {
      cases: [
        { file: "a.yaml", status: "valid", nodes: ["a"], edges: [] },
        { file: "b.yaml", status: "valid", nodes: ["b"], edges: [] },
      ],
    },
    read: async (name) => files[name],
    dependencies: [],
  });
  assert.equal(ok, false);
  assert.deepEqual(
    results.map((r) => [r.file, r.ok]),
    [
      ["a.yaml", true],
      ["b.yaml", false],
    ],
  );
  assert.match(results[1].failures[0], /previous version threw: cannot read b/);
});
