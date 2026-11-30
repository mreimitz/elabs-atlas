import assert from "node:assert/strict";
import { test } from "node:test";
import { testViteServer } from "./helpers/vite-server.mjs";

/**
 * DG-113 slice 6 removed local mode's middleware (`server/session.mjs`, `server/workspace-plugin.mjs`).
 * The app's Vite server on its own (no hosted server behind it) must no longer answer
 * `/api/session` or `/api/workspace/*` with a local session or workspace data: at most it falls
 * back to the app page, which the session client cannot read as a session.
 */
test("the app's Vite server alone serves no local session and no local workspace", async () => {
  const vite = await testViteServer({
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    logLevel: "silent",
  });
  try {
    await vite.listen();
    const address = vite.httpServer?.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;

    for (const path of ["/api/session", "/api/workspace/tree"]) {
      for (const init of [
        {},
        { headers: { Origin: "http://foreign.example" } },
      ]) {
        const response = await fetch(`${base}${path}`, init);
        const type = response.headers.get("content-type") ?? "";
        const body = await response.text();
        assert.doesNotMatch(type, /json/, `${path}: no JSON answer`);
        assert.doesNotMatch(
          body,
          /"mode"\s*:\s*"local"/,
          `${path}: no local session`,
        );
        assert.doesNotMatch(
          body,
          /"version"\s*:\s*1\b/,
          `${path}: no version 1 body`,
        );
      }
    }
    const write = await fetch(`${base}/api/session`, { method: "POST" });
    assert.equal(write.status, 404);
  } finally {
    await vite.close();
  }
});
