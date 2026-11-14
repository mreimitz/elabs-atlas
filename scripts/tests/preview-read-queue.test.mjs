import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { createPreviewReadQueue } = (
  await runnerImport(`${root}src/home/preview-read-queue.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("preview reads stay bounded while queued cancelled cards never read", async () => {
  const queue = createPreviewReadQueue(2);
  const first = deferred();
  const second = deferred();
  const started = [];
  const a = queue(
    async () => {
      started.push("a");
      await first.promise;
      return "a";
    },
    () => true,
  );
  const b = queue(
    async () => {
      started.push("b");
      await second.promise;
      return "b";
    },
    () => true,
  );
  let current = true;
  const cancelled = queue(
    async () => {
      started.push("cancelled");
    },
    () => current,
  );
  const c = queue(
    async () => {
      started.push("c");
      return "c";
    },
    () => true,
  );
  await tick();
  assert.deepEqual(started, ["a", "b"]);
  current = false;
  first.resolve();
  assert.equal(await a, "a");
  assert.equal(await cancelled, null);
  assert.equal(await c, "c");
  assert.deepEqual(started, ["a", "b", "c"]);
  second.resolve();
  assert.equal(await b, "b");
});

test("failed preview read releases its slot for the next card", async () => {
  const queue = createPreviewReadQueue(1);
  const first = deferred();
  const failed = queue(
    async () => {
      await first.promise;
      throw new Error("unreadable");
    },
    () => true,
  );
  const next = queue(
    async () => "ready",
    () => true,
  );
  const rejected = assert.rejects(failed, /unreadable/);
  first.resolve();
  await rejected;
  assert.equal(await next, "ready");
});
