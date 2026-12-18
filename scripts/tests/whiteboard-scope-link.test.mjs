/**
 * DG-533 D3: the whiteboard scope link grammar (src/routes/use-hash.ts `readWhiteboardScope`,
 * `writeWhiteboardScope`). A managed board's address names at most one scope: `&frame=<id>`,
 * `&object=<id>`, `&layout=<id>`, `&step=<id>`, `&area=<name>` or `&rect=<x>,<y>,<w>,<h>`. Each
 * round-trips through `parseRoute` and `toHash`; a malformed value, two scopes, or a workspace
 * path name none; `step=<n>` stays the diagram's step index. The search's part links
 * (server/managed/search-query.mjs `partLink`) read back as the scope they mean.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { ID_PATTERN } from "../../src/spec/whiteboard-source.mjs";
import * as searchQuery from "../../server/managed/search-query.mjs";
import {
  readScopeInput,
  whiteboardScopeParam,
} from "../../server/managed/whiteboard-scope.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  parseRoute,
  toHash,
  setManagedRoutes,
  readWhiteboardScope,
  writeWhiteboardScope,
  WHITEBOARD_SCOPE_ID,
} = (
  await runnerImport(`${root}src/routes/use-hash.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const DOC = "11111111-1111-4111-8111-111111111111";
const HEAD = `#m/doc/${DOC}`;

const managed = (body) => {
  setManagedRoutes(true);
  try {
    return body();
  } finally {
    setManagedRoutes(false);
  }
};

test("the link's ID rule is the dialect's", () => {
  assert.equal(WHITEBOARD_SCOPE_ID.source, ID_PATTERN.source);
  assert.equal(WHITEBOARD_SCOPE_ID.flags, ID_PATTERN.flags);
});

test("each scope type parses from a managed board address and round-trips", () =>
  managed(() => {
    const cases = [
      ["&frame=f-ingest", { type: "frame", id: "f-ingest" }],
      ["&object=n1", { type: "object", id: "n1" }],
      ["&layout=l-grid", { type: "layout", id: "l-grid" }],
      ["&step=st-1", { type: "step", id: "st-1" }],
      ["&area=Hot%20path", { type: "area", name: "Hot path" }],
      ["&area=a%26b%3Dc", { type: "area", name: "a&b=c" }],
      [
        "&rect=-200,-100.5,760,520",
        { type: "rect", rect: { x: -200, y: -100.5, w: 760, h: 520 } },
      ],
      ["&rect=-0,0,1,1", { type: "rect", rect: { x: 0, y: 0, w: 1, h: 1 } }],
    ];
    for (const [tail, scope] of cases) {
      const route = parseRoute(`${HEAD}${tail}`);
      assert.deepEqual(route.scope, scope, tail);
      assert.equal(route.step, undefined, tail);
      assert.deepEqual(parseRoute(toHash(route)), route, tail);
      // Beside other flags the scope still reads and writes.
      const busy = parseRoute(`${HEAD}&present${tail}&lens=visual`);
      assert.deepEqual(busy.scope, scope, tail);
      assert.deepEqual(parseRoute(toHash(busy)), busy, tail);
    }
  }));

test("a malformed rect names no scope", () =>
  managed(() => {
    for (const rect of [
      "1,2,3",
      "1,2,3,4,5",
      "1,2,0,4",
      "1,2,3,0",
      "1,2,-3,4",
      "1,2,3,-4",
      "a,2,3,4",
      "1,,3,4",
      "1,2,3,4,",
      "Infinity,2,3,4",
      "NaN,2,3,4",
      "1e3,2,3,4",
      "0x10,2,3,4",
      " 1,2,3,4",
      "1,2,3,4px",
      "",
    ]) {
      assert.equal(parseRoute(`${HEAD}&rect=${rect}`).scope, undefined, rect);
      assert.equal(readWhiteboardScope([`rect=${rect}`]), null, rect);
    }
  }));

test("a malformed ID or area name names no scope", () =>
  managed(() => {
    // Positive control: the well-formed neighbours of the cases below do read.
    assert.deepEqual(parseRoute(`${HEAD}&frame=a${"b".repeat(63)}`).scope, {
      type: "frame",
      id: `a${"b".repeat(63)}`,
    });
    assert.deepEqual(parseRoute(`${HEAD}&area=${"x".repeat(256)}`).scope, {
      type: "area",
      name: "x".repeat(256),
    });
    for (const tail of [
      "&frame=",
      "&frame=1abc",
      "&object=-x",
      "&layout=a.b",
      "&frame=a%20b",
      `&object=a${"b".repeat(64)}`,
      "&area=",
      "&area=%20%20",
      `&area=${"x".repeat(257)}`,
    ])
      assert.equal(parseRoute(`${HEAD}${tail}`).scope, undefined, tail);
  }));

test("two scopes name none; step=<n> stays the diagram step index", () =>
  managed(() => {
    assert.equal(parseRoute(`${HEAD}&frame=f1&object=n1`).scope, undefined);
    assert.equal(parseRoute(`${HEAD}&frame=f1&frame=f2`).scope, undefined);
    assert.equal(parseRoute(`${HEAD}&frame=f1&rect=1,2,0,4`).scope, undefined);
    const indexed = parseRoute(`${HEAD}&step=2`);
    assert.equal(indexed.step, 2);
    assert.equal(indexed.scope, undefined);
    // A diagram step index beside a board scope: both read, both written.
    const both = parseRoute(`${HEAD}&step=2&frame=f1`);
    assert.equal(both.step, 2);
    assert.deepEqual(both.scope, { type: "frame", id: "f1" });
    assert.deepEqual(parseRoute(toHash(both)), both);
  }));

test("a workspace path never carries a board scope", () => {
  setManagedRoutes(false);
  assert.equal(parseRoute("#d/a.yaml&frame=f1").scope, undefined);
  // Positive control: the same tail on a managed board address does read.
  managed(() =>
    assert.deepEqual(parseRoute(`${HEAD}&frame=f1`).scope, {
      type: "frame",
      id: "f1",
    }),
  );
  managed(() =>
    assert.equal(
      toHash({
        kind: "doc",
        path: "a.yaml",
        scope: { type: "frame", id: "f1" },
      }).includes("frame="),
      false,
    ),
  );
});

test("writing a scope that would not read back writes nothing", () => {
  assert.equal(writeWhiteboardScope({ type: "frame", id: "1bad" }), null);
  assert.equal(writeWhiteboardScope({ type: "area", name: "" }), null);
  assert.equal(
    writeWhiteboardScope({ type: "rect", rect: { x: 0, y: 0, w: 0, h: 1 } }),
    null,
  );
  assert.equal(
    writeWhiteboardScope({
      type: "rect",
      rect: { x: Number.NaN, y: 0, w: 1, h: 1 },
    }),
    null,
  );
  assert.equal(
    writeWhiteboardScope({ type: "rect", rect: { x: 1e21, y: 0, w: 1, h: 1 } }),
    null,
  );
  assert.equal(writeWhiteboardScope({ type: "step", id: "st-1" }), "step=st-1");
  managed(() =>
    assert.equal(
      parseRoute(
        toHash({
          kind: "doc",
          path: `m/doc/${DOC}`,
          scope: { type: "frame", id: "1bad" },
        }),
      ).scope,
      undefined,
    ),
  );
});

test("the search's whiteboard part links read back as the scope they name", () =>
  managed(() => {
    const read = (part) =>
      parseRoute(searchQuery.partLink(DOC, part, "whiteboard"));
    assert.deepEqual(read({ type: "element", id: "f-ingest" }).scope, {
      type: "object",
      id: "f-ingest",
    });
    assert.deepEqual(read({ type: "step", id: "st-3" }).scope, {
      type: "step",
      id: "st-3",
    });
    // An area row has no ID: the bare board.
    assert.equal(read({ type: "element", id: null }).scope, undefined);
    // An ID outside the board ID rule never reaches the address.
    assert.equal(
      searchQuery
        .partLink(DOC, { type: "element", id: "a&b" }, "whiteboard")
        .includes("a&b"),
      false,
    );
  }));

test("DG-541: the server writes a scope's address part as the browser does", () => {
  for (const scope of [
    { type: "frame", id: "f1" },
    { type: "object", id: "n-2" },
    { type: "layout", id: "l1" },
    { type: "step", id: "s1" },
    { type: "area", name: "Q3 & Q4 / plan, ä" },
    { type: "rect", rect: { x: -0, y: -12.25, w: 300, h: 0.5 } },
    { type: "rect", rect: { x: 1e-9, y: 0, w: 10, h: 10 } },
  ]) {
    assert.equal(
      whiteboardScopeParam(readScopeInput(scope)),
      writeWhiteboardScope(scope),
      JSON.stringify(scope),
    );
  }
  assert.equal(whiteboardScopeParam({ type: "board" }), "");
});
