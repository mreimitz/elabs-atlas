// DG-286 (owner, 2026-11-01): a flow that connects an element to itself and a second flow with
// the same ends in the same direction are allowed but warned about; a reply (`a -> b` beside
// `a <- b`) stays silent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const api = (
  await runnerImport(`${root}src/server-surface.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const check = (flows) =>
  api.checkText(
    `diagram: "1"\nnodes: [{id: a}, {id: b}]\nflows:\n${flows.map((f) => `  - ${f}\n`).join("")}`,
    api.ICON_NAMES,
    {},
  );
const codes = (result) =>
  result.issues
    .filter((i) => i.code === "self-flow" || i.code === "duplicate-flow")
    .map((i) => `${i.severity} ${i.code} ${i.path}`);
const errors = (result) => result.issues.filter((i) => i.severity === "error");

test("a second flow with the same ends in the same direction warns and names its #2 id", () => {
  const result = check(["a -> b: First", "a -> b: Second"]);
  assert.deepEqual(codes(result), ["warning duplicate-flow flows[1]"]);
  const message = result.issues.find(
    (i) => i.code === "duplicate-flow",
  ).message;
  assert.match(message, /"a -> b" is already drawn/);
  assert.match(message, /"a->b#2"/);
  assert.deepEqual(errors(result), [], "a warning only: Save still works");
  assert.deepEqual(
    result.spec.edges.map((e) => e.id),
    ["a->b", "a->b#2"],
  );
});

test("a reply arrow is not a duplicate: a -> b beside a <- b stays silent", () => {
  assert.deepEqual(codes(check(["a -> b: Ask", "a <- b: Answer"])), []);
  assert.deepEqual(
    codes(
      check([
        "{ from: a, to: b, label: Ask }",
        "{ from: a, to: b, direction: back, label: Answer }",
      ]),
    ),
    [],
  );
});

test("the same direction written in both forms is still a duplicate; its id counts the reply too", () => {
  const result = check(["a -> b", "a <- b", "{ from: a, to: b }"]);
  assert.deepEqual(codes(result), ["warning duplicate-flow flows[2]"]);
  assert.match(
    result.issues.find((i) => i.code === "duplicate-flow").message,
    /"a->b#3"/,
  );
});

test("a flow that connects an element to itself warns", () => {
  const result = check(["a -> a: Retries"]);
  assert.deepEqual(codes(result), ["warning self-flow flows[0]"]);
  assert.match(
    result.issues.find((i) => i.code === "self-flow").message,
    /connects "a" to itself/,
  );
  assert.deepEqual(errors(result), [], "a warning only: Save still works");
});
