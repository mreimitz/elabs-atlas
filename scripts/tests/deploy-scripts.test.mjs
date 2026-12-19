import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const stub = fileURLToPath(
  new URL("./helpers/azure-cli-stub.mjs", import.meta.url),
);
const hasTools = ["bash", "jq"].every(
  (tool) => spawnSync("sh", ["-c", `command -v ${tool}`]).status === 0,
);

// --- Shell scripts against the az/curl stand-in -----------------------------

function harness(initial) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-deploy-"));
  for (const tool of ["az", "curl"]) {
    const path = join(dir, tool);
    writeFileSync(
      path,
      `#!/bin/sh\nexec "${process.execPath}" "${stub}" ${tool} "$@"\n`,
    );
    chmodSync(path, 0o755);
  }
  const statePath = join(dir, "state.json");
  writeFileSync(
    statePath,
    JSON.stringify({
      app: "atlas",
      calls: [],
      jobs: {},
      newRevision: {},
      ...initial,
    }),
  );
  const tmp = join(dir, "tmp");
  mkdirSync(tmp);
  return {
    dir,
    tmp,
    state: () => JSON.parse(readFileSync(statePath, "utf8")),
    run(script, args = [], env = {}, input = "") {
      const output = join(dir, "github-output");
      writeFileSync(output, "");
      const result = spawnSync(
        "bash",
        [join(root, "scripts/deploy", script), ...args],
        {
          encoding: "utf8",
          input,
          // A hung script fails its test instead of the whole run.
          timeout: 120_000,
          killSignal: "SIGKILL",
          env: {
            TMPDIR: tmp,
            PATH: `${dir}:${process.env.PATH}`,
            AZ_STUB_STATE: statePath,
            GITHUB_OUTPUT: output,
            ATLAS_RESOURCE_GROUP: "rg-atlas",
            ATLAS_CONTAINER_APP: "atlas",
            POLL_SECONDS: "0",
            ATLAS_POLL_SECONDS: "0",
            ...env,
          },
        },
      );
      const outputs = Object.fromEntries(
        readFileSync(output, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => line.split(/=(.*)/s).slice(0, 2)),
      );
      return { ...result, outputs };
    },
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const production = (extra = {}) => ({
  latest: "atlas--v1-0-0-r1-1",
  traffic: [{ latestRevision: true, weight: 100 }],
  revisions: {
    "atlas--v0-9-0-r1-1": {
      active: true,
      image: "img@sha256:09",
      version: "0.9.0",
    },
    "atlas--v1-0-0-r1-1": {
      active: true,
      image: "img@sha256:10",
      version: "1.0.0",
    },
  },
  ...extra,
});
// Readiness in the stand-in is driven by poll counts (readyAfter), never by
// time, so the wait deadline is set far beyond what a correct run needs under
// any load; the deadline itself is tested with a revision that never gets
// ready and a 1 s deadline. A script that never stops polling is ended by
// the harness's own 120 s limit.
const release = {
  IMAGE: "cr.example/atlas@sha256:11",
  RELEASE_VERSION: "1.1.0",
  RELEASE_COMMIT: "a".repeat(40),
  REVISION_SUFFIX: "v1-1-0-r7-1",
  READY_TIMEOUT_SECONDS: "100",
  POST_CHECK_ATTEMPTS: "2",
};
const azCalls = (state) =>
  state.calls
    .filter(([tool]) => tool === "az")
    .map((call) => call.slice(1).join(" "));

test(
  "current-release.sh reports the version serving production",
  { skip: !hasTools },
  () => {
    const h = harness(production());
    try {
      const result = h.run("current-release.sh");
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), "1.0.0");
      assert.deepEqual(result.outputs, {
        serving_revision: "atlas--v1-0-0-r1-1",
        serving_version: "1.0.0",
        serving_commit: "",
        rollback_revision: "atlas--v0-9-0-r1-1",
        rollback_version: "0.9.0",
        rollback_commit: "",
      });
    } finally {
      h.close();
    }
    const split = harness(
      production({
        traffic: [
          { revisionName: "atlas--v0-9-0-r1-1", weight: 50 },
          { revisionName: "atlas--v1-0-0-r1-1", weight: 50 },
        ],
      }),
    );
    try {
      const result = split.run("current-release.sh");
      assert.equal(result.status, 1);
      assert.match(result.stderr, /not on exactly one revision/);
    } finally {
      split.close();
    }
  },
);

test(
  "current-release.sh names the serving and the last good release with versions and commits; an acr-run stand-in shows as not recorded (DG-81)",
  { skip: !hasTools },
  () => {
    const sha = "c".repeat(40);
    const h = harness({
      latest: "atlas--v1-2-0-r9-1",
      traffic: [{ latestRevision: true, weight: 100 }],
      revisions: {
        // Deactivated by an earlier rollout: never a rollback target.
        "atlas--v1-0-0-r1-1": {
          active: false,
          image: "img@sha256:10",
          version: "1.0.0",
          commit: "a".repeat(40),
          createdTime: "2026-11-01T10:00:00Z",
        },
        // Two active revisions besides the serving one: the newer wins.
        "atlas--v1-1-0-r5-1": {
          active: true,
          image: "img@sha256:11",
          version: "1.1.0",
          commit: sha,
          createdTime: "2026-11-20T10:00:00Z",
        },
        "atlas--v1-0-5-r3-1": {
          active: true,
          image: "img@sha256:105",
          version: "1.0.5",
          commit: "b".repeat(40),
          createdTime: "2026-11-10T10:00:00Z",
        },
        "atlas--v1-2-0-r9-1": {
          active: true,
          image: "img@sha256:12",
          version: "1.2.0",
          commit: "acr-run-ca1f",
          createdTime: "2026-11-29T10:00:00Z",
        },
      },
    });
    try {
      const result = h.run("current-release.sh");
      assert.equal(result.status, 0, result.stderr);
      // The release steps read stdout as the deployed version: nothing else.
      assert.equal(result.stdout, "1.2.0\n");
      assert.deepEqual(result.outputs, {
        serving_revision: "atlas--v1-2-0-r9-1",
        serving_version: "1.2.0",
        serving_commit: "",
        rollback_revision: "atlas--v1-1-0-r5-1",
        rollback_version: "1.1.0",
        rollback_commit: sha,
      });
      assert.match(
        result.stderr,
        /served by atlas--v1-2-0-r9-1 \(release 1\.2\.0, commit not recorded\)/,
      );
      assert.match(
        result.stderr,
        new RegExp(
          `roll back to is atlas--v1-1-0-r5-1 \\(release 1\\.1\\.0, ${sha}\\)`,
        ),
      );
      assert.doesNotMatch(result.stderr, /acr-run-/);
    } finally {
      h.close();
    }
    // A first release: nothing else is active, so nothing to roll back to.
    const alone = harness({
      latest: "atlas--v1-0-0-r1-1",
      traffic: [{ latestRevision: true, weight: 100 }],
      revisions: {
        "atlas--v1-0-0-r1-1": {
          active: true,
          image: "img@sha256:10",
          version: "1.0.0",
          commit: sha,
        },
      },
    });
    try {
      const result = alone.run("current-release.sh");
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "1.0.0\n");
      assert.equal(result.outputs.serving_commit, sha);
      assert.equal(result.outputs.rollback_revision, "");
      assert.match(result.stderr, /no release to roll back to/);
    } finally {
      alone.close();
    }
  },
);

test(
  "rollout: pin, create with no traffic, wait, check, switch, keep the previous",
  { skip: !hasTools },
  () => {
    const h = harness(production({ newRevision: { readyAfter: 2 } }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 0, result.stderr);
      const state = h.state();
      assert.deepEqual(state.traffic, [
        { revisionName: "atlas--v1-1-0-r7-1", weight: 100 },
        { revisionName: "atlas--v1-0-0-r1-1", weight: 0 },
      ]);
      assert.deepEqual(
        Object.fromEntries(
          Object.entries(state.revisions).map(([n, r]) => [n, r.active]),
        ),
        {
          "atlas--v0-9-0-r1-1": false,
          "atlas--v1-0-0-r1-1": true,
          "atlas--v1-1-0-r7-1": true,
        },
      );
      const created = state.revisions["atlas--v1-1-0-r7-1"];
      assert.equal(created.image, release.IMAGE);
      assert.equal(created.commit, release.RELEASE_COMMIT);
      // Readiness was polled until it answered 200 (two refusals, then 200),
      // on the revision's own FQDN, then checked again before and after the
      // switch.
      assert.equal(created.readinessPolls, 5);
      const calls = azCalls(state);
      const pin = calls.indexOf(
        "containerapp ingress traffic set --name atlas --resource-group rg-atlas --revision-weight atlas--v1-0-0-r1-1=100 --output none",
      );
      const update = calls.findIndex((c) =>
        c.startsWith("containerapp update"),
      );
      const switched = calls.indexOf(
        "containerapp ingress traffic set --name atlas --resource-group rg-atlas --revision-weight atlas--v1-1-0-r7-1=100 atlas--v1-0-0-r1-1=0 --output none",
      );
      assert.ok(
        pin >= 0 && pin < update && update < switched,
        calls.join("\n"),
      );
      const urls = state.calls
        .filter(([tool]) => tool === "curl")
        .map((c) => c.at(-1));
      const firstMain = urls.findIndex((u) =>
        u.startsWith("https://atlas.example"),
      );
      assert.ok(
        urls
          .slice(0, firstMain)
          .every((u) => u.startsWith("https://atlas--v1-1-0-r7-1.")),
        "every check before the switch targets the new revision",
      );
      assert.ok(urls.some((u) => u.endsWith("/api/session")));
      assert.ok(urls.some((u) => u.endsWith("/mcp")));
      assert.deepEqual(result.outputs, {
        new_revision: "atlas--v1-1-0-r7-1",
        previous_revision: "atlas--v1-0-0-r1-1",
      });
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: a revision that never gets ready never receives traffic",
  { skip: !hasTools },
  () => {
    const h = harness(production({ newRevision: { ready: false } }));
    try {
      const result = h.run("rollout.sh", [], {
        ...release,
        READY_TIMEOUT_SECONDS: "1",
      });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /not ready within/);
      const state = h.state();
      assert.deepEqual(state.traffic, [
        { revisionName: "atlas--v1-0-0-r1-1", weight: 100 },
      ]);
      assert.equal(state.revisions["atlas--v1-1-0-r7-1"].active, false);
      assert.ok(
        !azCalls(state).some((c) => c.includes("atlas--v1-1-0-r7-1=100")),
      );
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: a ready revision failing its checks is not switched to",
  { skip: !hasTools },
  () => {
    const h = harness(production({ newRevision: { mcpStatus: 503 } }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /failed its checks/);
      assert.match(result.stderr, /\/mcp answered 503, expected 401/);
      assert.deepEqual(h.state().traffic, [
        { revisionName: "atlas--v1-0-0-r1-1", weight: 100 },
      ]);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: hosted MCP switched off is accepted when /mcp answers 503",
  { skip: !hasTools },
  () => {
    const h = harness(production({ newRevision: { mcp: "disabled" } }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(
        azCalls(h.state()).some((c) =>
          c.includes("--revision-weight atlas--v1-1-0-r7-1=100"),
        ),
      );
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: a readiness answer without the hosted MCP state is not switched to",
  { skip: !hasTools },
  () => {
    const h = harness(production({ newRevision: { mcp: null } }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /reported no hosted MCP state/);
      assert.deepEqual(h.state().traffic, [
        { revisionName: "atlas--v1-0-0-r1-1", weight: 100 },
      ]);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: failed post-switch checks switch traffic back",
  { skip: !hasTools },
  () => {
    const h = harness(production({ appBroken: true }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /traffic is back on atlas--v1-0-0-r1-1/);
      const state = h.state();
      assert.deepEqual(state.traffic, [
        { revisionName: "atlas--v1-0-0-r1-1", weight: 100 },
        { revisionName: "atlas--v1-1-0-r7-1", weight: 0 },
      ]);
      // Nothing was deactivated on the failed path.
      assert.equal(state.revisions["atlas--v0-9-0-r1-1"].active, true);
      // DG-531: the previous revision was asked first, on its own FQDN, and
      // answered ready, so the app stays in service.
      assert.ok(state.revisions["atlas--v1-0-0-r1-1"].readinessPolls >= 1);
      assert.equal(state.ingressDisabled, undefined);
    } finally {
      h.close();
    }
  },
);

// DG-531: after a migration the previous release cannot read, its readiness
// never answers 200 (DG-457), so the rollout must not route traffic to it.
const migratedPast = (extra = {}) =>
  production({
    revisions: {
      "atlas--v0-9-0-r1-1": {
        active: true,
        image: "img@sha256:09",
        version: "0.9.0",
      },
      "atlas--v1-0-0-r1-1": {
        active: true,
        image: "img@sha256:10",
        version: "1.0.0",
        ready: false,
      },
    },
    ...extra,
  });

test(
  "rollout: failed post-switch checks take the app out of service when the previous release is not ready on the database",
  { skip: !hasTools },
  () => {
    const h = harness(migratedPast({ appBroken: true }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.match(
        result.stderr,
        /Post-switch checks of atlas--v1-1-0-r7-1 failed/,
      );
      assert.match(
        result.stderr,
        /atlas--v1-0-0-r1-1 is not ready on this database/,
      );
      assert.match(result.stderr, /The app is out of service/);
      assert.match(
        result.stderr,
        /Recovery: restore the backup taken before the migration to a new database server/,
      );
      assert.doesNotMatch(result.stderr, /traffic is back on/);
      const state = h.state();
      assert.equal(state.ingressDisabled, true);
      // Traffic never went back to the release that cannot read the schema.
      assert.deepEqual(state.traffic, [
        { revisionName: "atlas--v1-1-0-r7-1", weight: 100 },
        { revisionName: "atlas--v1-0-0-r1-1", weight: 0 },
      ]);
      assert.ok(
        !azCalls(state).some((c) =>
          c.includes(
            "--revision-weight atlas--v1-0-0-r1-1=100 atlas--v1-1-0-r7-1=0",
          ),
        ),
      );
      // Its readiness was asked on its own FQDN, POST_CHECK_ATTEMPTS times.
      assert.equal(state.revisions["atlas--v1-0-0-r1-1"].readinessPolls, 2);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: an unexpected CLI failure after the switch takes the app out of service when the previous release is not ready",
  { skip: !hasTools },
  () => {
    // containerapp show answers three times (the ingress, the serving
    // revision, the weight check), then fails after the switch.
    const h = harness(migratedPast({ failAppShowAfter: 3 }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Unexpected failure after the switch/);
      assert.match(result.stderr, /The app is out of service/);
      const state = h.state();
      assert.equal(state.ingressDisabled, true);
      assert.deepEqual(state.traffic, [
        { revisionName: "atlas--v1-1-0-r7-1", weight: 100 },
        { revisionName: "atlas--v1-0-0-r1-1", weight: 0 },
      ]);
    } finally {
      h.close();
    }
  },
);

// DG-531: an app fenced for a migration: its ingress disabled and every
// revision deactivated (docs/managed-deployment.md, "Fencing the writers").
const fenced = (extra = {}) =>
  production({
    ingressDisabled: true,
    revisions: {
      "atlas--v0-9-0-r1-1": {
        active: false,
        image: "img@sha256:09",
        version: "0.9.0",
      },
      "atlas--v1-0-0-r1-1": {
        active: false,
        image: "img@sha256:10",
        version: "1.0.0",
      },
    },
    ...extra,
  });
const callIndex = (state, pattern) =>
  state.calls.findIndex((c) => pattern.test(c.join(" ")));

test(
  "rollout: a fenced app is reopened only after no revision runs a replica, and before any probe",
  { skip: !hasTools },
  () => {
    const h = harness(fenced());
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stderr, /the app is fenced/);
      const state = h.state();
      assert.equal(state.ingressDisabled, false);
      assert.deepEqual(state.ingressEnabled, {
        type: "external",
        targetPort: "8080",
        transport: "http",
      });
      // Every revision's replicas were counted, all before the ingress was
      // enabled, and the ingress was enabled before the first probe.
      const counted = state.calls
        .filter((c) => c.join(" ").includes("containerapp replica list"))
        .map((c) => c[c.indexOf("--revision") + 1]);
      assert.deepEqual(counted.sort(), [
        "atlas--v0-9-0-r1-1",
        "atlas--v1-0-0-r1-1",
      ]);
      const enable = callIndex(state, /^az containerapp ingress enable /);
      const lastCount = state.calls.findLastIndex((c) =>
        c.join(" ").includes("containerapp replica list"),
      );
      const firstProbe = state.calls.findIndex((c) => c[0] === "curl");
      assert.ok(lastCount < enable && enable < firstProbe);
      assert.ok(enable < callIndex(state, /^az containerapp update /));
      // The previous release stayed inactive; the new one serves.
      assert.equal(state.revisions["atlas--v1-0-0-r1-1"].active, false);
      assert.deepEqual(state.traffic, [
        { revisionName: "atlas--v1-1-0-r7-1", weight: 100 },
        { revisionName: "atlas--v1-0-0-r1-1", weight: 0 },
      ]);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: a fenced app with a revision still running a replica stays fenced",
  { skip: !hasTools },
  () => {
    const h = harness(
      fenced({
        revisions: {
          "atlas--v0-9-0-r1-1": {
            active: false,
            image: "img@sha256:09",
            version: "0.9.0",
          },
          "atlas--v1-0-0-r1-1": {
            active: true,
            image: "img@sha256:10",
            version: "1.0.0",
          },
        },
      }),
    );
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.match(
        result.stderr,
        /The fence is incomplete: atlas--v1-0-0-r1-1 runs 1 replica\(s\)/,
      );
      const state = h.state();
      assert.equal(state.ingressDisabled, true);
      assert.equal(callIndex(state, /^az containerapp ingress enable /), -1);
      assert.equal(callIndex(state, /^az containerapp update /), -1);
      assert.equal(
        callIndex(state, /^az containerapp ingress traffic set /),
        -1,
      );
      assert.ok(!state.calls.some((c) => c[0] === "curl"));
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: a reopened app whose new revision fails before the switch is fenced again",
  { skip: !hasTools },
  () => {
    const h = harness(
      fenced({
        newRevision: { ready: false, provisioningState: "Failed" },
      }),
    );
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /failed to provision/);
      assert.match(result.stderr, /reopened the fenced app and did not finish/);
      assert.match(result.stderr, /The app is out of service/);
      const state = h.state();
      assert.equal(state.ingressDisabled, true);
      assert.equal(state.revisions["atlas--v1-1-0-r7-1"].active, false);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: a reopened app whose post-switch checks fail goes out of service once",
  { skip: !hasTools },
  () => {
    const h = harness(fenced({ appBroken: true }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      // The inactive previous release never answers ready, so traffic
      // stays off it and the way back fences the app; the exit does not
      // disable the ingress a second time.
      assert.match(
        result.stderr,
        /atlas--v1-0-0-r1-1 is not ready on this database/,
      );
      assert.doesNotMatch(result.stderr, /did not finish/);
      const state = h.state();
      assert.equal(state.ingressDisabled, true);
      assert.equal(
        state.calls.filter((c) =>
          c.join(" ").startsWith("az containerapp ingress disable"),
        ).length,
        1,
      );
      assert.deepEqual(state.traffic, [
        { revisionName: "atlas--v1-1-0-r7-1", weight: 100 },
        { revisionName: "atlas--v1-0-0-r1-1", weight: 0 },
      ]);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: when the ingress cannot be disabled the operator is told to do it by hand",
  { skip: !hasTools },
  () => {
    const h = harness(
      migratedPast({ appBroken: true, failIngressDisable: true }),
    );
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.match(
        result.stderr,
        /Could not disable the ingress of atlas; disable it by hand/,
      );
      assert.match(result.stderr, /Recovery:/);
      assert.deepEqual(h.state().traffic, [
        { revisionName: "atlas--v1-1-0-r7-1", weight: 100 },
        { revisionName: "atlas--v1-0-0-r1-1", weight: 0 },
      ]);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: an unexpected CLI failure after the switch returns traffic",
  { skip: !hasTools },
  () => {
    // containerapp show answers three times (the ingress, the serving
    // revision, the weight check), then fails.
    const h = harness(production({ failAppShowAfter: 3 }));
    try {
      const result = h.run("rollout.sh", [], release);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Unexpected failure after the switch/);
      assert.deepEqual(h.state().traffic, [
        { revisionName: "atlas--v1-0-0-r1-1", weight: 100 },
        { revisionName: "atlas--v1-1-0-r7-1", weight: 0 },
      ]);
    } finally {
      h.close();
    }
  },
);

test(
  "rollout: split traffic is refused before anything changes",
  { skip: !hasTools },
  () => {
    const h = harness(
      production({
        traffic: [
          { revisionName: "atlas--v0-9-0-r1-1", weight: 10 },
          { revisionName: "atlas--v1-0-0-r1-1", weight: 90 },
        ],
      }),
    );
    try {
      const result = h.run("rollout.sh", [], release);
      assert.equal(result.status, 1);
      assert.ok(
        !azCalls(h.state()).some(
          (c) => c.includes("traffic set") || c.includes("update"),
        ),
      );
    } finally {
      h.close();
    }
  },
);

test(
  "job.sh: run with a new image waits for success; failure restores the image",
  { skip: !hasTools },
  () => {
    const h = harness({
      jobs: {
        "atlas-migrate": {
          image: "ops@sha256:old",
          result: "Succeeded",
          executions: [],
        },
        "atlas-db-roles": {
          image: "ops@sha256:old",
          result: "Failed",
          executions: [],
        },
      },
    });
    try {
      const ok = h.run("job.sh", ["run", "atlas-migrate", "ops@sha256:new"]);
      assert.equal(ok.status, 0, ok.stderr);
      let state = h.state();
      assert.equal(state.jobs["atlas-migrate"].image, "ops@sha256:new");
      assert.deepEqual(
        state.jobs["atlas-migrate"].executions.map((e) => e.image),
        ["ops@sha256:new"],
      );
      const failed = h.run("job.sh", [
        "run",
        "atlas-db-roles",
        "ops@sha256:new",
      ]);
      assert.equal(failed.status, 1);
      assert.match(failed.stderr, /ended Failed/);
      state = h.state();
      assert.equal(state.jobs["atlas-db-roles"].image, "ops@sha256:old");
      assert.equal(
        state.jobs["atlas-db-roles"].executions[0].image,
        "ops@sha256:new",
      );
      const updated = h.run("job.sh", [
        "update",
        "atlas-migrate",
        "ops@sha256:newer",
      ]);
      assert.equal(updated.status, 0, updated.stderr);
      assert.equal(h.state().jobs["atlas-migrate"].image, "ops@sha256:newer");
      assert.equal(h.run("job.sh", ["start", "atlas-migrate"]).status, 1);
    } finally {
      h.close();
    }
  },
);

test("deploy scripts are strict bash and never echo a secret-shaped value", () => {
  const names = readdirSync(join(root, "scripts/deploy")).filter((n) =>
    n.endsWith(".sh"),
  );
  assert.deepEqual(names.sort(), [
    "azure-release.sh",
    "convert-release.sh",
    "current-release.sh",
    "job.sh",
    "lib.sh",
    "lint.sh",
    "render-release.sh",
    "rollout.sh",
    "start-admin-bootstrap.sh",
    "start-restore.sh",
  ]);
  for (const name of names) {
    const text = readFileSync(join(root, "scripts/deploy", name), "utf8");
    if (name !== "lib.sh") assert.match(text, /^set -euo pipefail$/m, name);
    assert.doesNotMatch(text, /set -x|PASSWORD|SECRET|DATABASE_URL/, name);
  }
});

// --- Private service releases (render-release.sh, DG-382; convert-release.sh, DG-388)

const SERVICE_DIGEST = `sha256:${"5".repeat(64)}`;
const serviceEnv = {
  ATLAS_ACR_NAME: "crexample",
  ATLAS_RUN_ID: "ca7",
};
// [service, what stays off without it]
const SERVICES = [
  [
    "render",
    /No render service atlas-render in this deployment; story pictures/,
  ],
  [
    "convert",
    /No convert service atlas-convert in this deployment; file import stays off\./,
  ],
];

for (const [service, absent] of SERVICES) {
  const script = `${service}-release.sh`;
  const state = (extra = {}) => ({
    [service]: { image: `cr.example/atlas-${service}@sha256:old` },
    images: { [`atlas-${service}:ca7`]: SERVICE_DIGEST },
    ...extra,
  });

  test(
    `${script}: moves the ${service} app to the run's image by digest`,
    { skip: !hasTools },
    () => {
      const h = harness(state());
      try {
        const result = h.run(script, ["cr.example"], serviceEnv);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(
          h.state()[service].image,
          `cr.example/atlas-${service}@${SERVICE_DIGEST}`,
        );
        assert.deepEqual(azCalls(h.state()), [
          `containerapp list --resource-group rg-atlas --query [?name=='atlas-${service}'].name --output tsv`,
          `acr repository show --name crexample --image atlas-${service}:ca7 --query digest --output tsv`,
          `containerapp update --name atlas-${service} --resource-group rg-atlas --container-name atlas-${service} --image cr.example/atlas-${service}@${SERVICE_DIGEST} --output none`,
        ]);
      } finally {
        h.close();
      }
    },
  );

  test(
    `${script}: a deployment without the ${service} app is left alone`,
    { skip: !hasTools },
    () => {
      const h = harness(state({ [service]: undefined }));
      try {
        const result = h.run(script, ["cr.example"], serviceEnv);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stderr, absent);
        assert.deepEqual(azCalls(h.state()), [
          `containerapp list --resource-group rg-atlas --query [?name=='atlas-${service}'].name --output tsv`,
        ]);
      } finally {
        h.close();
      }
    },
  );

  test(
    `${script}: no image of the run, a failed update or a bad server fails the release`,
    { skip: !hasTools },
    () => {
      // [case, state, arguments, what stopped it]
      const cases = [
        [
          "no image",
          state({ images: {} }),
          ["cr.example"],
          new RegExp(`unknown image atlas-${service}:ca7`),
        ],
        [
          "not a digest",
          state({ images: { [`atlas-${service}:ca7`]: "latest" } }),
          ["cr.example"],
          new RegExp(
            `Run ca7 pushed no atlas-${service} image; production is unchanged\\.`,
          ),
        ],
        [
          "update fails",
          state({
            [service]: {
              image: `cr.example/atlas-${service}@sha256:old`,
              failUpdate: true,
            },
          }),
          ["cr.example"],
          new RegExp(`${service} update failed`),
        ],
        [
          "no server",
          state(),
          [],
          new RegExp(
            `Usage: ${service}-release\\.sh <registry login server>\\.`,
          ),
        ],
      ];
      for (const [name, initial, args, reason] of cases) {
        const h = harness(initial);
        try {
          const result = h.run(script, args, serviceEnv);
          assert.notEqual(result.status, 0, name);
          assert.match(result.stderr, reason, name);
          assert.equal(
            h.state()[service].image,
            `cr.example/atlas-${service}@sha256:old`,
            name,
          );
        } finally {
          h.close();
        }
      }
    },
  );
}

test("azure-release.sh moves the render and convert services before the app rolls over", () => {
  const text = readFileSync(
    join(root, "scripts/deploy/azure-release.sh"),
    "utf8",
  );
  const rollout = text.indexOf('bash "${here}/rollout.sh"');
  const migrate = text.indexOf('bash "${here}/job.sh" run "${app}-migrate"');
  for (const [service] of SERVICES) {
    const at = text.indexOf(
      `bash "\${here}/${service}-release.sh" "\${server}"`,
    );
    assert.ok(at > 0, `calls ${service}-release.sh with the login server`);
    assert.ok(
      at < rollout,
      `a failed ${service} update stops the release before the app changes`,
    );
    assert.ok(
      at > migrate,
      "after the migrations, so production is not half-changed by a refused run",
    );
  }
});

// --- azure-release.sh: one release at a time, never an older one -----------

const TASK = "atlas-release";
const hex = (c) => `sha256:${c.repeat(64)}`;
/**
 * Production on release 1.0.0 (or `deployed`), the registry runs `runs`, the
 * images run `ca2` pushed, and the jobs the release updates. `sleep` is a
 * no-op in the harness directory, so the queue's 30 s wait costs nothing.
 */
function releaseHarness({ runs, deployed = "1.0.0" }) {
  const state = production();
  state.revisions["atlas--v1-0-0-r1-1"].version = deployed;
  const h = harness({
    ...state,
    acr: { loginServer: "cr.example", runs },
    images: { "atlas:ca2": hex("1"), "atlas-ops:ca2": hex("2") },
    jobs: Object.fromEntries(
      ["migrate", "db-roles", "db-roles-init", "backup", "admin"].map((j) => [
        `atlas-${j}`,
        {
          image: "cr.example/atlas-ops@sha256:00",
          result: "Succeeded",
          executions: [],
        },
      ]),
    ),
  });
  writeFileSync(join(h.dir, "sleep"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(h.dir, "sleep"), 0o755);
  return {
    ...h,
    release: (env = {}) =>
      h.run("azure-release.sh", [], {
        ATLAS_ACR_NAME: "cratlas",
        ATLAS_RUN_ID: "ca2",
        ATLAS_SUBSCRIPTION: "sub",
        ATLAS_RUN_COMMIT: "b".repeat(40),
        ...env,
      }),
  };
}
const run = (runId, minute, status, extra = {}) => ({
  runId,
  task: TASK,
  createTime: `2026-11-24T10:${minute}:00Z`,
  status,
  ...extra,
});
/** Nothing in production moved: no job ran or changed, no revision, same traffic. */
function assertProductionUnchanged(h, before) {
  const calls = azCalls(h.state());
  for (const changing of [
    "containerapp job",
    "containerapp update",
    "ingress traffic set",
  ])
    assert.ok(
      !calls.some((c) => c.startsWith(changing)),
      `no ${changing}: ${calls.join("\n")}`,
    );
  assert.deepEqual(h.state().traffic, before.traffic);
  assert.deepEqual(
    Object.keys(h.state().revisions),
    Object.keys(before.revisions),
  );
}

test(
  "azure-release.sh waits for older runs of its task, ignores younger and finished ones, then releases",
  { skip: !hasTools },
  () => {
    const h = releaseHarness({
      runs: [
        run("ca0", "00", "Failed"),
        run("ca1", "01", "Running", { finishAfter: 2 }),
        run("ca2", "02", "Running"),
        run("ca3", "03", "Queued"),
      ],
    });
    try {
      const result = h.release();
      assert.equal(result.status, 0, result.stderr);
      // ca1 held the queue for two listings; ca0 (finished) and ca3 (younger) never did.
      assert.equal(h.state().acr.listings, 3);
      assert.equal(
        result.stderr.match(/Waiting for older runs to finish: ca1\./g)?.length,
        2,
      );
      const calls = azCalls(h.state());
      const lastListing = calls.findLastIndex((c) =>
        c.startsWith("acr task list-runs"),
      );
      const firstChange = calls.findIndex((c) =>
        c.startsWith("containerapp job"),
      );
      assert.ok(
        lastListing < firstChange,
        "nothing changes before the queue is clear",
      );
      // The release that followed: migrations on the run's ops image, the new
      // revision serving a version newer than 1.0.0.
      const state = h.state();
      assert.equal(
        state.jobs["atlas-migrate"].executions[0].image,
        `cr.example/atlas-ops@${hex("2")}`,
      );
      const [serving] = state.traffic.filter((t) => t.weight === 100);
      const revision = state.revisions[serving.revisionName];
      assert.match(serving.revisionName, /^atlas--v1-\d+-\d+-rca2$/);
      assert.equal(revision.image, `cr.example/atlas@${hex("1")}`);
      assert.match(revision.version, /^1\.\d{6}\.\d{1,6}$/);
      assert.equal(revision.commit, "b".repeat(40));
    } finally {
      h.close();
    }
  },
);

test(
  "azure-release.sh gives up on an older run that does not finish and leaves production alone",
  { skip: !hasTools },
  () => {
    const h = releaseHarness({
      runs: [run("ca1", "01", "Started"), run("ca2", "02", "Running")],
    });
    try {
      const before = h.state();
      const result = h.release({ ATLAS_QUEUE_TIMEOUT_SECONDS: "0" });
      assert.equal(result.status, 1);
      assert.match(
        result.stderr,
        /Older runs \(ca1\) are still deploying after 0 s; production is unchanged by run ca2\./,
      );
      assertProductionUnchanged(h, before);
    } finally {
      h.close();
    }
  },
);

test(
  "azure-release.sh refuses a release not newer than production, an unreadable production version and a run outside its task",
  { skip: !hasTools },
  () => {
    const cases = [
      {
        deployed: "9.0.0",
        error:
          /is not newer than the deployed 9\.0\.0; production is unchanged\./,
      },
      {
        deployed: "1.0",
        error:
          /Production runs release "1\.0", which is not MAJOR\.MINOR\.PATCH; deploy by hand\./,
      },
      {
        runs: [
          {
            runId: "ca2",
            createTime: "2026-11-24T10:02:00Z",
            status: "Running",
          },
        ],
        error: /Run ca2 is not a run of a registry task\./,
      },
    ];
    for (const {
      deployed,
      runs = [run("ca2", "02", "Running")],
      error,
    } of cases) {
      const h = releaseHarness({ runs, deployed });
      try {
        const before = h.state();
        const result = h.release();
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, error);
        assertProductionUnchanged(h, before);
      } finally {
        h.close();
      }
    }
  },
);

// --- Administrator bootstrap (start-admin-bootstrap.sh) ---------------------

const TOKEN = "Tk_" + "x".repeat(37) + "-9Z";
const ACTOR = "00000000-0000-4000-8000-0000000000a1";
const OBJECT = "00000000-0000-4000-8000-0000000000b2";
const PLAN = `sha256:${"c".repeat(64)}`;
const IDENTITY_JSON = JSON.stringify({ tenantId: "t", clientId: "c" });
const adminJob = (extra = {}) => ({
  jobs: {
    "atlas-admin": {
      image: "cr.example/atlas-ops@sha256:aa",
      result: "Succeeded",
      executions: [],
      container: {
        command: ["node", "scripts/admin-managed.mjs"],
        env: [
          { name: "ATLAS_ADMIN_DATABASE_URL", secretRef: "database-url" },
          {
            name: "ATLAS_ADMIN_CLIENT_SECRET",
            secretRef: "entra-client-secret",
          },
          { name: "ATLAS_ADMIN_IDENTITY_CONFIG_JSON", value: IDENTITY_JSON },
        ],
        resources: { cpu: 0.5, memory: "1Gi", ephemeralStorage: "2Gi" },
      },
      ...extra,
    },
    "atlas-backup": {
      image: "cr.example/atlas-ops@sha256:aa",
      result: "Succeeded",
      executions: [],
      container: { command: ["node", "scripts/backup-nightly.mjs"] },
    },
  },
});
const bootstrapArgs = [
  "--resource-group",
  "rg-atlas",
  "--actor",
  ACTOR,
  "--object-id",
  OBJECT,
  "--reason",
  "First administrator: Ops Bootstrap",
  "--ticket",
  "OPS-1",
];
/** The token never reaches an az argument, the output or a leftover file. */
function assertTokenContained(h, result) {
  for (const call of h.state().calls)
    assert.ok(!call.join(" ").includes(TOKEN), call.slice(0, 4).join(" "));
  assert.ok(!result.stdout.includes(TOKEN), "token on stdout");
  assert.ok(!result.stderr.includes(TOKEN), "token on stderr");
  assert.deepEqual(readdirSync(h.tmp), [], "temporary directory removed");
}

test(
  "start-admin-bootstrap.sh: preview with the job's own template, token only in the execution template",
  { skip: !hasTools },
  () => {
    const h = harness(adminJob());
    try {
      const result = h.run(
        "start-admin-bootstrap.sh",
        bootstrapArgs,
        { ATLAS_POLL_SECONDS: "0" },
        `${TOKEN}\n`,
      );
      assert.equal(result.status, 0, result.stderr);
      assertTokenContained(h, result);
      const [execution] = h.state().jobs["atlas-admin"].executions;
      assert.equal(execution.mode, 0o600);
      assert.equal(execution.directoryMode, 0o700);
      assert.ok(execution.directory.startsWith(h.tmp));
      assert.equal(existsSync(execution.directory), false);
      assert.deepEqual(execution.template, {
        containers: [
          {
            name: "atlas-admin",
            image: "cr.example/atlas-ops@sha256:aa",
            command: ["node", "scripts/admin-managed.mjs"],
            args: [
              "--actor",
              ACTOR,
              "--object-id",
              OBJECT,
              "--grant",
              "--reason",
              "First administrator: Ops Bootstrap",
              "--ticket",
              "OPS-1",
            ],
            env: [
              { name: "ATLAS_ADMIN_DATABASE_URL", secretRef: "database-url" },
              {
                name: "ATLAS_ADMIN_CLIENT_SECRET",
                secretRef: "entra-client-secret",
              },
              {
                name: "ATLAS_ADMIN_IDENTITY_CONFIG_JSON",
                value: IDENTITY_JSON,
              },
              { name: "ATLAS_ADMIN_SESSION_TOKEN", value: TOKEN },
            ],
            resources: { cpu: 0.5, memory: "1Gi" },
          },
        ],
      });
      const calls = azCalls(h.state());
      assert.ok(
        calls.some((c) =>
          /^containerapp job start --name atlas-admin --resource-group rg-atlas --yaml \S+ --output json$/.test(
            c,
          ),
        ),
        calls.join("\n"),
      );
      assert.match(
        result.stdout,
        /Execution atlas-admin-exec1 of atlas-admin: Succeeded\./,
      );
      assert.match(
        result.stdout,
        /Execution history > atlas-admin-exec1 > Console logs/,
      );
      assert.match(result.stdout, /Sign out of Atlas/);
    } finally {
      h.close();
    }
  },
);

test(
  "start-admin-bootstrap.sh: apply passes the reviewed digest; a failed execution fails and cleans up",
  { skip: !hasTools },
  () => {
    const h = harness(adminJob({ result: "Failed" }));
    try {
      const result = h.run(
        "start-admin-bootstrap.sh",
        [
          ...bootstrapArgs,
          "--apply",
          "--expect-plan",
          PLAN,
          "--job",
          "atlas-admin",
        ],
        { ATLAS_POLL_SECONDS: "0" },
        // A pasted "name=value" cookie and a CRLF line end are accepted.
        `__Host-atlas_session=${TOKEN}\r\n`,
      );
      assert.equal(result.status, 1);
      assertTokenContained(h, result);
      const [execution] = h.state().jobs["atlas-admin"].executions;
      assert.deepEqual(execution.template.containers[0].args.slice(-3), [
        "--apply",
        "--expect-plan",
        PLAN,
      ]);
      assert.equal(execution.template.containers[0].env.at(-1).value, TOKEN);
      assert.match(result.stdout, /: Failed\./);
    } finally {
      h.close();
    }
  },
);

test(
  "start-admin-bootstrap.sh: refuses bad input and the wrong job before starting anything",
  { skip: !hasTools },
  () => {
    const cases = [
      ["bad token", bootstrapArgs, "not-a-token\n", adminJob()],
      ["empty token", bootstrapArgs, "", adminJob()],
      [
        "token as an argument",
        [...bootstrapArgs, TOKEN],
        `${TOKEN}\n`,
        adminJob(),
      ],
      [
        "no reason",
        bootstrapArgs.filter((a, i) => i < 6 || i > 7),
        `${TOKEN}\n`,
        adminJob(),
      ],
      [
        "uppercase actor",
        bootstrapArgs.map((a) => (a === ACTOR ? ACTOR.toUpperCase() : a)),
        `${TOKEN}\n`,
        adminJob(),
      ],
      [
        "apply without plan",
        [...bootstrapArgs, "--apply"],
        `${TOKEN}\n`,
        adminJob(),
      ],
      [
        "plan without apply",
        [...bootstrapArgs, "--expect-plan", PLAN],
        `${TOKEN}\n`,
        adminJob(),
      ],
      [
        "reason with a line break",
        bootstrapArgs.map((a) => (a === "OPS-1" ? "OPS-1\nOPS-2" : a)),
        `${TOKEN}\n`,
        adminJob(),
      ],
      [
        "another job",
        [...bootstrapArgs, "--job", "atlas-backup"],
        `${TOKEN}\n`,
        adminJob(),
      ],
      [
        "a volume mount",
        bootstrapArgs,
        `${TOKEN}\n`,
        adminJob({
          container: {
            command: ["node", "scripts/admin-managed.mjs"],
            volumeMounts: [{ volumeName: "admin-identity", mountPath: "/mnt" }],
          },
        }),
      ],
    ];
    for (const [title, args, input, state] of cases) {
      const h = harness(state);
      try {
        const result = h.run(
          "start-admin-bootstrap.sh",
          args,
          { ATLAS_POLL_SECONDS: "0" },
          input,
        );
        assert.equal(result.status, 1, title);
        assertTokenContained(h, result);
        assert.ok(
          !azCalls(h.state()).some((c) =>
            c.startsWith("containerapp job start"),
          ),
          title,
        );
        for (const job of Object.values(h.state().jobs))
          assert.deepEqual(job.executions, [], title);
      } finally {
        h.close();
      }
    }
  },
);

// --- Restore from a nightly backup (start-restore.sh, DG-80) ----------------

const COMMIT = "d".repeat(40);
const DOCUMENT = "00000000-0000-4000-8000-0000000000d3";
const RESTORE_IDENTITY_JSON = JSON.stringify({ tenantId: "t", clientId: "r" });
const restoreJob = (extra = {}, migrate = {}) => ({
  jobs: {
    "atlas-restore": {
      // A stale image: the restore runs the one atlas-migrate runs.
      image: "cr.example/atlas-ops@sha256:00",
      triggerType: "Manual",
      result: "Succeeded",
      executions: [],
      container: {
        command: ["node", "scripts/restore-job.mjs"],
        env: [
          { name: "ATLAS_RESTORE_DATABASE_URL", secretRef: "database-url" },
          {
            name: "ATLAS_RESTORE_CLIENT_SECRET",
            secretRef: "entra-client-secret",
          },
          { name: "ATLAS_RESTORE_GIT_URL", secretRef: "backup-git-url" },
          {
            name: "ATLAS_RESTORE_GIT_SSH_KEY",
            secretRef: "backup-git-read-key",
          },
          {
            name: "ATLAS_RESTORE_IDENTITY_CONFIG_JSON",
            value: RESTORE_IDENTITY_JSON,
          },
          // A leftover token in the job's own template is replaced.
          { name: "ATLAS_RESTORE_SESSION_TOKEN", value: "old" },
        ],
        resources: { cpu: 0.5, memory: "1Gi", ephemeralStorage: "2Gi" },
      },
      ...extra,
    },
    "atlas-migrate": {
      image: "cr.example/atlas-ops@sha256:bb",
      result: "Succeeded",
      executions: [],
      container: { command: ["node", "scripts/migrate-managed.mjs"] },
      ...migrate,
    },
  },
});
const restoreArgs = [
  "--resource-group",
  "rg-atlas",
  "--actor",
  ACTOR,
  "--commit",
  COMMIT,
];

test(
  "start-restore.sh: preview runs the migrate job's image with the restore job's template; token only in the execution template",
  { skip: !hasTools },
  () => {
    const h = harness(restoreJob());
    try {
      const result = h.run(
        "start-restore.sh",
        [
          ...restoreArgs,
          "--document",
          DOCUMENT,
          "--path",
          "Team A/diagrams/a b.yaml",
          "--fallback-folder",
          OBJECT,
        ],
        {},
        `${TOKEN}\n`,
      );
      // Exactly one selection: --document with --path is refused ...
      assert.equal(result.status, 1);
      assert.match(result.stderr, /exactly one of --document, --path or --all/);
      assert.deepEqual(h.state().calls, []);
    } finally {
      h.close();
    }
    const p = harness(restoreJob());
    try {
      // ... and one selection previews.
      const result = p.run(
        "start-restore.sh",
        [
          ...restoreArgs,
          "--path",
          "Team A/diagrams/a b.yaml",
          "--path",
          "--looks-like-an-option.yaml",
          "--fallback-folder",
          OBJECT,
        ],
        {},
        `${TOKEN}\n`,
      );
      assert.equal(
        result.status,
        1,
        "a --path value starting with -- is refused",
      );
      const ok = p.run(
        "start-restore.sh",
        [
          ...restoreArgs,
          "--path",
          "Team A/diagrams/a b.yaml",
          "--path",
          "Team A/notes/é.md",
          "--fallback-folder",
          OBJECT,
        ],
        {},
        `${TOKEN}\n`,
      );
      assert.equal(ok.status, 0, ok.stderr);
      assertTokenContained(p, ok);
      const [execution] = p.state().jobs["atlas-restore"].executions;
      assert.equal(execution.mode, 0o600);
      assert.equal(execution.directoryMode, 0o700);
      assert.equal(existsSync(execution.directory), false);
      assert.deepEqual(execution.template, {
        containers: [
          {
            name: "atlas-restore",
            image: "cr.example/atlas-ops@sha256:bb",
            command: ["node", "scripts/restore-job.mjs"],
            args: [
              "--commit",
              COMMIT,
              "--actor",
              ACTOR,
              "--path",
              "Team A/diagrams/a b.yaml",
              "--path",
              "Team A/notes/é.md",
              "--fallback-folder",
              OBJECT,
            ],
            env: [
              { name: "ATLAS_RESTORE_DATABASE_URL", secretRef: "database-url" },
              {
                name: "ATLAS_RESTORE_CLIENT_SECRET",
                secretRef: "entra-client-secret",
              },
              { name: "ATLAS_RESTORE_GIT_URL", secretRef: "backup-git-url" },
              {
                name: "ATLAS_RESTORE_GIT_SSH_KEY",
                secretRef: "backup-git-read-key",
              },
              {
                name: "ATLAS_RESTORE_IDENTITY_CONFIG_JSON",
                value: RESTORE_IDENTITY_JSON,
              },
              { name: "ATLAS_RESTORE_SESSION_TOKEN", value: TOKEN },
            ],
            resources: { cpu: 0.5, memory: "1Gi" },
          },
        ],
      });
      const calls = azCalls(p.state());
      // A preview never needs the app check; only the jobs are read.
      assert.ok(!calls.some((c) => c.startsWith("containerapp show")));
      assert.ok(
        calls.some((c) =>
          /^containerapp job start --name atlas-restore --resource-group rg-atlas --yaml \S+ --output json$/.test(
            c,
          ),
        ),
        calls.join("\n"),
      );
      assert.deepEqual(p.state().jobs["atlas-migrate"].executions, []);
      assert.match(
        ok.stdout,
        /Execution atlas-restore-exec1 of atlas-restore: Succeeded\./,
      );
      assert.match(ok.stdout, /Sign out of Atlas now/);
    } finally {
      p.close();
    }
  },
);

test(
  "start-restore.sh: apply needs the reviewed digest and the app's name twice; a failed execution fails",
  { skip: !hasTools },
  () => {
    const h = harness(restoreJob({ result: "Failed" }));
    try {
      const result = h.run(
        "start-restore.sh",
        [
          ...restoreArgs,
          "--all",
          "--skip-review-history",
          "--apply",
          "--expect-plan",
          PLAN,
          "--confirm",
          "atlas",
          "--confirm",
          "atlas",
        ],
        {},
        `__Host-atlas_session=${TOKEN}\r\n`,
      );
      assert.equal(result.status, 1);
      assertTokenContained(h, result);
      const calls = azCalls(h.state());
      assert.ok(
        calls.some((c) =>
          c.startsWith(
            "containerapp show --name atlas --resource-group rg-atlas",
          ),
        ),
        calls.join("\n"),
      );
      const [execution] = h.state().jobs["atlas-restore"].executions;
      assert.deepEqual(execution.template.containers[0].args, [
        "--commit",
        COMMIT,
        "--actor",
        ACTOR,
        "--all",
        "--skip-review-history",
        "--apply",
        "--expect-plan",
        PLAN,
      ]);
      assert.match(result.stdout, /: Failed\./);
    } finally {
      h.close();
    }
  },
);

test(
  "start-restore.sh: a restore test and the record of a database test run the same job",
  { skip: !hasTools },
  () => {
    const operator = ["--resource-group", "rg-atlas", "--actor", ACTOR];
    for (const [given, args] of [
      [
        [...restoreArgs, "--all", "--test"],
        ["--commit", COMMIT, "--actor", ACTOR, "--all", "--test"],
      ],
      [
        [...operator, "--record-database-test", "passed"],
        ["--actor", ACTOR, "--record-database-test", "passed"],
      ],
    ]) {
      const h = harness(restoreJob());
      try {
        const result = h.run("start-restore.sh", given, {}, `${TOKEN}\n`);
        assert.equal(result.status, 0, result.stderr);
        assertTokenContained(h, result);
        const [execution] = h.state().jobs["atlas-restore"].executions;
        assert.deepEqual(execution.template.containers[0].args, args);
        // Neither writes content, so neither asks for the app's name.
        assert.ok(
          !azCalls(h.state()).some((c) => c.startsWith("containerapp show")),
        );
      } finally {
        h.close();
      }
    }
  },
);

test(
  "start-restore.sh: --without-table-rows reaches the job, never with a restore test or a database test record (DG-594)",
  { skip: !hasTools },
  () => {
    // The job has no storage for the nightly row dump: a selection holding
    // tables restores them empty, and the restore refuses it without this.
    const h = harness(restoreJob());
    try {
      const result = h.run(
        "start-restore.sh",
        [...restoreArgs, "--all", "--without-table-rows"],
        {},
        `${TOKEN}\n`,
      );
      assert.equal(result.status, 0, result.stderr);
      assertTokenContained(h, result);
      const [execution] = h.state().jobs["atlas-restore"].executions;
      assert.deepEqual(execution.template.containers[0].args, [
        "--commit",
        COMMIT,
        "--actor",
        ACTOR,
        "--all",
        "--without-table-rows",
      ]);
    } finally {
      h.close();
    }
    for (const [given, message] of [
      [
        [...restoreArgs, "--all", "--test", "--without-table-rows"],
        /--test .* cannot be combined with --without-table-rows/,
      ],
      [
        [
          "--resource-group",
          "rg-atlas",
          "--actor",
          ACTOR,
          "--record-database-test",
          "passed",
          "--without-table-rows",
        ],
        /--record-database-test only records a test that is already done/,
      ],
    ]) {
      const r = harness(restoreJob());
      try {
        const result = r.run("start-restore.sh", given, {}, `${TOKEN}\n`);
        assert.equal(result.status, 1, given.join(" "));
        assert.match(result.stderr, message);
        assert.deepEqual(r.state().jobs["atlas-restore"].executions, []);
        assert.ok(
          !azCalls(r.state()).some((c) =>
            c.startsWith("containerapp job start"),
          ),
        );
      } finally {
        r.close();
      }
    }
  },
);

test(
  "start-restore.sh: refuses bad input, a missing restore job and the wrong job before starting anything",
  { skip: !hasTools },
  () => {
    const all = [...restoreArgs, "--all"];
    const apply = [...all, "--apply", "--expect-plan", PLAN];
    const cases = [
      ["bad token", all, "not-a-token\n", restoreJob()],
      ["empty token", all, "", restoreJob()],
      ["token as an argument", [...all, TOKEN], `${TOKEN}\n`, restoreJob()],
      ["no selection", restoreArgs, `${TOKEN}\n`, restoreJob()],
      [
        "short commit",
        all.map((a) => (a === COMMIT ? "d".repeat(39) : a)),
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "uppercase commit",
        all.map((a) => (a === COMMIT ? "D".repeat(40) : a)),
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "path with a line break",
        [...restoreArgs, "--path", "a.yaml\n--all"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "uppercase document",
        [...restoreArgs, "--document", DOCUMENT.toUpperCase()],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      ["apply without plan", [...all, "--apply"], `${TOKEN}\n`, restoreJob()],
      ["apply without confirm", apply, `${TOKEN}\n`, restoreJob()],
      [
        "apply confirmed once",
        [...apply, "--confirm", "atlas"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "apply confirmed with another name",
        [...apply, "--confirm", "atlas", "--confirm", "atlas-old"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "apply for an app the resource group does not hold",
        [
          ...apply,
          "--app",
          "atlas-two",
          "--confirm",
          "atlas-two",
          "--confirm",
          "atlas-two",
        ],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "confirm without apply",
        [...all, "--confirm", "atlas", "--confirm", "atlas"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "plan without apply",
        [...all, "--expect-plan", PLAN],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "no restore job (deployed without restoreJob)",
        all,
        `${TOKEN}\n`,
        { jobs: { "atlas-migrate": restoreJob().jobs["atlas-migrate"] } },
      ],
      [
        "another job",
        [...all, "--job", "atlas-migrate"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "a scheduled restore job",
        all,
        `${TOKEN}\n`,
        restoreJob({ triggerType: "Schedule" }),
      ],
      [
        "a volume mount",
        all,
        `${TOKEN}\n`,
        restoreJob({
          container: {
            command: ["node", "scripts/restore-job.mjs"],
            volumeMounts: [{ volumeName: "key", mountPath: "/mnt" }],
          },
        }),
      ],
      ["no migrate image", all, `${TOKEN}\n`, restoreJob({}, { image: "" })],
      [
        "a test that applies",
        [...apply, "--confirm", "atlas", "--confirm", "atlas", "--test"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "a test without the history",
        [...all, "--test", "--skip-review-history"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "a database test with a commit",
        [...restoreArgs, "--record-database-test", "passed"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "a database test with a selection",
        [
          ...restoreArgs.slice(0, 4),
          "--all",
          "--record-database-test",
          "passed",
        ],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "a database test with another word",
        [...restoreArgs.slice(0, 4), "--record-database-test", "fine"],
        `${TOKEN}\n`,
        restoreJob(),
      ],
      [
        "a database test without a result",
        [...restoreArgs.slice(0, 4), "--record-database-test", ""],
        `${TOKEN}\n`,
        restoreJob(),
      ],
    ];
    for (const [title, args, input, state] of cases) {
      const h = harness(state);
      try {
        const result = h.run("start-restore.sh", args, {}, input);
        assert.equal(result.status, 1, title);
        assertTokenContained(h, result);
        assert.ok(
          !azCalls(h.state()).some((c) =>
            c.startsWith("containerapp job start"),
          ),
          title,
        );
        for (const job of Object.values(h.state().jobs))
          assert.deepEqual(job.executions, [], title);
        if (title.startsWith("no restore job"))
          assert.match(result.stderr, /atlas-backup-git-read-key/);
      } finally {
        h.close();
      }
    }
  },
);

// --- One release step for Atlas and an edition (DG-402) ---------------------
// Atlas's scripts/deploy and the edition template's deploy kit
// (edition-template/deploy/azure/) hold byte-identical copies of the Azure
// rollout. Regular files, never symbolic links: a registry task's clone, a
// build context, an archive or a Windows checkout may drop a link.

const KIT = "edition-template/deploy/azure";
const COPIED = {
  "azure-release.sh": "release.sh",
  "convert-release.sh": "convert-release.sh",
  "current-release.sh": "current-release.sh",
  "job.sh": "job.sh",
  "lib.sh": "lib.sh",
  "render-release.sh": "render-release.sh",
  "rollout.sh": "rollout.sh",
};

test("scripts/deploy and the deploy kit hold byte-identical, executable regular files of the Azure scripts", () => {
  for (const [name, copy] of Object.entries(COPIED)) {
    const atlas = `scripts/deploy/${name}`;
    const kit = `${KIT}/${copy}`;
    for (const file of [atlas, kit]) {
      const stat = lstatSync(join(root, file));
      assert.ok(
        stat.isFile(),
        `${file} is a regular file, not a symbolic link`,
      );
      assert.equal(stat.mode & 0o111, 0o111, `${file} is executable`);
    }
    assert.ok(
      readFileSync(join(root, atlas)).equals(readFileSync(join(root, kit))),
      `${atlas} and ${kit} differ; keep them byte-identical (copy one over the other)`,
    );
  }
});

/** Production with a render service, and a registry run that pushed all three images. */
function editionHarness() {
  const h = releaseHarness({ runs: [run("ca2", "02", "Running")] });
  const state = h.state();
  state.render = { image: "cr.example/atlas-render@sha256:00" };
  state.images["atlas-render:ca2"] = hex("5");
  writeFileSync(join(h.dir, "state.json"), JSON.stringify(state));
  return h;
}
const EDITION = {
  ATLAS_APP_IMAGE: `cr.example/atlas@${hex("1")}`,
  ATLAS_OPS_IMAGE: `cr.example/atlas-ops@${hex("2")}`,
  ATLAS_RENDER_IMAGE: `cr.example/atlas-render@${hex("5")}`,
};
/** The Atlas release's convert image, imported by digest (DG-578). */
const CONVERT_IMAGE = `cr.example/atlas-convert@${hex("6")}`;
/** The az calls with the time-made release name replaced. */
const released = (h) =>
  azCalls(h.state()).map((c) =>
    c
      .replace(/1\.\d+\.\d+/g, "<release>")
      .replace(/v1-\d+-\d+-r/g, "v<release>-r"),
  );

test(
  "an edition's release (the kit's release.sh, images named by digest) makes the same Azure calls as Atlas's, without the run's image lookups",
  { skip: !hasTools },
  () => {
    const atlas = editionHarness();
    const edition = editionHarness();
    try {
      const a = atlas.release();
      assert.equal(a.status, 0, a.stderr);
      const e = edition.run(`../../${KIT}/release.sh`, [], {
        ATLAS_ACR_NAME: "cratlas",
        ATLAS_RUN_ID: "ca2",
        ATLAS_SUBSCRIPTION: "sub",
        ATLAS_RUN_COMMIT: "b".repeat(40),
        ...EDITION,
      });
      assert.equal(e.status, 0, e.stderr);
      const lookups = [
        "acr repository show --name cratlas --image atlas:ca2 --query digest --output tsv",
        "acr repository show --name cratlas --image atlas-ops:ca2 --query digest --output tsv",
        "acr repository show --name cratlas --image atlas-render:ca2 --query digest --output tsv",
      ];
      const atlasCalls = released(atlas);
      for (const call of lookups)
        assert.ok(atlasCalls.includes(call), `Atlas's release: ${call}`);
      // Both look for the convert service (DG-578); this deployment runs none.
      assert.ok(
        released(edition).some((c) => c.includes("[?name=='atlas-convert']")),
        "the edition's release looks for its convert service",
      );
      assert.deepEqual(
        released(edition),
        atlasCalls.filter((c) => !lookups.includes(c)),
      );
      // The same result: the same images on the jobs, the render service and the revision
      // that serves.
      const result = (h) => {
        const state = h.state();
        const [serving] = state.traffic.filter((t) => t.weight === 100);
        return {
          jobs: Object.fromEntries(
            Object.entries(state.jobs).map(([name, job]) => [
              name,
              [job.image, job.executions.map((x) => x.image)],
            ]),
          ),
          render: state.render.image,
          serving: state.revisions[serving.revisionName].image,
          commit: state.revisions[serving.revisionName].commit,
        };
      };
      assert.deepEqual(result(edition), result(atlas));
      assert.equal(result(edition).serving, EDITION.ATLAS_APP_IMAGE);
      assert.equal(result(edition).render, EDITION.ATLAS_RENDER_IMAGE);
    } finally {
      atlas.close();
      edition.close();
    }
  },
);

test(
  "an edition's release refuses an image not by digest in this registry, or one of the three alone, before anything changes",
  { skip: !hasTools },
  () => {
    const bad = [
      ["a tag", { ...EDITION, ATLAS_APP_IMAGE: "cr.example/atlas:1.4.2" }],
      [
        "another registry",
        { ...EDITION, ATLAS_OPS_IMAGE: `other.example/atlas-ops@${hex("2")}` },
      ],
      [
        "a short digest",
        { ...EDITION, ATLAS_RENDER_IMAGE: "cr.example/atlas-render@sha256:55" },
      ],
      ["the app alone", { ATLAS_APP_IMAGE: EDITION.ATLAS_APP_IMAGE }],
      [
        "a convert image by tag",
        { ...EDITION, ATLAS_CONVERT_IMAGE: "cr.example/atlas-convert:1.4.2" },
      ],
      ["the convert image alone", { ATLAS_CONVERT_IMAGE: CONVERT_IMAGE }],
    ];
    for (const [title, images] of bad) {
      const h = editionHarness();
      try {
        const before = h.state();
        const result = h.run(`../../${KIT}/release.sh`, [], {
          ATLAS_ACR_NAME: "cratlas",
          ATLAS_RUN_ID: "ca2",
          ATLAS_SUBSCRIPTION: "sub",
          ATLAS_RUN_COMMIT: "b".repeat(40),
          ...images,
        });
        assert.equal(result.status, 1, `${title}: ${result.stderr}`);
        assert.match(
          result.stderr,
          /is not cr\.example\/<repository>@sha256:<64 hex> .*production is unchanged\./,
          title,
        );
        assertProductionUnchanged(h, before);
        assert.equal(h.state().render.image, before.render.image, title);
      } finally {
        h.close();
      }
    }
  },
);

// --- An edition's convert service (DG-578) ---------------------------------
// The Atlas release publishes atlas-convert; an edition names it by digest
// (ATLAS_CONVERT_IMAGE) and the kit moves the convert service to it, or says
// none when the deployment runs no convert service.

/** editionHarness with a convert service on an older image. */
function convertHarness() {
  const h = editionHarness();
  const state = h.state();
  state.convert = { image: "cr.example/atlas-convert@sha256:00" };
  writeFileSync(join(h.dir, "state.json"), JSON.stringify(state));
  return h;
}
const editionRelease = (h, images) =>
  h.run(`../../${KIT}/release.sh`, [], {
    ATLAS_ACR_NAME: "cratlas",
    ATLAS_RUN_ID: "ca2",
    ATLAS_SUBSCRIPTION: "sub",
    ATLAS_RUN_COMMIT: "b".repeat(40),
    ...images,
  });

test(
  "an edition's release moves its convert service to the Atlas release's convert image by digest before the app rolls over",
  { skip: !hasTools },
  () => {
    const h = convertHarness();
    try {
      const result = editionRelease(h, {
        ...EDITION,
        ATLAS_CONVERT_IMAGE: CONVERT_IMAGE,
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(h.state().convert.image, CONVERT_IMAGE);
      assert.match(
        result.stderr,
        new RegExp(`Convert service atlas-convert on ${CONVERT_IMAGE}\\.`),
      );
      const calls = released(h);
      // Never the run's own image: the edition's task builds none.
      assert.ok(!calls.some((c) => c.includes("atlas-convert:ca2")));
      const update = calls.indexOf(
        `containerapp update --name atlas-convert --resource-group rg-atlas --container-name atlas-convert --image ${CONVERT_IMAGE} --output none`,
      );
      const switched = calls.findIndex((c) => c.includes("traffic set"));
      assert.ok(update > 0 && update < switched, calls.join("\n"));
    } finally {
      h.close();
    }
  },
);

test(
  "an edition's release without a convert image leaves a deployment without the convert service alone, and stops one that runs it before the app changes",
  { skip: !hasTools },
  () => {
    for (const convert of [{}, { ATLAS_CONVERT_IMAGE: "none" }]) {
      const title = JSON.stringify(convert);
      const without = editionHarness();
      try {
        const result = editionRelease(without, { ...EDITION, ...convert });
        assert.equal(result.status, 0, `${title}: ${result.stderr}`);
        assert.match(
          result.stderr,
          /No convert service atlas-convert in this deployment/,
        );
        assert.equal(without.state().convert, undefined, title);
      } finally {
        without.close();
      }
      const running = convertHarness();
      try {
        const before = running.state();
        const result = editionRelease(running, { ...EDITION, ...convert });
        assert.equal(result.status, 1, `${title}: ${result.stderr}`);
        assert.match(
          result.stderr,
          /This deployment runs atlas-convert, but no ATLAS_CONVERT_IMAGE names the Atlas release's atlas-convert image; the app is unchanged\./,
          title,
        );
        assert.equal(running.state().convert.image, before.convert.image);
        assert.deepEqual(running.state().traffic, before.traffic, title);
        // The render service moved first (as on any failure of a later step); the convert
        // service and the app did not.
        for (const app of ["atlas-convert", "atlas"])
          assert.ok(
            !released(running).some((c) =>
              c.startsWith(`containerapp update --name ${app} `),
            ),
            `${title}: ${app}`,
          );
        assert.deepEqual(
          Object.keys(running.state().revisions),
          Object.keys(before.revisions),
          title,
        );
      } finally {
        running.close();
      }
    }
  },
);
