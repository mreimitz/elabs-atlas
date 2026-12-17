/**
 * DG-533: the whiteboard source format (src/spec/whiteboard-source.mjs). Acceptance K1 (every
 * diagnostic code has one invalid fixture that yields exactly that diagnostic with a path, every
 * model invariant 1 to 9 has a violating fixture), K2 (wb-small written back byte for byte, and a
 * one-field change touches one line) and the unit half of K3 (one over each capacity limit is
 * refused with the diagnostic naming the limit). The published schema (schema/whiteboard.v1.json)
 * is held to the module on the same fixtures.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import {
  COLOR_ROLES,
  WHITEBOARD_DIAGNOSTIC_CODES,
  WHITEBOARD_LIMITS,
  loadWhiteboard,
  normalizeWhiteboard,
  parseWhiteboard,
  setWhiteboardField,
  validateWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";
import whiteboardSchema from "../../src/spec/whiteboard-schema.mjs";
import { MAX_ASSET_SOURCE_BYTES } from "../../server/managed/asset-kinds.mjs";

const FIXTURES = new URL("./fixtures/whiteboards/", import.meta.url);
const INVALID = new URL("./invalid/", FIXTURES);
const read = (url) => readFileSync(url, "utf8");
const small = () => read(new URL("wb-small.yaml", FIXTURES));
const invalidFiles = () =>
  readdirSync(INVALID)
    .filter((file) => file.endsWith(".yaml"))
    .sort();

/** The header an invalid fixture carries: `# expect: <code> at <path>`, `# retired: a,b`. */
function header(text) {
  const expect = text.match(/^# expect: (\S+) at (\S+)$/m);
  assert.ok(expect, "an invalid fixture starts with its expectation");
  const retired = text.match(/^# retired: (.+)$/m)?.[1].split(",");
  const invariant = text.match(/^# invariant (\d+):/m)?.[1];
  return {
    code: expect[1],
    path: expect[2] === "(root)" ? "" : expect[2],
    retiredIds: retired,
    invariant: invariant ? Number(invariant) : undefined,
  };
}

// ── K1 ─────────────────────────────────────────────────────────────────────

test("K1: the valid fixtures load with no diagnostic", () => {
  for (const file of ["wb-small.yaml", "wb-every-type.yaml"]) {
    const result = loadWhiteboard(read(new URL(file, FIXTURES)));
    assert.deepEqual(result.diagnostics, [], file);
    assert.ok(result.board, file);
  }
  const { board } = loadWhiteboard(small());
  assert.equal(board.objects.length, 12, "wb-small has 12 objects");
  assert.equal(
    board.objects.filter((object) => object.type === "frame").length,
    2,
    "wb-small has 2 frames",
  );
});

test("K1: every diagnostic code has exactly one invalid fixture", () => {
  const codes = invalidFiles().map((file) => file.replace(/\.yaml$/, ""));
  assert.deepEqual(codes, [...WHITEBOARD_DIAGNOSTIC_CODES].sort());
});

test("K1: each invalid fixture yields exactly its typed diagnostic with a path", () => {
  for (const file of invalidFiles()) {
    const text = read(new URL(file, INVALID));
    const { code, path, retiredIds } = header(text);
    assert.equal(`${code}.yaml`, file);
    const result = loadWhiteboard(text, { retiredIds });
    assert.equal(result.board, null, file);
    assert.equal(
      result.diagnostics.length,
      1,
      `${file}: ${JSON.stringify(result.diagnostics)}`,
    );
    const [diagnostic] = result.diagnostics;
    assert.equal(diagnostic.code, code, file);
    assert.equal(diagnostic.path, path, file);
    assert.equal(diagnostic.severity, "error", file);
    assert.equal(typeof diagnostic.message, "string", file);
    assert.ok(diagnostic.message.length > 0, file);
    assert.equal(typeof diagnostic.line, "number", `${file} has a line`);
  }
});

test("K1: each model invariant 1 to 9 has a violating fixture", () => {
  const covered = new Set(
    invalidFiles()
      .map((file) => header(read(new URL(file, INVALID))).invariant)
      .filter(Boolean),
  );
  for (let invariant = 1; invariant <= 9; invariant += 1)
    assert.ok(
      covered.has(invariant),
      `invariant ${invariant} has a violating fixture`,
    );
});

test("the retired-ID check needs the chain's retired IDs; without them the board is valid", () => {
  const text = read(new URL("reused-id.yaml", INVALID));
  assert.deepEqual(loadWhiteboard(text).diagnostics, []);
});

test("YAML that a one-field write could not keep exact is refused", () => {
  for (const text of [
    "whiteboard: 1\ntitle: !!str Case\nobjects: []\n",
    "whiteboard: 1\ntitle: Case\nobjects: []\n---\nwhiteboard: 1\n",
  ]) {
    const { diagnostics } = loadWhiteboard(text);
    assert.deepEqual(
      diagnostics.map((item) => item.code),
      ["yaml-unsupported"],
      text,
    );
  }
});

test("geometry: negative values and two decimals are ordinary; units and non-finite are not", () => {
  const board = (x) =>
    `whiteboard: 1\ntitle: Case\nobjects:\n  - { id: n1, type: sticky, box: { x: ${x}, y: -0.5, w: 10, h: 10 } }\n`;
  assert.deepEqual(loadWhiteboard(board("-1234.56")).diagnostics, []);
  for (const x of ["12px", ".inf", ".nan", "1.005", '"10"'])
    assert.deepEqual(
      loadWhiteboard(board(x)).diagnostics.map((item) => [
        item.code,
        item.path,
      ]),
      [["bad-geometry", "objects[0].box.x"]],
      x,
    );
});

test("literal colours of every notation are refused; an unknown role is not-in-enum", () => {
  const board = (color) =>
    `whiteboard: 1\ntitle: Case\nobjects:\n  - { id: n1, type: sticky, color: "${color}", box: { x: 0, y: 0, w: 10, h: 10 } }\n`;
  for (const color of ["#fff", "rgb(1, 2, 3)", "oklch(70% 0.1 200)", "Red"])
    assert.deepEqual(
      loadWhiteboard(board(color)).diagnostics.map((item) => item.code),
      ["literal-color"],
      color,
    );
  assert.deepEqual(
    loadWhiteboard(board("accent-9")).diagnostics.map((item) => item.code),
    ["not-in-enum"],
  );
  for (const role of COLOR_ROLES)
    assert.deepEqual(loadWhiteboard(board(role)).diagnostics, [], role);
});

test("normalize fills every default and keeps list order", () => {
  const { board } = loadWhiteboard(
    read(new URL("wb-every-type.yaml", FIXTURES)),
  );
  assert.deepEqual(
    board.objects.map((object) => object.id),
    ["f1", "g1", "n1", "s1", "t1", "c1", "i1", "im1", "p1", "l1"],
  );
  assert.deepEqual(board.style, { line: "clean", pattern: "dotted" });
  const byId = Object.fromEntries(
    board.objects.map((object) => [object.id, object]),
  );
  assert.deepEqual(byId.n1, {
    id: "n1",
    type: "sticky",
    box: { x: -120, y: 40, w: 160, h: 160 },
    text: "",
    color: "note-1",
    locked: false,
  });
  assert.equal(byId.s1.line, "sketch", "an object's own line wins");
  assert.equal(byId.s1.pattern, "dotted", "the board default fills the rest");
  assert.equal(byId.c1.arrow, "both");
  assert.equal(byId.i1.brush, "pen");
  assert.equal(byId.p1.part, null);
  assert.deepEqual(
    board.steps.map((step) => [step.id, step.title, step.caption]),
    [
      ["st1", "", ""],
      ["st2", "", ""],
      ["st3", "", ""],
      ["st4", "", ""],
      ["st5", "", ""],
    ],
  );
  // The plain value is not changed by normalizing.
  const { value } = parseWhiteboard(small());
  const before = JSON.stringify(value);
  normalizeWhiteboard(value);
  assert.equal(JSON.stringify(value), before);
});

test("cross references: bindings, membership, step views and cell bounds", () => {
  const base = `whiteboard: 1\ntitle: Case\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 10, h: 10 } }\n`;
  const codes = (tail) =>
    validateWhiteboard(parseWhiteboard(base + tail).value).map((item) => [
      item.code,
      item.path,
    ]);
  assert.deepEqual(
    codes(
      "  - { id: c1, type: connector, from: { object: c1, anchor: left }, to: { point: { x: 0, y: 0 } } }\n",
    ),
    [["bad-reference-kind", "objects[1].from.object"]],
    "a connector does not bind to itself",
  );
  assert.deepEqual(
    codes(
      "  - { id: c1, type: connector, from: { object: n1 }, to: { point: { x: 0, y: 0 } } }\n",
    ),
    [["missing-prop", "objects[1].from.anchor"]],
  );
  assert.deepEqual(codes("  - { id: g1, type: group, members: [n1, n1] }\n"), [
    ["membership-conflict", "objects[1].members[1]"],
  ]);
  assert.deepEqual(
    codes(
      "  - { id: f1, type: frame, box: { x: 0, y: 0, w: 9, h: 9 }, members: [f1] }\n",
    ),
    [["membership-cycle", "objects[1].members[0]"]],
  );
  assert.deepEqual(
    codes(
      "  - { id: l1, type: layout, layout: grid, box: { x: 0, y: 0, w: 100, h: 100 }, cells: [{ id: c1, box: { x: 50, y: 0, w: 60, h: 10 }, members: [n1] }] }\n",
    ),
    [["out-of-range", "objects[1].cells[0].box"]],
  );
  assert.deepEqual(
    codes(
      "steps:\n  - { id: s1, view: { area: n1 } }\n  - { id: s2, view: {} }\n",
    ),
    // Shape checks in source order first, then the cross references.
    [
      ["bad-view", "steps[1].view"],
      ["bad-reference-kind", "steps[0].view.area"],
    ],
  );
});

// ── K2 ─────────────────────────────────────────────────────────────────────

test("K2: wb-small is written back byte for byte when nothing changes", () => {
  const text = small();
  assert.match(
    text,
    /^# Atlas whiteboard/,
    "the fixture has a hand-written comment",
  );
  assert.match(text, /^title: .*\nwhiteboard: 1$/m, "and an unusual key order");
  const result = setWhiteboardField(text, {
    id: "n1",
    field: ["box", "x"],
    value: -160,
    read: -160,
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, text);
  assert.deepEqual(loadWhiteboard(text).diagnostics, []);
});

test("K2: changing one object's x changes only that line", () => {
  const text = small();
  const result = setWhiteboardField(text, {
    id: "n2",
    field: ["box", "x"],
    value: -150.5,
    read: -160,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  const before = text.split("\n");
  const after = result.text.split("\n");
  assert.equal(after.length, before.length);
  const changed = before.flatMap((line, index) =>
    line === after[index] ? [] : [index],
  );
  assert.deepEqual(changed, [
    before.indexOf("  - box: { x: -160, y: 180, w: 160, h: 160 }"),
  ]);
  assert.equal(
    after[changed[0]],
    "  - box: { x: -150.5, y: 180, w: 160, h: 160 }",
  );
  const { board } = loadWhiteboard(result.text);
  assert.equal(
    board.objects.find((object) => object.id === "n2").box.x,
    -150.5,
  );
});

test("a one-field write refuses a stale read, an invalid result, an unknown ID and an ID change", () => {
  const text = small();
  assert.equal(
    setWhiteboardField(text, {
      id: "n1",
      field: ["box", "x"],
      value: 0,
      read: 5,
    }).reason,
    "changed",
  );
  const invalid = setWhiteboardField(text, {
    id: "n1",
    field: ["box", "x"],
    value: 1.234,
    read: -160,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid");
  assert.equal(invalid.text, undefined, "nothing is written");
  assert.deepEqual(
    invalid.diagnostics.map((item) => [item.code, item.path]),
    [["bad-geometry", "objects[2].box.x"]],
  );
  assert.equal(
    setWhiteboardField(text, {
      id: "nope",
      field: ["box", "x"],
      value: 0,
      read: 0,
    }).reason,
    "invalid",
  );
  assert.equal(
    setWhiteboardField(text, {
      id: "n1",
      field: ["id"],
      value: "n9",
      read: "n1",
    }).reason,
    "invalid",
  );
});

test("a one-field write reaches layout cells and steps", () => {
  const text = read(new URL("wb-every-type.yaml", FIXTURES));
  const cell = setWhiteboardField(text, {
    id: "l1c2",
    field: ["box", "w"],
    value: 250,
    read: 300,
  });
  assert.equal(cell.ok, true, JSON.stringify(cell));
  assert.equal(
    loadWhiteboard(cell.text).board.objects.at(-1).cells[1].box.w,
    250,
  );
  const step = setWhiteboardField(small(), {
    id: "st-1",
    field: ["caption"],
    value: "Every write enters here.",
    read: "The ingest API takes every write.",
  });
  assert.equal(step.ok, true, JSON.stringify(step));
  assert.match(step.text, /^ {4}caption: Every write enters here\.$/m);
});

// ── K3 (unit half) ────────────────────────────────────────────────────────

const sticky = (id, i) =>
  `  - { id: ${id}, type: sticky, box: { x: ${i * 10}, y: 0, w: 10, h: 10 } }\n`;
const placement = (id, i) =>
  `  - { id: ${id}, type: placement, asset: doc-${i}, resolution: live, box: { x: ${i * 10}, y: 0, w: 10, h: 10 } }\n`;
const layout = (id, cells) =>
  `  - { id: ${id}, type: layout, layout: grid, box: { x: 0, y: 0, w: 1000, h: 1000 }, cells: [${Array.from(
    { length: cells },
    (_, i) =>
      `{ id: ${id}c${i}, box: { x: 0, y: 0, w: 10, h: 10 }, members: [] }`,
  ).join(", ")}] }\n`;
const head = "whiteboard: 1\ntitle: Capacity\nobjects:\n";
const repeat = (n, make, prefix) =>
  Array.from({ length: n }, (_, i) => make(`${prefix}${i}`, i)).join("");
const steps = (n) =>
  `steps:\n${Array.from({ length: n }, (_, i) => `  - { id: st${i}, view: { objects: [n0] } }\n`).join("")}`;
const nested = (depth) => {
  let out = "";
  for (let level = 1; level <= depth; level += 1)
    out += `  - { id: f${level}, type: frame, box: { x: 0, y: 0, w: 100, h: 100 }, members: [${level < depth ? `f${level + 1}` : "n0"}] }\n`;
  return out + sticky("n0", 0);
};

const CAPACITY = {
  objects: (n) => head + repeat(n, sticky, "n"),
  placements: (n) => head + repeat(n, placement, "p"),
  steps: (n) => head + sticky("n0", 0) + steps(n),
  layouts: (n) => head + repeat(n, (id) => layout(id, 1), "l"),
  cells: (n) => head + layout("l0", n),
  nesting: (n) => head + nested(n),
};

test("K3: one over each capacity limit is refused with the diagnostic naming the limit", () => {
  for (const [limit, make] of Object.entries(CAPACITY)) {
    const max = WHITEBOARD_LIMITS[limit];
    assert.deepEqual(
      loadWhiteboard(make(max)).diagnostics,
      [],
      `${limit} at the limit`,
    );
    const result = loadWhiteboard(make(max + 1));
    assert.equal(result.board, null, limit);
    assert.equal(
      result.diagnostics.length,
      1,
      `${limit}: ${JSON.stringify(result.diagnostics)}`,
    );
    const [diagnostic] = result.diagnostics;
    assert.equal(diagnostic.code, "capacity-exceeded", limit);
    assert.equal(diagnostic.limit, limit);
    assert.ok(diagnostic.path.length > 0, `${limit} has a path`);
    assert.ok(
      diagnostic.message.includes(max.toLocaleString("en-US")),
      `${limit}: the message names the limit (${diagnostic.message})`,
    );
  }
});

test("K3: a source over the byte limit is refused before it is read", () => {
  assert.equal(
    WHITEBOARD_LIMITS.bytes,
    MAX_ASSET_SOURCE_BYTES,
    "the limit is the server's",
  );
  const filler = "x".repeat(MAX_ASSET_SOURCE_BYTES);
  const text = `whiteboard: 1\ntitle: Big\nobjects:\n  - { id: n1, type: sticky, text: "${filler}", box: { x: 0, y: 0, w: 1, h: 1 } }\n`;
  const result = loadWhiteboard(text);
  assert.equal(result.board, null);
  assert.deepEqual(
    result.diagnostics.map((item) => [item.code, item.limit, item.path]),
    [["capacity-exceeded", "bytes", ""]],
  );
  assert.match(result.diagnostics[0].message, /2,000,000 bytes/);
  assert.deepEqual(
    loadWhiteboard(small(), { maxBytes: 10 }).diagnostics.map(
      (item) => item.limit,
    ),
    ["bytes"],
  );
});

// ── Published schema ──────────────────────────────────────────────────────

/** Codes the JSON Schema states too; the rest need the module (references, IDs, YAML). */
const SCHEMA_CODES = new Set([
  "conflicting-props",
  "not-a-whiteboard",
  "unsupported-version",
  "unknown-prop",
  "missing-prop",
  "wrong-type",
  "not-in-enum",
  "out-of-range",
  "bad-geometry",
  "bad-id",
  "order-key",
  "bound-end-coordinates",
  "implicit-membership",
  "derived-content",
  "literal-color",
  "transient-state",
  "bad-view",
]);

test("schema/whiteboard.v1.json is the schema module, as built", () => {
  const file = JSON.parse(
    read(new URL("../../schema/whiteboard.v1.json", import.meta.url)),
  );
  assert.deepEqual(file, JSON.parse(JSON.stringify(whiteboardSchema)));
});

test("the schema accepts the valid fixtures and refuses every shape fixture", () => {
  const ajv = new Ajv2020({
    strict: false,
    allErrors: true,
    multipleOfPrecision: 8,
  });
  const check = ajv.compile(whiteboardSchema);
  for (const file of ["wb-small.yaml", "wb-every-type.yaml"]) {
    const { value } = parseWhiteboard(read(new URL(file, FIXTURES)));
    assert.equal(
      check(value),
      true,
      `${file}: ${JSON.stringify(check.errors)}`,
    );
  }
  for (const file of invalidFiles()) {
    const text = read(new URL(file, INVALID));
    const { code } = header(text);
    const { value } = parseWhiteboard(text);
    if (value === null) continue;
    if (SCHEMA_CODES.has(code))
      assert.equal(check(value), false, `${file} fails the schema`);
    else if (code !== "capacity-exceeded")
      assert.equal(
        check(value),
        true,
        `${file} passes the schema: ${JSON.stringify(check.errors)}`,
      );
  }
});

test("DG-534: every object type may be locked; a lock is true or false and normalizes to false", () => {
  const { value } = parseWhiteboard(
    read(new URL("wb-every-type.yaml", FIXTURES)),
  );
  for (const object of value.objects) object.locked = true;
  assert.deepEqual(validateWhiteboard(value), []);
  assert.ok(
    normalizeWhiteboard(value).objects.every((object) => object.locked),
  );
  value.objects[2].locked = "yes";
  const diagnostics = validateWhiteboard(value);
  assert.deepEqual(
    diagnostics.map(({ code, path }) => [code, path]),
    [["wrong-type", "objects[2].locked"]],
  );
  const { board } = loadWhiteboard(small());
  assert.ok(board.objects.every((object) => object.locked === false));
});

test("DG-534: rounded, triangle and cylinder are shapes; an unknown shape is not-in-enum", () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const check = ajv.compile(whiteboardSchema);
  const board = (shape, extra = "") =>
    `whiteboard: 1\ntitle: Shapes\nobjects:\n  - { id: s1, type: shape, shape: ${shape}, box: { x: 0, y: 0, w: 10, h: 10 }${extra} }\n`;
  for (const shape of ["rounded", "triangle", "cylinder"]) {
    const text = board(shape, ", locked: true");
    assert.deepEqual(loadWhiteboard(text).diagnostics, [], shape);
    assert.equal(
      check(parseWhiteboard(text).value),
      true,
      `${shape}: ${JSON.stringify(check.errors)}`,
    );
  }
  assert.deepEqual(
    loadWhiteboard(board("hexagon")).diagnostics.map(({ code }) => code),
    ["not-in-enum"],
  );
  assert.equal(
    check(parseWhiteboard(board("rect", ", locked: 1")).value),
    false,
  );
});

test("DG-536: an image's crop is a window inside its picture, in fractions with four decimals", () => {
  const ajv = new Ajv2020({
    strict: false,
    allErrors: true,
    multipleOfPrecision: 8,
  });
  const check = ajv.compile(whiteboardSchema);
  const board = (crop) =>
    `whiteboard: 1\ntitle: Crop\nobjects:\n  - { id: p1, type: image, media: m1, box: { x: 0, y: 0, w: 100, h: 50 }${crop} }\n`;
  const found = (crop) => {
    const text = board(`, crop: ${crop}`);
    const { diagnostics } = loadWhiteboard(text);
    return [
      diagnostics.map(({ code, path }) => [code, path]),
      check(parseWhiteboard(text).value),
    ];
  };

  const { board: cropped } = loadWhiteboard(
    board(", crop: { x: 0.7001, y: 0.25, w: 0.2999, h: 0.75 }"),
  );
  assert.deepEqual(cropped.objects[0].crop, {
    x: 0.7001,
    y: 0.25,
    w: 0.2999,
    h: 0.75,
  });
  for (const whole of ["", ", crop: null"])
    assert.ok(
      !("crop" in loadWhiteboard(board(whole)).board.objects[0]),
      "a whole picture has no crop",
    );

  assert.deepEqual(found("{ x: 0.1, y: 0.2, w: 0.9, h: 0.8 }"), [[], true]);
  for (const [crop, code, path, shape = false] of [
    ["{ x: -0.1, y: 0, w: 0.5, h: 0.5 }", "bad-geometry", "crop.x"],
    ["{ x: 0, y: 0, w: 0, h: 0.5 }", "bad-geometry", "crop.w"],
    ["{ x: 0, y: 0, w: 0.5, h: 1.2 }", "bad-geometry", "crop.h"],
    ["{ x: 0.12345, y: 0, w: 0.5, h: 0.5 }", "bad-geometry", "crop.x"],
    ["{ x: 0, y: 25%, w: 0.5, h: 0.5 }", "bad-geometry", "crop.y"],
    ["{ x: 0, y: 0, w: 0.5 }", "missing-prop", "crop.h"],
    ["{ x: 0, y: 0, w: 0.5, h: 0.5, r: 1 }", "unknown-prop", "crop.r"],
    ["0,0,0.5,0.5", "wrong-type", "crop"],
    // The schema knows each number alone, not that two of them fit into the picture together.
    ["{ x: 0.6, y: 0, w: 0.5, h: 1 }", "out-of-range", "crop.w", true],
    ["{ x: 0, y: 0.0001, w: 1, h: 1 }", "out-of-range", "crop.h", true],
  ])
    assert.deepEqual(
      found(/^\d/.test(crop) ? `"${crop}"` : crop),
      [[[code, `objects[0].${path}`]], shape],
      crop,
    );

  const note = board("").replace(
    "type: image, media: m1",
    "type: text, text: a",
  );
  assert.deepEqual(
    loadWhiteboard(
      note.replace(" } }", " }, crop: { x: 0, y: 0, w: 1, h: 1 } }"),
    ).diagnostics.map(({ code }) => code),
    ["unknown-prop"],
  );
});
