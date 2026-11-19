/**
 * DG-289: the story route in the hash (`src/routes/use-hash.ts`) and its separation from DG-18's
 * `#present` (`src/interaction/presentation-mode.ts`). These two modules exist on main, so the
 * tests can be proven by reverting a change to them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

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
const { isPresenting } = await load("src/interaction/presentation-mode.ts");

const ID = "11111111-1111-4111-8111-111111111111";

test("the story route parses a story, a scene, a beat and Present, and round-trips", () => {
  setManagedRoutes(true);
  try {
    assert.deepEqual(parseRoute(`#story/${ID}`), { kind: "story", id: ID });
    assert.deepEqual(parseRoute(`#story/${ID}/s-value`), {
      kind: "story",
      id: ID,
      at: "s-value",
    });
    assert.deepEqual(parseRoute(`#story/${ID}/s-value/2&present`), {
      kind: "story",
      id: ID,
      at: "s-value/2",
      present: true,
    });
    for (const hash of [
      `#story/${ID}`,
      `#story/${ID}/s-arch`,
      `#story/${ID}/s-value/b1&present`,
      `#story/${ID}&present`,
    ])
      assert.deepEqual(parseRoute(toHash(parseRoute(hash))), parseRoute(hash));
    assert.notEqual(parseRoute("#story/not-a-uuid").kind, "story");
  } finally {
    setManagedRoutes(false);
  }
  assert.notEqual(parseRoute(`#story/${ID}`).kind, "story", "hosted only");
});

test("a story in Present is not the diagram presentation mode (DG-18)", () => {
  assert.equal(isPresenting(`#story/${ID}/s-value&present`), false);
  assert.equal(isPresenting(`#story/${ID}&present`), false);
  assert.equal(isPresenting(`#m/doc/${ID}&present`), true);
});

test("a story is told by its route head, wherever the hash puts it (DG-18 stays out)", () => {
  setManagedRoutes(true);
  try {
    assert.equal(parseRoute(`#present&story/${ID}`).kind, "story");
  } finally {
    setManagedRoutes(false);
  }
  assert.equal(isPresenting(`#present&story/${ID}`), false);
  assert.equal(isPresenting(`#story/${ID}&present`), false);
  assert.equal(isPresenting(`#doc=abc&present`), true);
  assert.equal(isPresenting(`#present`), true);
});

test("DG-18 reads the story head as parseRoute does: empty parts skipped, the id a UUID", () => {
  setManagedRoutes(true);
  try {
    assert.equal(parseRoute(`#&story/${ID}&present`).kind, "story");
    assert.notEqual(parseRoute(`#story/not-a-uuid&present`).kind, "story");
  } finally {
    setManagedRoutes(false);
  }
  assert.equal(isPresenting(`#&story/${ID}&present`), false);
  assert.equal(isPresenting(`#&&story/${ID}/s-value&present`), false);
  assert.equal(isPresenting(`#story/not-a-uuid&present`), true);
});

test("DG-227: `&draft` beside `&print-pdf` asks for the head revision and round-trips", () => {
  setManagedRoutes(true);
  try {
    assert.deepEqual(parseRoute(`#story/${ID}&print-pdf&render&draft`), {
      kind: "story",
      id: ID,
      print: true,
      render: true,
      draft: true,
    });
    // Only beside `print-pdf`: the player itself never reads a draft by this flag.
    assert.deepEqual(parseRoute(`#story/${ID}&draft`), {
      kind: "story",
      id: ID,
    });
    assert.equal(
      toHash({ kind: "story", id: ID, print: true, render: true, draft: true }),
      `#story/${ID}&print-pdf&render&draft`,
    );
    assert.equal(
      toHash({ kind: "story", id: ID, draft: true }),
      `#story/${ID}`,
    );
    const hash = `#story/${ID}&draft&print-pdf&render`;
    assert.deepEqual(parseRoute(toHash(parseRoute(hash))), parseRoute(hash));
  } finally {
    setManagedRoutes(false);
  }
});

test("DG-226: the story's print page parses `&print-pdf` (and `&render` beside it) and round-trips", () => {
  setManagedRoutes(true);
  try {
    assert.deepEqual(parseRoute(`#story/${ID}&print-pdf`), {
      kind: "story",
      id: ID,
      print: true,
    });
    assert.deepEqual(parseRoute(`#story/${ID}&print-pdf&render`), {
      kind: "story",
      id: ID,
      print: true,
      render: true,
    });
    // `render` means the service's load only beside `print-pdf`; alone it is nothing.
    assert.deepEqual(parseRoute(`#story/${ID}&render`), {
      kind: "story",
      id: ID,
    });
    assert.equal(
      toHash({ kind: "story", id: ID, print: true, render: true }),
      `#story/${ID}&print-pdf&render`,
    );
    assert.equal(
      toHash({ kind: "story", id: ID, render: true }),
      `#story/${ID}`,
    );
    for (const hash of [
      `#story/${ID}&print-pdf`,
      `#story/${ID}&print-pdf&render`,
      `#story/${ID}&render&print-pdf`,
      `#story/${ID}/s-value/2&present&print-pdf`,
    ])
      assert.deepEqual(parseRoute(toHash(parseRoute(hash))), parseRoute(hash));
    // DG-18's presenting is not the print page either.
    assert.equal(isPresenting(`#story/${ID}&print-pdf`), false);
  } finally {
    setManagedRoutes(false);
  }
  assert.notEqual(
    parseRoute(`#story/${ID}&print-pdf`).kind,
    "story",
    "hosted only",
  );
});

test("`&scene=<key>` beside `&print-pdf` prints that one scene (an off-route thumbnail) and round-trips", () => {
  setManagedRoutes(true);
  try {
    assert.deepEqual(
      parseRoute(`#story/${ID}&print-pdf&render&draft&scene=aside/s-c`),
      {
        kind: "story",
        id: ID,
        print: true,
        render: true,
        draft: true,
        scene: "aside/s-c",
      },
    );
    assert.equal(
      toHash({
        kind: "story",
        id: ID,
        print: true,
        render: true,
        scene: "s-alt",
      }),
      `#story/${ID}&print-pdf&render&scene=s-alt`,
    );
    // Only beside `print-pdf`, and only a runtime scene key.
    assert.deepEqual(parseRoute(`#story/${ID}&scene=s-alt`), {
      kind: "story",
      id: ID,
    });
    for (const bad of [
      "S-ALT",
      "",
      "s-alt/",
      "../s",
      "s%2Fa",
      "a/b/c/d/e/f/g/h/i/j",
    ])
      assert.equal(
        parseRoute(`#story/${ID}&print-pdf&scene=${bad}`).scene,
        undefined,
        bad,
      );
    assert.equal(
      toHash({ kind: "story", id: ID, print: true, scene: "Bad Key" }),
      `#story/${ID}&print-pdf`,
    );
    assert.equal(
      toHash({ kind: "story", id: ID, scene: "s-alt" }),
      `#story/${ID}`,
    );
    const hash = `#story/${ID}&scene=lib/s-more&print-pdf&render`;
    assert.deepEqual(parseRoute(toHash(parseRoute(hash))), parseRoute(hash));
  } finally {
    setManagedRoutes(false);
  }
});

test("DG-360: the reader's route map, a scene standing alone and the Scenes tab survive a round trip", () => {
  setManagedRoutes(true);
  try {
    const REV = "22222222-2222-4222-8222-222222222222";
    // The exact addresses the story page writes: a remembered tab place must give them back.
    for (const hash of [
      `#story/${ID}&view=revision-live&route=rt-tech`,
      `#story/${ID}/s-evidence&view=revision-live&alone=1`,
      `#story/${ID}&view=revision-pinned&revision=${REV}&tab=scenes`,
    ])
      assert.equal(toHash(parseRoute(hash)), hash, hash);
    assert.equal(parseRoute(`#story/${ID}&route=rt-tech`).route, "rt-tech");
    assert.equal(parseRoute(`#story/${ID}/s-a&alone=1`).alone, true);
    assert.equal(parseRoute(`#story/${ID}&tab=scenes`).scenesTab, true);
    // Each part belongs to one place: a route map and a tab on the story page, alone on a scene.
    assert.equal(parseRoute(`#story/${ID}&alone=1`).alone, undefined);
    assert.equal(parseRoute(`#story/${ID}/s-a&route=rt-tech`).route, undefined);
    assert.equal(
      parseRoute(`#story/${ID}/s-a&tab=scenes`).scenesTab,
      undefined,
    );
    assert.equal(parseRoute(`#story/${ID}&route=<x>`).route, undefined);
  } finally {
    setManagedRoutes(false);
  }
});
