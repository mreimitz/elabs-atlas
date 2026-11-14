import test from "node:test";
import assert from "node:assert/strict";
import { createPublicCatchUp } from "../../server/managed/public-catch-up.mjs";
import { draftsFirst } from "../../server/managed/review-services.mjs";
import { factFailure } from "../../server/managed/facts.mjs";

/**
 * Production incident 2026-11-07: the one-time Public catch-up published
 * hundreds of heads inside an administrator's Public read, so Public never
 * loaded, and each later administrator read started another run beside it.
 * The read now waits only for the decision; the publishing runs in the
 * background, one run at a time.
 */

/** A review service whose run is decided at once and published on release. */
function slowReview(pending = 3) {
  const calls = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  return {
    calls,
    release: () => release(),
    reviewServices: {
      async publishUnpublishedPublic({ actor, requestId, started }) {
        calls.push([actor.id, typeof requestId]);
        started(pending);
        await gate;
        return { published: pending, failed: 0, stuck: [], skipped: null };
      },
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the Public read does not wait for the catch-up's publishing", async () => {
  const review = slowReview();
  const logged = [];
  const catchUp = createPublicCatchUp({
    reviewServices: review.reviewServices,
    logger: (entry) => logged.push(entry),
    publishBlock: () => ({}),
    clock: () => 1000,
  });
  const answered = await Promise.race([
    catchUp.start({ id: "admin" }).then(() => "answered"),
    new Promise((resolve) => setTimeout(() => resolve("waited"), 500)),
  ]);
  assert.equal(answered, "answered");
  assert.deepEqual(logged, [{ event: "public-catch-up-started", pending: 3 }]);

  // A second administrator read while it runs starts no second run.
  await catchUp.start({ id: "admin" });
  await catchUp.start({ id: "other-admin" });
  assert.deepEqual(review.calls, [["admin", "string"]]);

  review.release();
  await catchUp.idle();
  assert.deepEqual(logged.at(-1), {
    event: "public-catch-up",
    published: 3,
    failed: 0,
    durationMs: 0,
  });
  // Once per start: a finished run is not started again.
  await catchUp.start({ id: "admin" });
  await settle();
  assert.equal(review.calls.length, 1);
});

test("a skipped or failed catch-up is left for a later read", async () => {
  const outcomes = [
    { skipped: "not-administrator", published: 0, failed: 0 },
    "boom",
    { skipped: "starter-run", published: 0, failed: 0 },
    {
      skipped: null,
      published: 1,
      failed: 1,
      stuck: [{ documentId: "d1", error: { code: "dependency-unpublished" } }],
    },
  ];
  const logged = [];
  let calls = 0;
  const catchUp = createPublicCatchUp({
    reviewServices: {
      async publishUnpublishedPublic({ started }) {
        const outcome = outcomes[calls++];
        if (outcome === "boom")
          throw Object.assign(new Error("x"), { code: "unavailable" });
        if (!outcome.skipped) started(2);
        return outcome;
      },
    },
    logger: (entry) => logged.push(entry),
    publishBlock: (error) => ({ code: error.code }),
    clock: () => 5,
  });
  for (let read = 0; read < 5; read++) {
    await catchUp.start({ id: "admin" });
    await catchUp.idle();
  }
  assert.equal(calls, 4);
  assert.deepEqual(logged, [
    { event: "public-catch-up-failed", code: "unavailable" },
    { event: "public-catch-up-started", pending: 2 },
    { event: "public-catch-up", published: 1, failed: 1, durationMs: 0 },
    {
      event: "public-catch-up-stuck",
      documentId: "d1",
      code: "dependency-unpublished",
    },
  ]);
});

test("a catch-up paused before its administrator's evidence ends is continued by a later read", async () => {
  // Production 2026-11-07: the run kept one administrator's evidence past
  // its end, and the 44 heads after that point were refused and logged
  // stuck, for good, until the next restart.
  const outcomes = [
    { skipped: null, published: 3, failed: 0, stuck: [], paused: { left: 2 } },
    { skipped: null, published: 2, failed: 0, stuck: [] },
  ];
  const logged = [];
  const actors = [];
  const catchUp = createPublicCatchUp({
    reviewServices: {
      async publishUnpublishedPublic({ actor, started }) {
        actors.push(actor.id);
        started(5);
        return outcomes[actors.length - 1];
      },
    },
    logger: (entry) => logged.push(entry),
    publishBlock: (error) => ({ code: error.code }),
    clock: () => 7,
  });
  for (const id of ["admin", "admin-later", "admin-again"]) {
    await catchUp.start({ id });
    await catchUp.idle();
  }
  assert.deepEqual(actors, ["admin", "admin-later"]);
  assert.deepEqual(logged, [
    { event: "public-catch-up-started", pending: 5 },
    { event: "public-catch-up-paused", published: 3, left: 2, durationMs: 0 },
    { event: "public-catch-up-started", pending: 5 },
    { event: "public-catch-up", published: 2, failed: 0, durationMs: 0 },
  ]);
});

test("each head's try is logged with its refusal's failing check and its timing", async () => {
  // Production 2026-11-07: a run published none of 54 heads for 8 minutes
  // and, paused, kept none of their refusals.
  const logged = [];
  let budget;
  try {
    factFailure("read-budget-exceeded");
  } catch (error) {
    budget = error;
  }
  const catchUp = createPublicCatchUp({
    reviewServices: {
      async publishUnpublishedPublic({ started, tried }) {
        started(2);
        tried({ documentId: "d1", published: true, waitMs: 0, durationMs: 4 });
        tried({
          documentId: "d2",
          published: false,
          error: budget,
          waitMs: 3,
          durationMs: 9,
        });
        return {
          skipped: null,
          published: 1,
          failed: 0,
          stuck: [],
          paused: { left: 1 },
        };
      },
    },
    logger: (entry) => logged.push(entry),
    publishBlock: (error) => ({ code: error.code }),
    clock: () => 7,
  });
  await catchUp.start({ id: "admin" });
  await catchUp.idle();
  const heads = logged.filter((e) => e.event === "public-catch-up-head");
  assert.deepEqual(heads[0], {
    event: "public-catch-up-head",
    documentId: "d1",
    outcome: "published",
    waitMs: 0,
    durationMs: 4,
  });
  const { cause, ...refused } = heads[1];
  assert.deepEqual(refused, {
    event: "public-catch-up-head",
    documentId: "d2",
    outcome: "refused",
    waitMs: 3,
    durationMs: 9,
    code: "read-budget-exceeded",
  });
  assert.equal(cause[0].code, "read-budget-exceeded");
  assert.match(cause[0].frame, /managed-public-catch-up\.test\.mjs:\d+$/);
});

test("the catch-up takes each head after the pending drafts it names", () => {
  // Production 2026-11-07: a head taken before the drafts it names
  // published them all in its own transaction and ran out of its read
  // budget (10 heads stuck with read-budget-exceeded).
  const item = (id, pins = []) => ({ id, kind: "doc", pins });
  const ids = (list) => list.map((i) => i.id);
  assert.deepEqual(
    ids(
      draftsFirst([
        item("page", ["figure", "elsewhere"]),
        item("figure", ["icon"]),
        item("other"),
        item("icon"),
      ]),
    ),
    ["icon", "figure", "page", "other"],
  );
  // Heads that name each other publish together either way: each is
  // listed once.
  assert.deepEqual(
    ids(draftsFirst([item("guide", ["product"]), item("product", ["guide"])])),
    ["product", "guide"],
  );
  assert.deepEqual(ids(draftsFirst([item("a"), item("b")])), ["a", "b"]);
});

test("a composition without review services starts nothing", async () => {
  const catchUp = createPublicCatchUp({
    reviewServices: null,
    logger: () => {
      throw new Error("never logs");
    },
    publishBlock: () => ({}),
  });
  await catchUp.start({ id: "admin" });
  await catchUp.idle();
});
