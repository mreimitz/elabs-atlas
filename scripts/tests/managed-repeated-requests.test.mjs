/**
 * DG-81 step 4: docs/managed-repeated-requests.md records what a repeated
 * write does. These tests hold that page to schema/managed-api.v1.json: every
 * POST, PUT, PATCH and DELETE operation either declares `Idempotency-Key` or
 * `If-Match` there, or is listed on the page exactly once under one of its
 * three groups, so a new write cannot land without its repeat being decided.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const contract = JSON.parse(
  readFileSync(new URL("schema/managed-api.v1.json", root), "utf8"),
);
const page = readFileSync(
  new URL("docs/managed-repeated-requests.md", root),
  "utf8",
);

const WRITES = new Set(["post", "put", "patch", "delete"]);
const GROUPS = [
  "Safe to repeat",
  "Refused when repeated",
  "Repeated: a second record or email",
];

const headerNames = (operation) =>
  (operation.parameters ?? []).map((parameter) => {
    const ref = parameter.$ref;
    if (!ref) return parameter.name;
    const name = ref.split("/").pop();
    return contract.components.parameters[name].name;
  });

const writes = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => WRITES.has(method))
    .map(([method, operation]) => ({
      id: operation.operationId,
      route: `${method.toUpperCase()} ${path}`,
      status: operation["x-status"],
      headers: headerNames(operation),
    })),
);

const keyed = writes.filter((w) => w.headers.includes("Idempotency-Key"));
const preconditioned = writes.filter(
  (w) => !keyed.includes(w) && w.headers.includes("If-Match"),
);
const unprotected = writes.filter(
  (w) => !keyed.includes(w) && !preconditioned.includes(w),
);

/** The `- \`operationId\`: …` entries under one `## ` heading of the page. */
function section(heading) {
  const start = page.indexOf(`\n## ${heading}\n`);
  assert.notEqual(start, -1, `the page has a "${heading}" section`);
  const end = page.indexOf("\n## ", start + 1);
  const body = page.slice(start, end === -1 ? undefined : end);
  return [
    ...body.matchAll(/^- `([A-Za-z]+)`: ([\s\S]*?)(?=\n- |\n\n|$)/gm),
  ].map((m) => ({ id: m[1], text: m[2].replace(/\s+/g, " ") }));
}

test("every operation id in the contract is unique, so the page can name each by it", () => {
  const ids = writes.map((w) => w.id);
  assert.ok(ids.every((id) => typeof id === "string" && id.length > 0));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(writes.length > 100, "the contract still lists its writes");
});

test("the keyed operations the page names are exactly the contract's", () => {
  const start = page.indexOf("- **`Idempotency-Key`.**");
  const end = page.indexOf("\n- **", start + 1);
  const named = [...page.slice(start, end).matchAll(/`([a-z][A-Za-z]+)`/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(named.sort(), keyed.map((w) => w.id).sort());
});

test("every write without a key or If-Match is listed exactly once, and nothing else is", () => {
  const listed = GROUPS.flatMap((heading) =>
    section(heading).map((entry) => ({ ...entry, heading })),
  );
  const counts = new Map();
  for (const entry of listed)
    counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  const twice = [...counts].filter(([, n]) => n > 1).map(([id]) => id);
  assert.deepEqual(twice, [], "listed more than once");
  const expected = unprotected.map((w) => w.id).sort();
  const missing = expected.filter((id) => !counts.has(id));
  assert.deepEqual(
    missing,
    [],
    "a write whose repeat the page does not decide",
  );
  const extra = [...counts.keys()].filter((id) => !expected.includes(id));
  assert.deepEqual(
    extra,
    [],
    "listed, but unknown or protected by a header in the contract",
  );
  for (const entry of listed)
    assert.ok(entry.text.trim().length > 0, `${entry.id} says what happens`);
});

test("an operation the contract only targets says so on the page", () => {
  const listed = new Map(
    GROUPS.flatMap((heading) => section(heading)).map((e) => [e.id, e.text]),
  );
  for (const w of unprotected) {
    const target = w.status === "target-only";
    assert.equal(
      /\(target only\)/.test(listed.get(w.id)),
      target,
      `${w.id} (${w.route}) is ${w.status}`,
    );
  }
});
