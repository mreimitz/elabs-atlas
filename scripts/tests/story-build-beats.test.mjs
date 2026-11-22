// DG-368 (RS-32 motion contract section 6): what one element shows at each beat. Every case of
// tests/fixtures/stories-rework/motion/build-beats.cases.json runs through the player's beat
// function (`buildBeatStates`, src/story-player/slide/slide-steps.ts), and the slide stepper
// marks the same exits on rendered markup when it moves forward, and none when it moves back.
//
// Run: node --test scripts/tests/story-build-beats.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const steps = await server.ssrLoadModule(
  `${root}src/story-player/slide/slide-steps.ts`,
);
const stepper = await server.ssrLoadModule(
  `${root}src/story-player/slide/slide-stepper.ts`,
);
const fixture = JSON.parse(
  await readFile(
    `${root}tests/fixtures/stories-rework/motion/build-beats.cases.json`,
    "utf8",
  ),
);

test("every build-beats case gives its states, or its refusal", () => {
  assert.ok(fixture.cases.length >= 9, `${fixture.cases.length} cases`);
  for (const [index, c] of fixture.cases.entries()) {
    const result = steps.buildBeatStates(c.build, c.beats);
    const name = `case ${index}: ${JSON.stringify(c.build)}`;
    if (c.refused) {
      assert.deepEqual(result, { ok: false, code: c.refused }, name);
      continue;
    }
    assert.deepEqual(result, { ok: true, states: c.states }, name);
  }
});

/** A minimal element: the attributes the renderer writes, and the stepper's own. */
function element(attributes) {
  const attrs = new Map(Object.entries(attributes));
  return {
    attrs,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    hasAttribute: (name) => attrs.has(name),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
  };
}
function slideOf(elements) {
  return {
    querySelectorAll(selector) {
      if (selector === "[data-reveal], [data-only]")
        return elements.filter(
          (el) =>
            el.hasAttribute("data-reveal") || el.hasAttribute("data-only"),
        );
      if (selector === "[data-animate]")
        return elements.filter((el) => el.hasAttribute("data-animate"));
      return [];
    },
  };
}

test("the stepper marks an exit on a forward move, with the build's effect, and none going back", () => {
  const closed = element({ "data-reveal": "1-2", "data-exit": "shrink" });
  const only = element({ "data-only": "1,3" });
  const open = element({ "data-reveal": "1-" });
  const slide = slideOf([closed, only, open]);
  for (const c of fixture.cases.filter((c) => !c.refused)) {
    if (!c.build.reveal && !c.build.only) continue;
    const attributes = {};
    for (const key of ["reveal", "only", "animate", "exit"])
      if (c.build[key]) attributes[`data-${key}`] = c.build[key];
    const el = element(attributes);
    const one = slideOf([el]);
    stepper.applySlideStep(one, 0);
    for (let beat = 1; beat < c.beats; beat++) {
      stepper.applySlideStep(one, beat, beat - 1);
      const state = c.states[beat];
      const leaving = state.startsWith("exit:");
      const entering = state.startsWith("enter:");
      assert.equal(
        el.hasAttribute("data-sv-exit"),
        leaving,
        `${JSON.stringify(c.build)} beat ${beat}`,
      );
      assert.equal(
        el.hasAttribute("data-sv-enter"),
        entering,
        `${JSON.stringify(c.build)} beat ${beat}`,
      );
      if (leaving)
        assert.equal(el.getAttribute("data-sv-exit"), state.slice(5));
    }
  }
  // Stepping back plays nothing: no exit and no entrance.
  stepper.applySlideStep(slide, 2, 1);
  assert.equal(only.getAttribute("data-sv-exit"), "disappear");
  stepper.applySlideStep(slide, 1, 2);
  for (const el of [closed, only, open]) {
    assert.equal(el.hasAttribute("data-sv-exit"), false);
    assert.equal(el.hasAttribute("data-sv-enter"), false);
  }
  stepper.applySlideStep(slide, 0, 1);
  for (const el of [closed, only, open])
    assert.equal(el.hasAttribute("data-sv-exit"), false);
  assert.equal(only.getAttribute("data-sv-state"), "gone");
  assert.equal(closed.getAttribute("data-sv-state"), "hidden");
});

test("exit effects and build timing are in the player's CSS, from the design's speeds", async () => {
  const motion = await server.ssrLoadModule(
    `${root}src/story-player/slide/slide-motion.ts`,
  );
  const css = motion.slidePlayerCss({ fast: 150, base: 400, slow: 900 });
  for (const name of ["slide-down", "shrink"])
    assert.match(css, new RegExp(`\\[data-sv-exit="${name}"\\]`), name);
  assert.match(css, /\[data-sv-exit\] \{[^}]*sv-exit-disappear/);
  assert.match(css, /@keyframes sv-exit-shrink \{[^\n]*visibility: hidden/);
  assert.match(
    css,
    /\[data-sv-exit\]\[data-speed="fast"\] \{ animation-duration: 150ms !important; \}/,
  );
  assert.match(css, /\[data-speed="slow"\] \{ animation-duration: 900ms/);
  assert.match(
    css,
    /\[data-sv-enter\]\[data-delay="30"\], \[data-sv-exit\]\[data-delay="30"\] \{ animation-delay: 3000ms !important; \}/,
  );
  assert.doesNotMatch(css, /data-delay="31"/);
  assert.match(
    css,
    /\[data-easing="enter"\] \{ animation-timing-function: cubic-bezier/,
  );
  // A hidden or gone build stays drawn only while its exit plays, and never with motion off.
  assert.match(
    css,
    /\[data-sv-state="hidden"\]:not\(\[data-sv-exit\]\) \{ visibility: hidden !important; \}/,
  );
  assert.match(
    css,
    /\.sv-stage\[data-motion="off"\] \[data-sv-exit\]\[data-sv-state="gone"\] \{ display: none !important; \}/,
  );
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion"));
  assert.match(
    reduced,
    /\[data-sv-exit\]\[data-sv-state="hidden"\] \{ visibility: hidden !important; \}/,
  );
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i);

  assert.deepEqual(
    motion.buildTimingAttributes({
      build: {
        reveal: "1-",
        exit: "shrink",
        speed: "fast",
        delay: 2,
        easing: "enter",
      },
    }),
    {
      "data-exit": "shrink",
      "data-speed": "fast",
      "data-delay": "2",
      "data-easing": "enter",
    },
  );
  assert.equal(motion.buildTimingAttributes({ build: { reveal: "1-" } }), null);
  assert.equal(motion.buildTimingAttributes({}), null);
});
