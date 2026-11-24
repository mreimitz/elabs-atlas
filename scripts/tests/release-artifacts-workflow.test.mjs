// DG-391 D2: the release-artifacts workflow stays disabled (a manual trigger only, every job
// `if: false`) and runs only the local release command (contract A7: "a workflow file only
// calls them"; acceptance 5: no step that exists only there). Parses the YAML; runs nothing.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const path = fileURLToPath(
  new URL("../../.github/workflows/release-artifacts.yml", import.meta.url),
);
const text = await readFile(path, "utf8");
const workflow = parse(text);
const jobs = Object.entries(workflow.jobs ?? {});

/**
 * Setup steps a fresh runner needs to stand where a release machine already stands: the
 * checkout, Node and pnpm, the pinned dependencies, and the registry sign-in. None of them
 * builds, smokes, checks, pushes or writes release output.
 */
const SETUP_ACTIONS = [
  "actions/checkout",
  "pnpm/action-setup",
  "actions/setup-node",
  "docker/login-action",
];
const SETUP_RUNS = ["pnpm install --frozen-lockfile"];

test("the only trigger is a manual workflow_dispatch", () => {
  assert.deepEqual(Object.keys(workflow), [
    "name",
    "on",
    "permissions",
    "jobs",
  ]);
  assert.equal(typeof workflow.on, "object");
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch), ["inputs"]);
  // A YAML 1.1 reader (GitHub's) reads the bare `on` key as true: the same single trigger.
  const legacy = parse(text, { version: "1.1" });
  assert.deepEqual(Object.keys(legacy.true ?? legacy.on), [
    "workflow_dispatch",
  ]);
});

test("every job is switched off with if: false", () => {
  assert.ok(jobs.length > 0, "the workflow has a job");
  for (const [name, job] of jobs) assert.equal(job.if, false, `${name}.if`);
});

test("the default token is read-only", () => {
  assert.deepEqual(workflow.permissions, { contents: "read" });
});

test("every step is setup or the local release command, and the release command runs", () => {
  for (const [name, job] of jobs) {
    let releases = 0;
    for (const step of job.steps ?? []) {
      if (step.uses !== undefined) {
        assert.equal(step.run, undefined, `${name}: a step both uses and runs`);
        const action = step.uses.split("@")[0];
        assert.ok(
          SETUP_ACTIONS.includes(action),
          `${name}: ${step.uses} is not a setup action`,
        );
        assert.match(
          step.uses,
          /@[0-9a-f]{40}$/,
          `${name}: ${step.uses} is pinned by commit SHA`,
        );
        continue;
      }
      const run = String(step.run ?? "").trim();
      assert.doesNotMatch(
        run,
        /[\n;&|`]|\$\(/,
        `${name}: one command per step`,
      );
      if (SETUP_RUNS.includes(run)) continue;
      assert.match(
        run,
        /^node scripts\/release\/release\.mjs /,
        `${name}: ${run} is not the local release command`,
      );
      // Inputs reach the command through env, never interpolated into the shell text.
      assert.doesNotMatch(run, /\$\{\{/, `${name}: expression in run text`);
      releases += 1;
    }
    assert.equal(releases, 1, `${name} runs release.mjs exactly once`);
  }
});

test("the registry token is a secret reference, never a value", () => {
  const login = jobs
    .flatMap(([, job]) => job.steps ?? [])
    .find((step) => String(step.uses ?? "").startsWith("docker/login-action@"));
  assert.ok(login, "a registry sign-in step");
  assert.equal(
    login.with.password,
    "${{ secrets.ATLAS_RELEASE_REGISTRY_TOKEN }}",
  );
  assert.doesNotMatch(text, /GITHUB_TOKEN|secrets\.GITHUB/);
});
