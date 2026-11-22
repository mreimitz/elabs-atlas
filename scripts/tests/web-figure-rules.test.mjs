// DG-374 (RS-33 contract 2, "figures"): the figure rules of the Web presentation against the
// contract's fixtures, read from `tests/fixtures/document-reader/figures/` (the definition of
// done): size classes (`sizeFigure`), reserved boxes (`reserveFigure`), numbering
// (`numberFigures`) and lane groups (`laneGroups`), each on the frame `resolveFrame` gives the
// case's pane. Also the remembered sizes: guarded `localStorage` under `atlas:figure-size:v1`,
// keyed by publication or revision, lens, step and audience (never the theme), 500 entries with
// the least recently used dropped, and nothing remembered without storage.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixture = (name) =>
  JSON.parse(
    readFileSync(
      `${root}tests/fixtures/document-reader/figures/${name}`,
      "utf8",
    ),
  );
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const rules = await load("src/managed/document-web/figure-rules.ts");
const { resolveFrame } = await load("src/managed/document-web/reader-frame.ts");
const memory = await load("src/managed/document-web/figure-size-memory.ts");

test("sizeFigure equals size-class.cases.json", () => {
  const cases = fixture("size-class.cases.json");
  assert.ok(cases.length >= 9);
  for (const c of cases)
    assert.deepEqual(
      rules.sizeFigure(c.size, resolveFrame(c.pane), c.viewport),
      c.expected,
      c.name,
    );
});

test("a figure is never drawn above its natural size nor above the height cap", () => {
  for (const c of fixture("size-class.cases.json")) {
    const sized = rules.sizeFigure(c.size, resolveFrame(c.pane), c.viewport);
    assert.ok(sized.drawnWidth <= c.size.width, c.name);
    assert.ok(sized.drawnHeight <= Math.max(c.size.height, 0), c.name);
    assert.ok(sized.drawnHeight <= rules.heightCap(c.viewport), c.name);
  }
});

test("reserveFigure equals reserve.cases.json", () => {
  const cases = fixture("reserve.cases.json");
  assert.ok(cases.length >= 4);
  for (const c of cases)
    assert.deepEqual(
      rules.reserveFigure(
        { directive: c.directive, known: c.known },
        resolveFrame(c.pane),
        c.viewport,
      ),
      c.expected,
      c.name,
    );
});

test("numberFigures equals numbering.cases.json", () => {
  const { items, expected } = fixture("numbering.cases.json");
  assert.deepEqual(rules.numberFigures(items), expected);
});

test("laneGroups equals lane-groups.cases.json", () => {
  const cases = fixture("lane-groups.cases.json");
  assert.ok(cases.length >= 7);
  for (const c of cases)
    assert.deepEqual(rules.laneGroups(c.blocks), c.expected, c.name);
});

/** A `localStorage` stand-in; `refuse` makes every call throw. */
function fakeStorage({ refuse = false } = {}) {
  const items = new Map();
  const guard = () => {
    if (refuse) throw new Error("SecurityError");
  };
  return {
    items,
    getItem: (k) => (guard(), items.has(k) ? items.get(k) : null),
    setItem: (k, v) => (guard(), items.set(k, String(v))),
    removeItem: (k) => (guard(), items.delete(k)),
  };
}

function withStorage(storage, run) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
  try {
    run();
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  }
}

test("a drawn size is remembered under atlas:figure-size:v1 by publication or revision, lens, step and audience", () => {
  const storage = fakeStorage();
  withStorage(storage, () => {
    const key = memory.figureSizeKey({
      publicationId: "pub-1",
      revisionId: "rev-1",
      lens: "visual",
      step: "st-a",
      audience: "internal",
    });
    assert.equal(key, "p:pub-1|visual|st-a|internal");
    assert.equal(
      memory.figureSizeKey({ revisionId: "rev-1" }),
      "r:rev-1|technical||internal",
    );
    assert.equal(memory.figureSizeKey({}), null);
    assert.equal(memory.rememberedFigureSize(key), null);
    memory.rememberFigureSize(key, { width: 261.4, height: 703 });
    assert.deepEqual(memory.rememberedFigureSize(key), {
      width: 261,
      height: 703,
    });
    assert.equal(memory.FIGURE_SIZE_KEY, "atlas:figure-size:v1");
    assert.ok(storage.items.has("atlas:figure-size:v1"));
    // Only sizes are stored.
    assert.deepEqual(JSON.parse(storage.items.get("atlas:figure-size:v1")), [
      ["p:pub-1|visual|st-a|internal", [261, 703]],
    ]);
  });
});

test("the memory keeps 500 entries and drops the least recently drawn", () => {
  const storage = fakeStorage();
  withStorage(storage, () => {
    assert.equal(memory.FIGURE_SIZE_LIMIT, 500);
    for (let i = 0; i < 500; i += 1)
      memory.rememberFigureSize(`r:${i}|technical||internal`, {
        width: 100 + i,
        height: 50,
      });
    // Drawing the first again makes it the most recent: the second is now the oldest.
    memory.rememberFigureSize("r:0|technical||internal", {
      width: 100,
      height: 50,
    });
    memory.rememberFigureSize("r:new|technical||internal", {
      width: 9,
      height: 9,
    });
    const stored = JSON.parse(storage.items.get("atlas:figure-size:v1"));
    assert.equal(stored.length, 500);
    assert.equal(memory.rememberedFigureSize("r:1|technical||internal"), null);
    assert.deepEqual(memory.rememberedFigureSize("r:0|technical||internal"), {
      width: 100,
      height: 50,
    });
    assert.deepEqual(memory.rememberedFigureSize("r:new|technical||internal"), {
      width: 9,
      height: 9,
    });
  });
});

test("without storage, or with an unreadable value, nothing is remembered and nothing throws", () => {
  withStorage(fakeStorage({ refuse: true }), () => {
    memory.rememberFigureSize("r:1|technical||internal", {
      width: 10,
      height: 10,
    });
    assert.equal(memory.rememberedFigureSize("r:1|technical||internal"), null);
  });
  const broken = fakeStorage();
  broken.items.set("atlas:figure-size:v1", "{not json");
  withStorage(broken, () => {
    assert.equal(memory.rememberedFigureSize("r:1|technical||internal"), null);
    memory.rememberFigureSize("r:1|technical||internal", {
      width: 10,
      height: 20,
    });
    assert.deepEqual(memory.rememberedFigureSize("r:1|technical||internal"), {
      width: 10,
      height: 20,
    });
  });
  withStorage(undefined, () => {
    assert.equal(memory.rememberedFigureSize("r:1|technical||internal"), null);
  });
});

test("DG-378: the stored sizes are parsed once while they stay as written, and an unchanged size is never written again", () => {
  const storage = fakeStorage();
  const writes = [];
  const setItem = storage.setItem;
  storage.setItem = (k, v) => (writes.push(k), setItem(k, v));
  const parse = JSON.parse;
  let parses = 0;
  withStorage(storage, () => {
    const a = "r:a|technical|story|internal";
    const b = "r:b|technical|story|internal";
    memory.rememberFigureBox(a, { width: 640, height: 778.25 });
    memory.rememberFigureBox(b, { width: 320, height: 200 });
    assert.equal(writes.length, 2);
    JSON.parse = (...args) => {
      if (args[0] === storage.items.get(memory.FIGURE_SIZE_KEY)) parses += 1;
      return parse(...args);
    };
    try {
      // Every render reads its size: the text this page wrote is not parsed again.
      for (let i = 0; i < 3; i += 1) {
        assert.deepEqual(memory.rememberedFigureSize(a), {
          width: 640,
          height: 778.25,
        });
        assert.deepEqual(memory.rememberedFigureSize(b), {
          width: 320,
          height: 200,
        });
      }
      assert.equal(parses, 0, "no read parses the text this page wrote");
      // A resize observer offers the same boxes again, the older one too: nothing is written.
      memory.rememberFigureBox(a, { width: 640, height: 778.25 });
      memory.rememberFigureBox(b, { width: 320, height: 200 });
      memory.rememberFigureBox(a, { width: 640.001, height: 778.25 });
      assert.equal(writes.length, 2, "an unchanged size is not written");
      assert.equal(parses, 0);
      // A new size is written once, and the use of `a` above made it more recent than `b`.
      const c = "r:c|technical|story|internal";
      memory.rememberFigureBox(c, { width: 100, height: 100 });
      assert.equal(writes.length, 3);
      assert.deepEqual(
        parse(storage.items.get(memory.FIGURE_SIZE_KEY)).map(([k]) => k),
        [b, a, c],
      );
      // A changed size is written once.
      memory.rememberFigureBox(b, { width: 320, height: 210 });
      assert.equal(writes.length, 4);
      assert.deepEqual(memory.rememberedFigureSize(b), {
        width: 320,
        height: 210,
      });
      assert.equal(parses, 0);
      // Text written elsewhere (another tab, a cleared storage) is read again, once.
      storage.items.set(
        memory.FIGURE_SIZE_KEY,
        JSON.stringify([[a, [500, 400]]]),
      );
      assert.deepEqual(memory.rememberedFigureSize(a), {
        width: 500,
        height: 400,
      });
      assert.deepEqual(memory.rememberedFigureSize(a), {
        width: 500,
        height: 400,
      });
      assert.equal(parses, 1, "a text written elsewhere is parsed once");
      assert.equal(memory.rememberedFigureSize(b), null);
      storage.items.clear();
      assert.equal(memory.rememberedFigureSize(a), null);
    } finally {
      JSON.parse = parse;
    }
  });
});
