import test from "node:test";
import assert from "node:assert/strict";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";

// A static tool with no output schema, whose run each test replaces
// (spec_guide until DG-333 folded it into the guide facade).
const baseTool = () =>
  createManagedTools({}).find(({ name }) => name === "authoring_capabilities");
const message = {
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "authoring_capabilities", arguments: {} },
};
const context = (signal, extra = {}) => ({
  actor: {},
  bodyBytes: 100,
  requestId: "test-request",
  signal,
  ...extra,
});
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test("only opted-in compute receives the real disconnect signal, including pre-abort", async () => {
  for (const preAbort of [false, true]) {
    const controller = new AbortController();
    if (preAbort) controller.abort();
    const started = deferred();
    let received;
    const protocol = createMcpProtocol({
      tools: [
        {
          ...baseTool(),
          cancelOnDisconnect: true,
          run: async ({ signal }) => {
            received = signal;
            started.resolve();
            if (!signal.aborted)
              await new Promise((resolve) =>
                signal.addEventListener("abort", resolve, { once: true }),
              );
            return { cancelled: signal.aborted };
          },
        },
      ],
    });
    const pending = protocol.request(message, context(controller.signal));
    await started.promise;
    controller.abort();
    const response = await pending;
    assert.equal(received, controller.signal);
    assert.equal(JSON.parse(response.result.content[0].text).cancelled, true);
  }
});

test("disconnect does not cancel ordinary reads or writes; writes finish and audit", async () => {
  for (const write of [false, true]) {
    const controller = new AbortController();
    const started = deferred();
    const finish = deferred();
    const logs = [];
    let completed = false;
    const protocol = createMcpProtocol({
      tools: [
        {
          ...baseTool(),
          write,
          run: async (args) => {
            assert.equal(Object.hasOwn(args, "signal"), false);
            started.resolve();
            await finish.promise;
            completed = true;
            return { completed };
          },
        },
      ],
    });
    const pending = protocol.request(
      message,
      context(controller.signal, { logger: (entry) => logs.push(entry) }),
    );
    await started.promise;
    controller.abort();
    assert.equal(completed, false);
    finish.resolve();
    const response = await pending;
    assert.equal(JSON.parse(response.result.content[0].text).completed, true);
    assert.equal(
      logs.filter(({ event }) => event === "command-audited").length,
      write ? 1 : 0,
    );
  }
});

test("a disconnected write past its budget retains work until completion and audits once", async () => {
  const controller = new AbortController();
  const started = deferred();
  const finish = deferred();
  const kept = [];
  const logs = [];
  let completed = false;
  const protocol = createMcpProtocol({
    callBudgetMs: 20,
    tools: [
      {
        ...baseTool(),
        write: true,
        run: async (args) => {
          assert.equal(Object.hasOwn(args, "signal"), false);
          started.resolve();
          await finish.promise;
          completed = true;
          return { completed };
        },
      },
    ],
  });
  const pending = protocol.request(
    message,
    context(controller.signal, {
      keep: (work) => kept.push(work),
      logger: (entry) => logs.push(entry),
    }),
  );
  await started.promise;
  controller.abort();
  const response = await pending;
  assert.equal(JSON.parse(response.result.content[0].text).code, "timed-out");
  assert.equal(completed, false);
  assert.equal(kept.length, 1);
  finish.resolve();
  await Promise.all(kept);
  assert.equal(completed, true);
  assert.equal(
    logs.filter(({ event }) => event === "command-audited").length,
    1,
  );
});

test("registration rejects cancellation for writes, unspecified mutability, or invalid flags", () => {
  for (const overrides of [
    { write: true, cancelOnDisconnect: true },
    { write: undefined, cancelOnDisconnect: true },
    { cancelOnDisconnect: "true" },
  ])
    assert.throws(
      () => createMcpProtocol({ tools: [{ ...baseTool(), ...overrides }] }),
      /Invalid MCP tool/,
    );
});
