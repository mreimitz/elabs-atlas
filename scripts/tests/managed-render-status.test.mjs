// DG-382: what a deployment knows about its render service (render-status.mjs), for the
// render features' refusal and the administrator's status read.
import test from "node:test";
import assert from "node:assert/strict";
import { createRenderStatus } from "../../server/managed/render-status.mjs";
import { RenderJobError } from "../../server/managed/render-jobs.mjs";

test("DG-382 render status: an unset or broken setup is not configured, without a health request", async () => {
  const health = async () => {
    throw new Error("health must not be asked");
  };
  for (const [status, state] of [
    [undefined, "not-configured"],
    ["unconfigured", "not-configured"],
    ["invalid", "config-invalid"],
    ["keys-required", "keys-required"],
  ]) {
    const render = createRenderStatus({ status, service: { health } });
    assert.equal(render.state, state, String(status));
    assert.equal(render.absentReason, state, String(status));
    assert.deepEqual(await render.read(), {
      configured: false,
      state,
      reachable: null,
      reason: state,
    });
    assert.ok(Object.isFrozen(render));
  }
});

test("DG-382 render status: a configured service is reachable only when its health check answered ready", async () => {
  const configured = (health) =>
    createRenderStatus({ status: "configured", service: { health } });
  const signal = new AbortController().signal;
  let seen;
  const ready = configured(async ({ signal: s }) => {
    seen = s;
    return { ok: true, ready: true };
  });
  assert.equal(ready.absentReason, "not-configured");
  assert.deepEqual(await ready.read({ signal }), {
    configured: true,
    state: "configured",
    reachable: true,
  });
  assert.equal(seen, signal);
  assert.deepEqual(
    await configured(async () => ({ ok: true, ready: false })).read(),
    {
      configured: true,
      state: "configured",
      reachable: false,
      reason: "browser-unavailable",
    },
  );
  for (const [error, reason] of [
    [new Error("connect ECONNREFUSED 10.0.0.7:8443"), "unreachable"],
    [
      new RenderJobError("render-unavailable", 503, {
        retryable: true,
        reason: "token-rejected",
      }),
      "token-rejected",
    ],
    [
      new RenderJobError("render-unavailable", 503, {
        retryable: true,
        reason: "wrong-endpoint",
      }),
      "wrong-endpoint",
    ],
  ]) {
    const answer = await configured(async () => {
      throw error;
    }).read();
    assert.deepEqual(answer, {
      configured: true,
      state: "configured",
      reachable: false,
      reason,
    });
    assert.doesNotMatch(JSON.stringify(answer), /ECONNREFUSED|10\.0\.0\.7/);
  }
  // Configured, but no render path was composed.
  assert.deepEqual(await createRenderStatus({ status: "configured" }).read(), {
    configured: true,
    state: "configured",
    reachable: false,
    reason: "not-configured",
  });
});
