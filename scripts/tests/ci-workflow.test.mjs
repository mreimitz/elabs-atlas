// DG-61 — the CI workflow keeps every required gate, a read-only default token, and
// SHA-pinned third-party actions; the publish-only release-artifacts workflow pins its actions
// the same way. Parses .github/workflows/ci.yml and release-artifacts.yml; nothing is executed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const workflowPath = (name) =>
  fileURLToPath(new URL(`../../.github/workflows/${name}`, import.meta.url));
const path = workflowPath("ci.yml");
const workflow = parse(await readFile(path, "utf8"));
const jobs = workflow.jobs ?? {};

const runs = (job) =>
  (jobs[job]?.steps ?? []).map((step) => step.run).filter(Boolean);

const verifyGates = [
  "pnpm format:check",
  "pnpm lint:claude",
  "pnpm planning:check",
  "pnpm hooks:test",
  "pnpm check",
];

test("verify job runs every standalone gate", () => {
  assert.ok(jobs.verify, "job verify is missing");
  for (const gate of verifyGates) {
    assert.ok(
      runs("verify").some((run) => run.trim() === gate),
      `verify no longer runs ${gate}`,
    );
  }
});

test("compat corpus job runs", () => {
  assert.ok(
    runs("compat-corpus").some((run) => run.trim() === "pnpm compat:corpus"),
    "compat-corpus no longer runs pnpm compat:corpus",
  );
});

test("a job runs the PostgreSQL integration suites", () => {
  const hit = Object.entries(jobs).filter(([, job]) =>
    (job.steps ?? []).some((step) =>
      /node scripts\/test-managed-db\.mjs(\s|$)/.test(step.run ?? ""),
    ),
  );
  assert.ok(hit.length > 0, "no job runs scripts/test-managed-db.mjs");
  for (const [name, job] of hit) {
    assert.ok(
      !(job.steps ?? []).some((step) => step["continue-on-error"] === true) &&
        job["continue-on-error"] !== true,
      `${name} must not continue on error`,
    );
  }
});

test("managed-e2e job runs the hosted browser proof", () => {
  assert.ok(
    runs("managed-e2e").some((run) =>
      run.includes("scripts/tests/managed-e2e-browser.mjs"),
    ),
    "managed-e2e no longer runs managed-e2e-browser.mjs",
  );
});

test("the workflow token is read-only by default", () => {
  assert.deepEqual(workflow.permissions, { contents: "read" });
});

/** `[action, sha, version]` of every third-party action a workflow uses, after checking its pin. */
async function pinnedActions(name) {
  const text = await readFile(workflowPath(name), "utf8");
  const uses = [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)(.*)$/gm)];
  assert.ok(uses.length > 0, `no uses: lines found in ${name}`);
  const pinned = [];
  for (const [, ref, rest] of uses) {
    if (ref.startsWith("./") || ref.startsWith("docker://")) continue;
    assert.match(
      ref,
      /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/,
      `${name}: ${ref} is not pinned by a 40-character commit SHA`,
    );
    const version = rest.match(/#\s*(v\d+\.\d+\.\d+)/)?.[1];
    assert.ok(version, `${name}: ${ref} lacks a # vX.Y.Z comment`);
    const [action, sha] = ref.split("@");
    pinned.push([action, sha, version]);
  }
  return pinned;
}

for (const name of ["ci.yml", "release-artifacts.yml"]) {
  test(`every action in ${name} is pinned by full commit SHA`, async () => {
    await pinnedActions(name);
  });
}

test("an action both workflows use is pinned to the same commit in both", async () => {
  // The release runs what CI ran: one commit per action, never a drift between the two.
  const ci = new Map(
    (await pinnedActions("ci.yml")).map(([a, sha, v]) => [a, `${sha} ${v}`]),
  );
  for (const [action, sha, version] of await pinnedActions(
    "release-artifacts.yml",
  ))
    if (ci.has(action))
      assert.equal(
        `${sha} ${version}`,
        ci.get(action),
        `${action} differs between ci.yml and release-artifacts.yml`,
      );
});
