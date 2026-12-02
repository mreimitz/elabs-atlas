/**
 * DG-495: Your published work on Home. The figure line (zeros left out, "views in the last 30
 * days", order kept) and the strict guard of `GET /api/v1/me/published` with its client call.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  errorBody,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const run = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await run("src/managed/home/published-model.ts");
const ui = await run("scripts/tests/helpers/home-entry.ts");
const { parseRoute, toHash } = await run("src/routes/use-hash.ts");

const row = (over = {}) => ({
  documentId: uuid(),
  title: "Payments platform",
  kind: "diagram",
  views30d: 112,
  mcpReads30d: 9,
  openComments: 2,
  usedIn: 3,
  ...over,
});

test("the figure line reads views in the last 30 days, open comments, then used in", () => {
  assert.equal(
    model.publishedFigureLine(row()),
    "112 views in the last 30 days · 2 open comments · used in 3 assets",
  );
});

test("a figure of zero is left out of the line, the order of the others kept", () => {
  assert.equal(
    model.publishedFigureLine(row({ views30d: 0 })),
    "2 open comments · used in 3 assets",
  );
  assert.equal(
    model.publishedFigureLine(row({ openComments: 0 })),
    "112 views in the last 30 days · used in 3 assets",
  );
  assert.equal(
    model.publishedFigureLine(row({ views30d: 0, openComments: 0 })),
    "used in 3 assets",
  );
  assert.equal(
    model.publishedFigureLine(row({ openComments: 0, usedIn: 0 })),
    "112 views in the last 30 days",
  );
});

test("all figures zero gives no line, so the row is the title alone", () => {
  assert.equal(
    model.publishedFigureLine(row({ views30d: 0, openComments: 0, usedIn: 0 })),
    null,
  );
  assert.deepEqual(
    model.publishedFigureParts(
      row({ views30d: 0, openComments: 0, usedIn: 0 }),
    ),
    [],
  );
});

test("MCP reads are not part of the line and one reads in the singular", () => {
  assert.equal(
    model.publishedFigureLine(
      row({ views30d: 1, openComments: 1, usedIn: 1, mcpReads30d: 500 }),
    ),
    "1 view in the last 30 days · 1 open comment · used in 1 asset",
  );
});

test("the guard reads the contract's rows and refuses anything else", () => {
  const ok = { items: [row(), row({ views30d: 0 })] };
  assert.deepEqual(ui.parsePublishedWorkList(ok), ok);
  assert.deepEqual(ui.parsePublishedWorkList({ items: [] }), { items: [] });
  for (const value of [
    {},
    { items: [{ ...row(), extra: 1 }] },
    { items: [row({ views30d: -1 })] },
    { items: [row({ usedIn: 1.5 })] },
    { items: [row({ kind: "x" })] },
    { items: [{ ...row(), title: undefined }] },
    { items: Array.from({ length: 11 }, () => row()) },
    { items: [], more: 1 },
    [],
    null,
  ])
    assert.throws(
      () => ui.parsePublishedWorkList(value),
      JSON.stringify(value)?.slice(0, 80),
    );
});

test("listMyPublished reads GET /me/published, with limit, and refuses a malformed answer", async () => {
  const answers = [
    respond(200, { items: [row()] }),
    respond(200, { items: [row({ kind: "x" })] }),
    respond(401, errorBody("unauthenticated")),
  ];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/me/published": () => answers.shift(),
    "GET /api/v1/me/published?limit=2": () => respond(200, { items: [] }),
  });
  const client = ui.createManagedClient(fetcher);
  assert.equal((await client.listMyPublished()).items.length, 1);
  await assert.rejects(client.listMyPublished(), { code: "invalid-response" });
  await assert.rejects(client.listMyPublished(), { status: 401 });
  assert.deepEqual(await client.listMyPublished({ limit: 2 }), { items: [] });
  assert.deepEqual(
    calls.filter((c) => c.key.startsWith("GET /api/v1")).map((c) => c.key),
    [
      "GET /api/v1/me/published",
      "GET /api/v1/me/published",
      "GET /api/v1/me/published",
      "GET /api/v1/me/published?limit=2",
    ],
  );
});

test("Statistics leads to Settings on Activity, and the address reads back the same", () => {
  assert.deepEqual(model.STATISTICS_ROUTE, {
    kind: "settings",
    tab: "activity",
  });
  const hash = toHash(model.STATISTICS_ROUTE);
  assert.equal(hash, "#settings&tab=activity");
  assert.deepEqual(parseRoute(hash), { kind: "settings", tab: "activity" });
});
