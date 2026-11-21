// DG-367: the scene-change transition and its direction (RS-32 motion contract, section 2) from
// connection, scene, story, the design's meaning map and the design's stage. Every case of
// tests/fixtures/stories-rework/motion/transition-resolution.cases.json, byte for byte, plus the
// direction rules the fixture leaves implicit (render mode, a mirrored step with no record).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { resolveTransition } = await server.ssrLoadModule(
  `${root}src/story-player/stage/transition-resolve.ts`,
);
const fixture = JSON.parse(
  await readFile(
    `${root}tests/fixtures/stories-rework/motion/transition-resolution.cases.json`,
    "utf8",
  ),
);

/** A fixture case as the resolver's input: the design is named in `designs`. */
const inputOf = (c) => ({
  design: c.design === null ? null : fixture.designs[c.design],
  story: c.story,
  scene: c.scene,
  connection: c.connection,
  nav: c.nav,
  entered: c.entered ?? null,
  autoAnimate: c.autoAnimate ?? false,
  pairs: c.pairs ?? 0,
  reducedMotion: c.reducedMotion ?? false,
});

test("the fixture holds the contract's 15 cases", () => {
  assert.equal(fixture.cases.length, 15);
});

for (const c of fixture.cases)
  test(`resolution: ${c.name}`, () => {
    assert.ok(
      c.design === null || fixture.designs[c.design],
      `design ${c.design}`,
    );
    assert.deepEqual(resolveTransition(inputOf(c)), c.expect);
  });

test("render mode plays nothing, whatever is set", () => {
  assert.deepEqual(
    resolveTransition({
      design: fixture.designs.meaning,
      connection: "slide",
      nav: "continue",
      autoAnimate: true,
      pairs: 3,
      renderMode: true,
    }),
    { transition: "none", direction: "forward" },
  );
  assert.deepEqual(
    resolveTransition({
      nav: "back",
      entered: { transition: "zoom" },
      reducedMotion: true,
    }),
    { transition: "none", direction: "back" },
  );
});

test("back and return mirror what led in, whatever the step's own places say", () => {
  for (const nav of ["back", "return"])
    assert.deepEqual(
      resolveTransition({
        design: fixture.designs.meaning,
        story: "fade",
        scene: "none",
        connection: "none",
        nav,
        entered: { transition: "slide" },
      }),
      { transition: "slide", direction: "back" },
      nav,
    );
});

test("a mirrored step with no record reads the list with direction back, never a meaning", () => {
  assert.deepEqual(
    resolveTransition({ design: fixture.designs.meaning, nav: "back" }),
    { transition: "fade", direction: "back" },
  );
  assert.deepEqual(
    resolveTransition({
      design: fixture.designs.plain,
      scene: "zoom",
      nav: "return",
    }),
    { transition: "zoom", direction: "back" },
  );
});

test("going back over an auto step with no pair left plays the mirror of its ordinary result", () => {
  // Lead ruling for DG-367 (the contract is silent): the rule forward uses, mirrored. The
  // ordinary result the player recorded for the step wins; without one, the list is read.
  assert.deepEqual(
    resolveTransition({
      design: fixture.designs.meaning,
      nav: "back",
      entered: { transition: "auto", ordinary: "slide" },
      pairs: 0,
    }),
    { transition: "slide", direction: "back" },
  );
  assert.deepEqual(
    resolveTransition({
      design: fixture.designs.plain,
      scene: "zoom",
      nav: "back",
      entered: { transition: "auto" },
      pairs: 0,
    }),
    { transition: "zoom", direction: "back" },
  );
  assert.deepEqual(
    resolveTransition({
      design: fixture.designs.meaning,
      nav: "back",
      entered: { transition: "auto", ordinary: "slide" },
      pairs: 1,
    }),
    { transition: "auto", direction: "back" },
  );
});

test("the design's stage transition beats the fallback fade", () => {
  for (const nav of ["continue", "explore", "goto", "back"])
    assert.deepEqual(
      resolveTransition({
        design: { stage: { transition: "zoom" }, motion: { meaning: {} } },
        nav,
      }),
      { transition: "zoom", direction: nav === "back" ? "back" : "forward" },
      nav,
    );
  assert.deepEqual(resolveTransition({ design: null, nav: "continue" }), {
    transition: "fade",
    direction: "forward",
  });
});

test("a name outside the vocabulary counts as not set", () => {
  assert.deepEqual(
    resolveTransition({
      design: { stage: { transition: "spin" }, motion: { meaning: {} } },
      story: "wipe",
      scene: "auto",
      connection: 7,
      nav: "explore",
    }),
    { transition: "fade", direction: "forward" },
  );
});
