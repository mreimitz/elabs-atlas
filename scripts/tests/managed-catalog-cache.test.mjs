// DG-245: the hosted catalog's merge cache (server/managed/catalog-cache.mjs) and the search
// text index (server/catalog-core.mjs `indexForSearch`). The end-to-end proof over PostgreSQL,
// with real people, own and shared files, is in scripts/integration/hosted-catalog-routes.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  baseKeyOf,
  createCatalogCache,
  deepFreeze,
  overlayKeyOf,
} from "../../server/managed/catalog-cache.mjs";
import {
  indexForSearch,
  mergeCatalog,
  search,
} from "../../server/catalog-core.mjs";

const engine = { name: "engine-1" };
const input = (vendorText) => ({
  index: { "aws/lambda": { path: "/icons/aws/lambda.svg", label: "Lambda" } },
  iconNames: new Set(["aws/lambda", "lucide/box"]),
  vendors: new Map([["aws", vendorText]]),
  parts: new Map(),
  hierarchyText: null,
  images: {},
});
const counting = () => {
  const calls = [];
  return {
    calls,
    merge: (value) => {
      calls.push(value);
      return mergeCatalog(value);
    },
  };
};
const loaded = (key) => async () => ({ key, value: { key } });

test("the same base and overlay merge once; any other key merges again", async () => {
  const spy = counting();
  const cache = createCatalogCache({ merge: spy.merge });
  const base = await cache.base(engine, "v1", loaded("v1"));
  assert.deepEqual(base, { key: "v1" });
  const none = overlayKeyOf([]);
  const first = cache.merged(engine, "v1", none, input("lambda: {name: A}\n"));
  const again = cache.merged(engine, "v1", none, input("ignored on a hit\n"));
  assert.equal(spy.calls.length, 1);
  assert.equal(again, first);
  // A different overlay (an own file), a newer revision of it, and a new version all merge.
  const own = overlayKeyOf([
    { slot: "vendor:aws", documentId: "d1", revisionId: "r1" },
  ]);
  const ownNext = overlayKeyOf([
    { slot: "vendor:aws", documentId: "d1", revisionId: "r2" },
  ]);
  const mineView = cache.merged(
    engine,
    "v1",
    own,
    input("lambda: {name: B}\n"),
  );
  assert.equal(spy.calls.length, 2);
  assert.notEqual(mineView, first);
  assert.equal(
    first.entries.find((e) => e.name === "aws/lambda").label,
    "A",
    "the overlay-free merge never takes another overlay's entries",
  );
  cache.merged(engine, "v1", ownNext, input("lambda: {name: C}\n"));
  assert.equal(spy.calls.length, 3);
  await cache.base(engine, "v2", loaded("v2"));
  cache.merged(engine, "v2", none, input("lambda: {name: D}\n"));
  assert.equal(spy.calls.length, 4);
  // Two people with the same overlay share the merge.
  assert.equal(
    cache.merged(engine, "v1", own, input("x\n")),
    mineView,
    "same overlay, same merge",
  );
  assert.equal(spy.calls.length, 4);
});

test("the overlay key is exact and independent of placement order", () => {
  const a = { slot: "vendor:aws", documentId: "d1", revisionId: "r1" };
  const b = { slot: "parts:acme", documentId: "d2", revisionId: "r9" };
  assert.equal(overlayKeyOf([a, b]), overlayKeyOf([b, a]));
  assert.notEqual(overlayKeyOf([a]), overlayKeyOf([a, b]));
  assert.notEqual(
    overlayKeyOf([a]),
    overlayKeyOf([{ ...a, documentId: "d3" }]),
  );
  assert.notEqual(
    overlayKeyOf([a]),
    overlayKeyOf([{ ...a, slot: "parts:aws" }]),
  );
  // No separator trick can make two different overlays collide.
  assert.notEqual(
    overlayKeyOf([{ slot: "a", documentId: "b,c", revisionId: "d" }]),
    overlayKeyOf([{ slot: "a", documentId: "b", revisionId: "c,d" }]),
  );
  assert.equal(baseKeyOf(null), "release");
  assert.equal(baseKeyOf("7"), "v7");
});

test("the base is read only on a miss, and its key is the version the texts were read at", async () => {
  const cache = createCatalogCache();
  let reads = 0;
  const load = (key) => async () => {
    reads++;
    return { key, value: { key } };
  };
  await cache.base(engine, "v1", load("v1"));
  await cache.base(engine, "v1", load("v1"));
  assert.equal(reads, 1);
  // The row said v2 but a write landed before the texts were read: kept as v3, so a v2
  // reader reads again and a v3 reader does not.
  assert.deepEqual(await cache.base(engine, "v2", load("v3")), { key: "v3" });
  await cache.base(engine, "v3", load("v3"));
  assert.equal(reads, 2);
});

test("a merge is deeply frozen; the cache is bounded; an engine change drops it", async () => {
  const spy = counting();
  const cache = createCatalogCache({ limit: 2, merge: spy.merge });
  await cache.base(engine, "v1", loaded("v1"));
  const view = cache.merged(
    engine,
    "v1",
    "[]",
    input("lambda: {name: A, tags: [x], aliases: [y]}\n"),
  );
  const entry = view.entries.find((e) => e.name === "aws/lambda");
  assert.ok(Object.isFrozen(view) && Object.isFrozen(view.entries));
  assert.throws(() => {
    entry.label = "changed";
  }, TypeError);
  assert.throws(() => entry.tags.push("z"), TypeError);
  assert.throws(() => view.entries.pop(), TypeError);
  cache.merged(engine, "v1", "a", input("x: {kind: service}\n"));
  cache.merged(engine, "v1", "b", input("x: {kind: service}\n"));
  assert.equal(cache.size(), 2);
  // "[]" was the oldest and is gone.
  cache.merged(engine, "v1", "[]", input("lambda: {name: A}\n"));
  assert.equal(spy.calls.length, 4);
  // A new engine (new icon index) is a different input.
  const other = { name: "engine-2" };
  await cache.base(other, "v1", loaded("v1"));
  cache.merged(other, "v1", "[]", input("lambda: {name: A}\n"));
  assert.equal(spy.calls.length, 5);
  assert.equal(cache.size(), 1);
  // A merge for a base the cache no longer keeps is answered, not kept.
  cache.merged(other, "v9", "[]", input("lambda: {name: A}\n"));
  assert.equal(cache.size(), 1);
  assert.throws(() => createCatalogCache({ limit: 0 }), /positive limit/);
});

test("indexed search answers exactly what plain search answers", () => {
  const text = [
    "lambda: {name: Serverless Function, tags: [Compute], aliases: [FaaS]}",
    "box-thing: {kind: service, name: Gateway Box, tags: [edge, API]}",
    "store: {kind: datastore, name: Data Store, aliases: [Bucket], usableIn: [erd]}",
  ].join("\n");
  const plain = mergeCatalog({
    ...input(text),
    iconNames: new Set(["aws/lambda", "lucide/box", "lucide/database"]),
  }).entries;
  const frozen = indexForSearch(deepFreeze(structuredClone(plain)));
  for (const query of ["", "  FAAS ", "gate", "api", "edge", "nothing", "aws/"])
    for (const options of [
      {},
      { limit: 1 },
      { vendor: "aws" },
      { vendor: "lucide" },
      { usableIn: "erd" },
      { usableIn: "architecture" },
    ])
      assert.deepEqual(
        search(frozen, query, options),
        search(plain, query, options),
        `${JSON.stringify(query)} ${JSON.stringify(options)}`,
      );
  // An entry that can still change is never indexed, so a change is always seen.
  indexForSearch(plain);
  const lambda = plain.find((e) => e.name === "aws/lambda");
  lambda.tags.push("renamed-tag");
  assert.deepEqual(
    search(plain, "renamed-tag").map((e) => e.name),
    ["aws/lambda"],
  );
});
