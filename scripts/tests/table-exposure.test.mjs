/**
 * DG-588: the one question before Public shows another row of a private table. The server's
 * refusal, as raw JSON, goes through the real client to the real dialog: yes sends the same rows
 * again with `confirm`, no and closing send nothing more, and without a page to ask on the write
 * stays refused.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-exposure.test.mjs
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const m = (
  await runnerImport(`${root}scripts/tests/helpers/table-exposure-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const refusal = () =>
  reply(409, {
    error: "This would show rows of a private table in Public.",
    code: "needs-confirmation",
    requestId: "req-1",
    shows: [
      {
        documentId: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
        title: "Suppliers",
        columns: ["Name", "Phone"],
        rows: [{ id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31", text: "East" }],
        count: 1,
      },
    ],
  });
function server(...answers) {
  const bodies = [];
  const transport = m.createTableTransport(async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: "t".repeat(40) });
    bodies.push(JSON.parse(init.body));
    const next = answers.shift();
    assert.ok(next, "unexpected request");
    return next;
  });
  return { bodies, transport };
}
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  });
const dialog = () => document.querySelector('[data-slot="table-exposure-ask"]');
const press = async (name) => {
  const button = [...dialog().querySelectorAll("button")].find(
    (b) => b.textContent === name,
  );
  assert.ok(button, name);
  await act(async () => button.click());
  await settle();
};
async function page() {
  const host = document.createElement("div");
  document.body.append(host);
  const drawn = createRoot(host);
  await act(async () => drawn.render(h(m.ExposureAsk)));
  return async () => {
    await act(async () => drawn.unmount());
    host.remove();
  };
}
const ROWS = [{ rowId: "r-1", version: 3, cells: { sup: "East" } }];

test("yes sends the same rows again, once, with confirm", async () => {
  const close = await page();
  const { bodies, transport } = server(
    refusal(),
    reply(200, { rows: [{ id: "r-1", version: 4 }] }),
  );
  const done = m.patchRows("t-1", ROWS, transport);
  await settle();
  assert.match(dialog().textContent, /Show East in Public\?/);
  assert.match(
    dialog().textContent,
    /Suppliers is private\. Everyone will see this row's Name and Phone\./,
  );
  assert.equal(bodies.length, 1);
  await press("Show");
  assert.equal((await done).get("r-1"), 4);
  assert.deepEqual(bodies, [{ rows: ROWS }, { rows: ROWS, confirm: true }]);
  assert.equal(dialog(), null);
  await close();
});

test("no sends nothing more, and says so", async () => {
  const close = await page();
  const { bodies, transport } = server(refusal());
  const done = m
    .createRows("t-1", [{ cells: { sup: "East" } }], transport)
    .then(assert.fail, (error) => error);
  await settle();
  await press("Cancel");
  const error = await done;
  assert.equal(error.code, "needs-confirmation");
  assert.equal(
    m.managedErrorMessage(error),
    "Not saved. Public shows the same rows as before.",
  );
  assert.equal(bodies.length, 1);
  await close();
});

test("two writes are asked one after the other; closing the page is a no", async () => {
  const close = await page();
  const first = server(refusal(), reply(200, { rows: [] }));
  const second = server(refusal());
  const one = m.patchRows("t-1", ROWS, first.transport);
  const two = m
    .patchRows("t-1", ROWS, second.transport)
    .then(assert.fail, (error) => error);
  await settle();
  await press("Show");
  await one;
  assert.ok(dialog(), "the second question");
  await close();
  assert.equal((await two).code, "needs-confirmation");
  assert.equal(second.bodies.length, 1);
});

test("without a page to ask on, the write stays refused", async () => {
  const { bodies, transport } = server(refusal());
  const error = await m
    .patchRows("t-1", ROWS, transport)
    .then(assert.fail, (e) => e);
  assert.equal(error.code, "needs-confirmation");
  assert.equal(bodies.length, 1);
});
