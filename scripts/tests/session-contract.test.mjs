import assert from "node:assert/strict";
import { test } from "node:test";
import { testViteServer } from "./helpers/vite-server.mjs";

test("local session reports no user role and rejects a foreign origin", async () => {
  const vite = await testViteServer({
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    logLevel: "silent",
  });
  try {
    await vite.listen();
    const address = vite.httpServer?.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/api/session`;

    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const session = await response.json();
    assert.equal(session.version, 1);
    assert.equal(session.mode, "local");
    assert.equal(session.subject, null);
    assert.equal(session.deploymentRole, null);
    assert.equal(session.userAuthorizationEnforced, false);
    assert.deepEqual(session.capabilities["role.manage"], {
      allowed: false,
      reason: "managed-deployment-required",
    });

    const foreignOrigin = await fetch(url, {
      headers: { Origin: "http://foreign.example" },
    });
    assert.equal(foreignOrigin.status, 403);
    const write = await fetch(url, { method: "POST" });
    assert.equal(write.status, 404);
  } finally {
    await vite.close();
  }
});
