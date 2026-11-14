import assert from "node:assert/strict";
import { test } from "node:test";
import { runnerImport } from "vite";
const { module: client } = await runnerImport(
  new URL("../../src/settings/operations-client.ts", import.meta.url).pathname,
  { configFile: false, logLevel: "error" },
);
const { module: tabs } = await runnerImport(
  new URL("../../src/settings/settings-tabs.ts", import.meta.url).pathname,
  { configFile: false, logLevel: "error" },
);
const status = () => ({
  updates: {
    repository: "example-team/atlas",
    tokenConfigured: false,
    automaticChecks: true,
    currentVersion: "0.1.0",
    availableVersion: "0.2.0",
    releaseUrl: "https://github.com/example-team/atlas/releases/tag/v0.2.0",
    checkedAt: null,
    state: "idle",
    stage: null,
    error: null,
  },
  backup: {
    repository: "team/backup",
    branch: "main",
    tokenConfigured: true,
    enabled: false,
    lastRunAt: null,
    lastCommit: null,
    state: "idle",
    error: null,
  },
});
const json = (body, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { "Content-Type": "application/json" },
  });
test("operations guard accepts complete public status and rejects secrets, partial data and unsafe release links", () => {
  assert.deepEqual(client.parseOperationsStatus(status()), status());
  for (const mutate of [
    (v) => {
      v.updates.token = "secret";
    },
    (v) => {
      delete v.backup.enabled;
    },
    (v) => {
      v.updates.automaticChecks = false;
    },
    (v) => {
      v.updates.state = "unknown";
    },
    (v) => {
      v.backup.state = {};
    },
    (v) => {
      v.updates.releaseUrl = "javascript:alert(1)";
    },
    (v) => {
      v.updates.releaseUrl = "https://evil.test/releases";
    },
    (v) => {
      v.updates.releaseUrl = "https://user:secret@github.com/test";
    },
  ]) {
    const value = status();
    mutate(value);
    assert.throws(() => client.parseOperationsStatus(value), /unexpected/);
  }
});
test("operation tabs are visible only for managed administrators", () => {
  for (const session of [
    null,
    { version: 1 },
    { version: 2, deploymentRole: "employee" },
  ]) {
    assert.equal(tabs.visibleTabs(session).includes("updates"), false);
    assert.equal(tabs.resolveTab("backup", session), "personal");
  }
  const admin = { version: 2, deploymentRole: "platform-administrator" };
  assert.ok(tabs.visibleTabs(admin).includes("updates"));
  assert.equal(tabs.resolveTab("backup", admin), "backup");
});
test("mutations use same-origin credentials, csrf and explicit version; stale csrf retries once", async () => {
  const calls = [];
  let attempts = 0;
  let csrfReads = 0;
  const api = client.createOperationsClient(async (url, init) => {
    calls.push({ url, init });
    if (url === "/api/auth/csrf")
      return json({ token: (++csrfReads === 1 ? "a" : "b").repeat(32) });
    if (++attempts === 1)
      return json(
        { error: "Expired", code: "csrf-invalid", requestId: "test" },
        403,
      );
    return json(status(), 202);
  });
  await api.install("0.2.0");
  assert.equal(csrfReads, 2);
  assert.equal(attempts, 2);
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { version: "0.2.0" });
  for (const { init } of calls) {
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
  }
  assert.equal(calls.at(-1).init.headers["X-CSRF-Token"], "b".repeat(32));
});
test("status checks never install and saving without a token preserves omission", async () => {
  const calls = [];
  const api = client.createOperationsClient(async (url, init) => {
    calls.push({ url, init });
    return json(
      url === "/api/auth/csrf" ? { token: "a".repeat(32) } : status(),
    );
  });
  await api.status();
  await api.checkUpdates();
  await api.saveBackup({
    repository: "team/backup",
    branch: "main",
    enabled: true,
  });
  assert.ok(calls.every((call) => !call.url.endsWith("/install")));
  assert.equal("token" in JSON.parse(calls.at(-1).init.body), false);
});
test("ambiguous install network failures are never automatically retried", async () => {
  let attempts = 0;
  const api = client.createOperationsClient(async (url) => {
    if (url === "/api/auth/csrf") return json({ token: "a".repeat(32) });
    attempts++;
    throw new TypeError("offline");
  });
  await assert.rejects(
    api.install("0.2.0"),
    (error) => error.code === "network",
  );
  assert.equal(attempts, 1);
});
test("repository field accepts owner/name only", () => {
  assert.equal(client.repositoryValid("example-team/atlas"), true);
  for (const value of [
    "https://github.com/team/repo",
    "team/repo/path",
    "team/..",
    "team/repo?secret=x",
    "team/repo\n",
  ])
    assert.equal(client.repositoryValid(value), false, value);
});
