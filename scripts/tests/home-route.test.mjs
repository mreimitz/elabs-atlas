import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { parseRoute, toHash } = (
  await runnerImport(`${root}/src/routes/use-hash.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("legacy catalog and icon links enter the same browser collection", () => {
  for (const hash of [
    "#catalog",
    "#catalog/aws",
    "#catalog/aws/lambda",
    "#icons/aws",
  ]) {
    const route = parseRoute(hash);
    assert.equal(route.kind, "catalog");
    assert.equal(route.browser.collection, "catalog");
  }
  assert.equal(parseRoute("#catalog/aws/lambda").entry, "lambda");
  assert.equal(parseRoute("#catalog/aws/lambda").vendor, "aws");
  assert.equal(
    toHash({ kind: "catalog", vendor: "aws", entry: "lambda" }),
    "#catalog/aws/lambda",
  );
});

test("browser hash retains collection, folder, query, vendor, sort, and page", () => {
  const hash =
    "#home&collection=components&folder=team%2Fshared&q=fraud+api&vendor=aws&sort=name&page=3";
  const route = parseRoute(hash);
  assert.equal(route.kind, "home");
  assert.deepEqual(
    {
      collection: route.browser.collection,
      folder: route.browser.folder,
      query: route.browser.query,
      vendor: route.browser.vendor,
      sort: route.browser.sort,
      page: route.browser.page,
    },
    {
      collection: "components",
      folder: "team/shared",
      query: "fraud api",
      vendor: "aws",
      sort: "name",
      page: 3,
    },
  );
  assert.equal(toHash(route), hash);
});

test("catalog preview links preserve their background browse context, including default filters", () => {
  for (const origin of [
    "#home&collection=catalog&vendor=acme&sort=name",
    "#home&collection=catalog&sort=name&page=3",
    "#home&q=analytics&sort=modified",
    "#home&collection=catalog&vendor=aws&type=product&tag=compute&q=cloud&page=2",
    "#home",
  ]) {
    const background = parseRoute(origin).browser;
    const preview = parseRoute(
      toHash({
        kind: "catalog",
        vendor: "acme",
        entry: "automl",
        browser: background,
      }),
    );
    assert.equal(preview.vendor, "acme");
    assert.equal(preview.entry, "automl");
    assert.deepEqual(preview.browser, background, origin);
    assert.equal(
      toHash({ kind: "home", browser: preview.browser }),
      toHash(parseRoute(origin)),
    );
  }
});

test("direct catalog entry links default the background grid to the entry vendor", () => {
  assert.equal(parseRoute("#catalog/acme/automl").browser.vendor, "acme");
  // Explicit all-vendors context must override that default after reload or sharing.
  assert.equal(
    parseRoute("#catalog/acme/automl&collection=catalog&vendor=").browser
      .vendor,
    "",
  );
});

test("nested catalog links retain the full reference and background folder", () => {
  const hash =
    "#catalog/acme/analytics/ai/automl&collection=catalog&folder=acme%2Fanalytics%2Fai&vendor=acme&sort=name";
  const route = parseRoute(hash);
  assert.equal(route.entry, "analytics/ai/automl");
  assert.equal(route.browser.folder, "acme/analytics/ai");
  assert.equal(toHash(route), hash);
});

test("a deliberately empty workspace roundtrips without reopening Home", () => {
  assert.deepEqual(parseRoute("#workspace"), { kind: "empty" });
  assert.equal(toHash({ kind: "empty" }), "#workspace");
  assert.equal(parseRoute("#home").kind, "home");
});
