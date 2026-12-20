/**
 * DG-165 part 3b: the block page's deep link (`#m/doc/<documentId>/block/<blockId>`) and the
 * page's pure model (`src/managed/block-page-model.ts`): starter definitions pass their kind's
 * schema, a draft draws or reports problems, problems are placed at their key's line, a refused
 * save says what happened (412 reload, 422 problems), and the Blocks rows.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { validateBlockDefinition } from "../../server/managed/block-kinds.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { parseRoute, toHash, setManagedRoutes } = await load(
  "src/routes/use-hash.ts",
);
const model = await load("src/managed/block-page-model.ts");
const { ManagedApiError } = await load("src/managed/client.ts");

const DOC = "11111111-1111-4111-8111-111111111111";
const BLOCK = "2b2b2b2b-2222-4222-8222-22222222abcd";

test("the block deep link parses to the block page and round-trips", () => {
  setManagedRoutes(true);
  try {
    const route = parseRoute(`#m/doc/${DOC}/block/${BLOCK}`);
    assert.deepEqual(route, {
      kind: "managed",
      view: "block",
      documentId: DOC,
      blockId: BLOCK,
    });
    assert.equal(toHash(route), `#m/doc/${DOC}/block/${BLOCK}`);
    assert.equal(model.blockHref(DOC, BLOCK), `#m/doc/${DOC}/block/${BLOCK}`);
    assert.equal(model.documentHref(DOC), `#m/doc/${DOC}`);
    // The document's own address is unchanged.
    assert.equal(parseRoute(`#m/doc/${DOC}`).kind, "doc");
  } finally {
    setManagedRoutes(false);
  }
});

test("a malformed block link is not the block page", () => {
  setManagedRoutes(true);
  try {
    for (const hash of [
      `#m/doc/${DOC}/block/`,
      `#m/doc/${DOC}/block/${BLOCK.toUpperCase()}`,
      `#m/doc/${DOC}/block/${BLOCK}/more`,
      `#m/doc/not-a-uuid/block/${BLOCK}`,
      `#m/doc/${DOC}/blocks/${BLOCK}`,
      `#m/doc/${DOC}/block/${BLOCK}x`,
    ]) {
      const route = parseRoute(hash);
      assert.notEqual(route.view, "block", hash);
      assert.notEqual(route.kind, "doc", hash);
    }
  } finally {
    setManagedRoutes(false);
  }
  // Outside a managed session the hash is Home, like every `#m/…` route.
  assert.equal(parseRoute(`#m/doc/${DOC}/block/${BLOCK}`).kind, "home");
});

test("every starter definition passes its kind's schema and draws", () => {
  for (const kind of model.CREATABLE_BLOCK_KINDS) {
    const yaml = model.starterDefinition(kind);
    const result = validateBlockDefinition(kind, yaml);
    assert.equal(result.ok, true, `${kind}: ${JSON.stringify(result)}`);
    const draft = model.draftOf(kind, yaml);
    assert.equal(draft.ok, true, kind);
    assert.deepEqual(draft.problems, []);
    assert.ok(draft.drawing && draft.drawing.kind !== "unreadable", kind);
  }
  assert.ok(!model.CREATABLE_BLOCK_KINDS.includes("diagram-view"));
  // DG-557 slice 1 (revert note: with "chart" back in CREATABLE_BLOCK_KINDS this fails):
  // New block… offers no chart; a new chart is a chart asset.
  assert.ok(!model.CREATABLE_BLOCK_KINDS.includes("chart"));
  assert.ok(!model.NEW_BLOCK_KINDS.includes("chart"));
});

test("a refused draft reports its problems and draws nothing", () => {
  const draft = model.draftOf(
    "chart",
    "type: pie-ish\ndata: |\n  a,b\n  1,2\n",
  );
  assert.equal(draft.ok, false);
  assert.equal(draft.drawing, null);
  assert.ok(draft.problems.some((problem) => problem.path === "type"));
});

test("problems are placed at the line of their dotted key", () => {
  const yaml = [
    "title: Pricing",
    "plans:",
    "  - name: Basic",
    "    price: [1]",
    "  - name: Pro",
    "    cta:",
    "      label: Buy",
    "",
  ].join("\n");
  const placed = model.problemLines(yaml, [
    { path: "plans.0.price", message: "a" },
    { path: "plans.1.cta.href", message: "b" },
    { path: "", message: "c" },
    { path: "nothing", message: "d" },
  ]);
  assert.deepEqual(
    placed.map((p) => p.line),
    [4, 6, null, null],
  );
  assert.equal(placed[0].message, "a");
  // YAML that does not read places nothing.
  assert.deepEqual(
    model
      .problemLines("a: [", [{ path: "a", message: "x" }])
      .map((p) => p.line),
    [null],
  );
  assert.equal(model.offsetOfLine("a\nbc\nd", 3), 5);
  assert.equal(model.offsetOfLine("a\nbc\nd", 1), 0);
});

test("a refused save: 412 and 428 reload, 422 carries problems, else the sentence", () => {
  const stale = model.saveFailureOf(
    new ManagedApiError(412, "precondition-failed", "x", "r"),
  );
  assert.equal(stale.kind, "stale");
  assert.match(stale.message, /Reload/);
  assert.equal(
    model.saveFailureOf(
      new ManagedApiError(428, "precondition-required", "x", "r"),
    ).kind,
    "stale",
  );
  const invalid = model.saveFailureOf(
    new ManagedApiError(
      422,
      "validation-failed",
      "This block's definition is not valid for its kind.",
      "r",
      [
        {
          message: "This key is required.",
          sceneId: null,
          line: null,
          path: "data",
        },
      ],
    ),
  );
  assert.deepEqual(invalid, {
    kind: "invalid",
    message: "This block's definition is not valid for its kind.",
    problems: [{ path: "data", message: "This key is required." }],
  });
  const inUse = model.saveFailureOf(
    new ManagedApiError(409, "block-in-use", "x", "r"),
  );
  assert.equal(inUse.kind, "other");
  assert.match(inUse.message, /used in the document's saved text/);
});

test("Blocks rows: live blocks only, with kind label and page address", () => {
  const summary = (id, title, kind, deleted = false) => ({
    id,
    ref: `blk/${id}`,
    kind,
    title,
    deleted,
  });
  const rows = model.blockRows(DOC, [
    summary(BLOCK, "Revenue", "chart"),
    summary("33333333-3333-4333-8333-333333333333", "Gone", "hero", true),
  ]);
  assert.deepEqual(rows, [
    {
      id: BLOCK,
      title: "Revenue",
      kind: "chart",
      kindLabel: "Chart",
      href: `#m/doc/${DOC}/block/${BLOCK}`,
    },
  ]);
  assert.equal(
    model.freeBlockTitle("Chart", [
      summary(BLOCK, "chart", "chart"),
      summary("x", "Chart 2", "chart"),
    ]),
    "Chart 3",
  );
  assert.equal(model.freeBlockTitle("Hero", []), "Hero");
});
