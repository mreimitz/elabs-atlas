import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { EventEmitter } from "node:events";
import { buildIllustration } from "../../src/illustration/authoring/index.mjs";
import {
  createIllustrationBuildServices,
  ILLUSTRATION_BUILD_LIMITS,
  preflightIllustrationInput,
} from "../../server/managed/illustration-build-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { drawingPalette } from "../../src/themes/drawing-palette.mjs";

const actor = { tenantId: "tenant", id: "alice" };
const input = () => ({
  schemaVersion: "atlas-illustration-build/1",
  toolkitVersion: "1.0.0",
  themeProfile: "atlas-legacy/1",
  title: "Processor",
  source: "hosted-builder",
  parts: [{ id: "cpu", recipe: "processor", version: 1, at: [0, 0, 0] }],
});
// DG-358: the default loads the pack's backup colours with a dynamic import, whose timing depends
// on the test loader; the held-worker tests count turns, so they get the same colours directly.
// The default itself runs in managed-illustration-packaging.test.mjs.
const service = (options = {}) =>
  createIllustrationBuildServices({
    authorize: async () => {},
    palette: (profile) => drawingPalette({ profile }),
    ...options,
  });
const reason = (expected) => (error) => error.reason === expected;
function held() {
  const worker = new EventEmitter();
  let terminated = false;
  worker.terminate = async () => {
    terminated = true;
    worker.emit("exit", 1);
    return 1;
  };
  return { worker, terminated: () => terminated };
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("real worker matches pure build exactly and validates/previews without retaining artifacts", async () => {
  const calls = [];
  const s = service({ authorize: async ({ actor }) => calls.push(actor) });
  const request = { actor, input: input() };
  try {
    const built = await s.build(request);
    // The pack's colours, so the check holds under any organization pack.
    assert.deepEqual(
      built,
      buildIllustration(input(), {
        palette: drawingPalette({ profile: input().themeProfile }),
      }),
    );
    assert.equal(built.ok, true);
    assert.ok(built.sidecar.parts.length > 0);
    const preview = await s.preview(request);
    assert.deepEqual(preview, {
      ...built,
      preview: { delivery: "inline", retained: false },
    });
    assert.deepEqual(await s.validate(request), {
      valid: true,
      diagnostics: [],
    });
    assert.equal(calls.length, 6);
    assert.ok(calls.every((value) => value === actor));
    assert.ok(!("getPreview" in s));
  } finally {
    s.dispose();
  }
});

test("DG-358: the built file carries the backup colours the server's palette gives for its profile", async () => {
  const marked = {
    ink: "#010101",
    "ink-faint": "#020202",
    paper: "#030303",
    wash: "#040404",
    shade: "#050505",
    accent: "#060606",
    "accent-2": "#070707",
  };
  const asked = [];
  const s = service({
    palette: async (profile) => {
      asked.push(profile);
      return marked;
    },
  });
  try {
    const built = await s.build({ actor, input: input() });
    assert.equal(built.ok, true);
    assert.deepEqual(asked, ["atlas-legacy/1"]);
    assert.ok(
      built.svg.includes("var(--ink, #010101)"),
      "palette reaches the worker",
    );
    assert.deepEqual(built.sidecar.authoring.palette, marked);
  } finally {
    s.dispose();
  }
  const broken = service({
    palette: async () => {
      throw new Error("/private/theme");
    },
  });
  try {
    await assert.rejects(
      broken.build({ actor, input: input() }),
      (error) =>
        error.reason === "unavailable" && !error.message.includes("/private"),
    );
    // A failed palette releases its slot.
    assert.equal((await service().build({ actor, input: input() })).ok, true);
  } finally {
    broken.dispose();
  }
});

test("authorization precedes input inspection or worker allocation; revocation discards result", async () => {
  let allocations = 0;
  const s = service({
    authorize: async () => {
      throw new StoreError("authentication-required");
    },
    workerFactory: () => {
      allocations++;
    },
  });
  await assert.rejects(s.build({ actor, input: null }), {
    code: "authentication-required",
  });
  assert.equal(allocations, 0);
  let n = 0;
  const revoked = service({
    authorize: async () => {
      if (++n === 2) throw new StoreError("authentication-required");
    },
  });
  await assert.rejects(revoked.preview({ actor, input: input() }), {
    code: "authentication-required",
  });
  s.dispose();
  revoked.dispose();
});

test("closed recipes reject code, paths, URLs, references, revisions and unknown versions before worker", async () => {
  let allocations = 0;
  const s = service({
    workerFactory: () => {
      allocations++;
      throw Error("must not allocate");
    },
  });
  for (const extra of [
    { code: "process.exit()" },
    { url: "https://example.test/private" },
    { file: "/etc/passwd" },
    { documentId: "other-person" },
    { expectedRevisionId: "stale" },
    { schemaVersion: "future" },
    { toolkitVersion: "0.0.0" },
    { parts: [{ id: "x", recipe: "shell", version: 1, at: [0, 0, 0] }] },
  ]) {
    const result = await s.build({ actor, input: { ...input(), ...extra } });
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.length);
  }
  assert.equal(allocations, 0);
  s.dispose();
});

test("preflight bounds UTF8, nesting, node count and getters before serialization/allocation", async () => {
  let allocations = 0;
  let invoked = false;
  const s = service({
    workerFactory: () => {
      allocations++;
    },
  });
  let deep = {};
  for (let i = 0; i < 15; i++) deep = { a: deep };
  const getter = {
    get payload() {
      invoked = true;
      throw Error("getter");
    },
  };
  const cycle = {};
  cycle.self = cycle;
  for (const bad of [
    deep,
    getter,
    cycle,
    { s: "界".repeat(20000) },
    { many: Array(2100).fill(0) },
    { bad: Infinity },
    { f: () => {} },
    JSON.parse('{"__proto__":{}}'),
  ]) {
    await assert.rejects(
      s.build({ actor, input: bad }),
      reason("invalid-input"),
    );
  }
  assert.equal(invoked, false);
  assert.equal(allocations, 0);
  const hidden = {};
  Object.defineProperty(hidden, "toJSON", {
    value: () => {
      invoked = true;
    },
  });
  assert.throws(
    () => preflightIllustrationInput(hidden),
    reason("invalid-input"),
  );
  assert.equal(invoked, false);
  const hiddenGetter = {};
  Object.defineProperty(hiddenGetter, "x", {
    get() {
      invoked = true;
      return null;
    },
  });
  assert.throws(
    () => preflightIllustrationInput(hiddenGetter),
    reason("invalid-input"),
  );
  assert.throws(
    () => preflightIllustrationInput({ [Symbol("hidden")]: 1 }),
    reason("invalid-input"),
  );
  assert.equal(invoked, false);
  s.dispose();
});

test("global and per-person admission spans adapters and credentials, with no queue", async () => {
  const a = held(),
    b = held();
  const s = service({ workerFactory: () => a.worker });
  const other = service({ workerFactory: () => b.worker });
  const one = s.build({ actor, input: input() });
  const oneEnded = assert.rejects(one, reason("cancelled"));
  await turn();
  await assert.rejects(
    other.build({
      actor: { ...actor, sessionId: "another-key" },
      input: input(),
    }),
    reason("busy"),
  );
  const two = other.build({ actor: { ...actor, id: "bob" }, input: input() });
  const twoEnded = assert.rejects(two, reason("cancelled"));
  await turn();
  await assert.rejects(
    other.build({ actor: { ...actor, id: "charlie" }, input: input() }),
    reason("busy"),
  );
  s.dispose();
  other.dispose();
  await Promise.all([oneEnded, twoEnded]);
  assert.ok(a.terminated() && b.terminated());
});

test("DG-358: admission holds its slot while the backup colours load", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const h = held();
  const s = service({
    palette: async () => {
      await gate;
      return drawingPalette();
    },
    workerFactory: () => h.worker,
  });
  const one = s.build({ actor, input: input() });
  const oneEnded = assert.rejects(one, reason("cancelled"));
  // Same person, while the first call still waits for its colours: one slot per person.
  await assert.rejects(s.build({ actor, input: input() }), reason("busy"));
  release();
  await turn();
  s.dispose();
  await oneEnded;
  assert.ok(h.terminated());
});

test("DG-358: disposal while the backup colours load cancels the call", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let allocations = 0;
  const s = service({
    palette: async () => {
      await gate;
      return drawingPalette();
    },
    workerFactory: () => {
      allocations++;
      return held().worker;
    },
  });
  const pending = s.build({ actor, input: input() });
  const ended = assert.rejects(pending, reason("cancelled"));
  await turn();
  s.dispose();
  release();
  await ended;
  assert.equal(allocations, 0);
});

test("real CPU-bound worker is terminated on timeout; next call gets its slot", async () => {
  let worker;
  const s = service({
    timeoutMs: 30,
    workerFactory: () =>
      (worker = new Worker(new URL("data:text/javascript,while(true){}"), {
        resourceLimits: { maxOldGenerationSizeMb: 16 },
      })),
  });
  await assert.rejects(s.build({ actor, input: input() }), reason("timeout"));
  assert.equal(worker.threadId, -1);
  s.dispose();
  const next = service();
  try {
    assert.equal((await next.build({ actor, input: input() })).ok, true);
  } finally {
    next.dispose();
  }
});

test("abort before and during work cleans worker; disposal refuses future work", async () => {
  let allocations = 0;
  const h = held();
  const s = service({
    workerFactory: () => {
      allocations++;
      return h.worker;
    },
  });
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    s.build({ actor, input: input(), signal: aborted.signal }),
    reason("cancelled"),
  );
  assert.equal(allocations, 0);
  const controller = new AbortController();
  const pending = s.build({ actor, input: input(), signal: controller.signal });
  const ended = assert.rejects(pending, reason("cancelled"));
  await turn();
  controller.abort();
  await ended;
  assert.ok(h.terminated());
  s.dispose();
  await assert.rejects(
    s.build({ actor, input: input() }),
    reason("unavailable"),
  );
});

test("worker start/error/exit and oversized envelope fail closed without leaking internals", async () => {
  for (const event of ["throw", "error", "exit", "oversize"]) {
    const h = held();
    const s = service({
      workerFactory: () => {
        if (event === "throw") throw Error("/private/secret");
        setImmediate(() => {
          if (event === "error")
            h.worker.emit("error", Error("/private/secret"));
          if (event === "exit") h.worker.emit("exit", 1);
          if (event === "oversize")
            h.worker.emit("message", {
              result: {
                ok: true,
                svg: "x".repeat(ILLUSTRATION_BUILD_LIMITS.resultBytes + 1),
              },
            });
        });
        return h.worker;
      },
    });
    await assert.rejects(
      s.build({ actor, input: input() }),
      (e) =>
        e.reason === (event === "oversize" ? "output" : "unavailable") &&
        !e.message.includes("secret"),
    );
    s.dispose();
  }
});
