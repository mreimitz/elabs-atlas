import test from "node:test";
import assert from "node:assert/strict";
import {
  createMoveServices,
  MAX_LIVE_MOVE_PREVIEWS_PER_ACTOR,
} from "../../server/managed/move-services.mjs";
import { randomUUID } from "node:crypto";
test("preview TTL configuration has bounded short lifetime and cannot accept unbounded storage authority", () => {
  for (const previewTtlMs of [0, -1, 300001, Infinity, "120000"])
    assert.throws(() =>
      createMoveServices({ store: {}, tenantId: randomUUID(), previewTtlMs }),
    );
  assert.ok(
    createMoveServices({
      store: {},
      tenantId: randomUUID(),
      previewTtlMs: 300000,
    }),
  );
});
test("the per-actor live preview cap is a bounded positive integer", () => {
  for (const maxLivePreviews of [0, -1, 1001, 1.5, Infinity, "50"])
    assert.throws(() =>
      createMoveServices({
        store: {},
        tenantId: randomUUID(),
        maxLivePreviews,
      }),
    );
  for (const maxLivePreviews of [1, 50, 1000])
    assert.ok(
      createMoveServices({
        store: {},
        tenantId: randomUUID(),
        maxLivePreviews,
      }),
    );
  assert.equal(MAX_LIVE_MOVE_PREVIEWS_PER_ACTOR, 50);
});
