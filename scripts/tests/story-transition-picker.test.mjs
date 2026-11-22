/**
 * DG-367 milestone 5: the transition picker. The vocabulary is the story's design list (a name
 * outside it is never offered, a stored one outside it is flagged); an unset level says what it
 * inherits in the contract's order (motion contract section 2); the picker is one tab stop whose
 * arrow keys move focus and play a preview without writing; a choice and "Use the default" each
 * write once; reduced motion plays nothing. The connection panel writes the fixture's operation
 * (`transition-connection`), and the operation writes the fixture's bytes. The compact variant
 * (scene inspector, connection panel) is one row that opens the same group in a popover; a
 * choice writes once and closes it, Escape closes it without writing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  // Radix's popover dispatches these on the document: they must be jsdom's, not Node's.
  "CustomEvent",
  "FocusEvent",
  "KeyboardEvent",
  "MouseEvent",
]) {
  globalThis[key] = window[key];
}
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/design/transition-model.ts");
const { TransitionPicker } = await load("src/design/transition-picker.tsx");
const { ConnectionPanel } = await load("src/story-studio/connection-panel.tsx");
const { readStudio } = await load("src/story-studio/studio-model.ts");
const { dispatchStoryOperations } = await load(
  "src/spec/story-ops/dispatch.ts",
);
const read = (path) => readFileSync(`${root}${path}`, "utf8");

const host = document.createElement("div");
document.body.append(host);
const mounted = createRoot(host);
const render = async (node) => act(async () => mounted.render(node));
const choices = () => [...host.querySelectorAll("[data-transition-choice]")];
// The compact variant's group lives in a popover, portalled to the body.
const opened = () => [
  ...document.querySelectorAll(
    '[data-slot="transition-picker-choices"] [data-transition-choice]',
  ),
];
const trigger = () => host.querySelector("[data-transition-trigger]");
const openRow = async () => {
  await act(async () => trigger().click());
  assert.ok(opened().length > 0, "the row opens the group");
};
const key = async (el, name) =>
  act(async () => {
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true }),
    );
  });

const FIXTURE_DESIGN = {
  stage: { transition: "fade" },
  motion: {
    transitions: ["none", "fade", "slide", "zoom"],
    meaning: { continue: "slide", explore: "zoom", goto: "fade" },
  },
};

test("only the design's names are offered", () => {
  assert.deepEqual(model.offeredTransitions(["fade", "zoom"]), [
    "fade",
    "zoom",
  ]);
  assert.deepEqual(model.offeredTransitions(["fade", "swirl"]), ["fade"]);
  assert.deepEqual(model.offeredTransitions(undefined), [
    "none",
    "fade",
    "slide",
    "zoom",
  ]);
});

test("an unset level inherits in the contract's order", () => {
  const ctx = { design: FIXTURE_DESIGN, story: "none", scene: "zoom" };
  assert.deepEqual(model.inheritedTransition("connection", ctx).name, "zoom");
  assert.equal(
    model.inheritedTransition("scene", ctx).name,
    "none",
    "a scene inherits the story's",
  );
  const noStory = { design: FIXTURE_DESIGN };
  assert.equal(
    model.inheritedTransition("story", noStory).name,
    "slide",
    "the story inherits the design's Continue",
  );
  assert.equal(
    model.inheritedTransition("connection", { ...noStory, meaning: "explore" })
      .name,
    "zoom",
  );
  assert.equal(
    model.inheritedTransition("meaning", {
      design: { stage: { transition: "slide" } },
    }).name,
    "slide",
  );
  assert.deepEqual(model.inheritedTransition("stage", {}), {
    name: "fade",
    source: "the built-in default",
  });
});

test("the preview frames mirror when going back, and none plays nothing", () => {
  assert.deepEqual(model.previewFrames("none").enter, []);
  assert.equal(
    model.previewFrames("slide").enter[0].transform,
    "translateX(100%)",
  );
  assert.equal(
    model.previewFrames("slide", "back").enter[0].transform,
    "translateX(-100%)",
  );
  assert.equal(model.previewFrames("zoom").enter[0].transform, "scale(0.8)");
  assert.equal(
    model.previewFrames("zoom", "back").enter[0].transform,
    "scale(1.2)",
  );
});

test("the picker offers the list, stars the default, and writes only on a decision", async () => {
  const changes = [];
  const props = (value) => ({
    label: "Scene transition",
    value,
    offered: ["fade", "zoom"],
    inherited: { name: "zoom", source: "the story's default" },
    editable: true,
    onChange: (next) => changes.push(next),
  });
  await render(h(TransitionPicker, props(null)));
  assert.deepEqual(
    choices().map((c) => c.dataset.transitionChoice),
    ["default", "fade", "zoom"],
    "the default and the design's names, none outside the list",
  );
  assert.ok(
    host.querySelector('[role="radiogroup"][aria-label="Scene transition"]'),
  );
  assert.equal(choices()[0].getAttribute("aria-checked"), "true");
  assert.equal(
    choices()[2].getAttribute("aria-label"),
    "Zoom, default",
    "the inherited default is starred",
  );
  assert.match(host.textContent, /Plays Zoom \(the story's default\)/);
  assert.deepEqual(
    choices().map((c) => c.tabIndex),
    [0, -1, -1],
    "one tab stop",
  );

  await act(async () => choices()[0].focus());
  await key(choices()[0], "ArrowRight");
  assert.equal(document.activeElement, choices()[1]);
  assert.deepEqual(changes, [], "arrows write nothing");
  await act(async () => choices()[1].click());
  assert.deepEqual(changes, ["fade"]);

  await render(h(TransitionPicker, props("fade")));
  assert.equal(choices()[1].getAttribute("aria-checked"), "true");
  await act(async () => choices()[0].click());
  assert.deepEqual(changes, ["fade", null], "Use the default removes it");
});

test("a stored name outside the design's list is flagged and the default is shown chosen", async () => {
  await render(
    h(TransitionPicker, {
      label: "Scene transition",
      value: "swirl",
      offered: ["fade"],
      inherited: { name: "fade", source: "the built-in default" },
      editable: true,
      onChange() {},
    }),
  );
  assert.deepEqual(
    choices().map((c) => c.dataset.transitionChoice),
    ["default", "fade"],
  );
  assert.match(host.textContent, /swirl is not in this design's list/);
});

test("a level that cannot be edited names its choice and has no control", async () => {
  await render(
    h(TransitionPicker, {
      label: "Scene transition",
      value: "fade",
      offered: ["fade", "zoom"],
      inherited: { name: "fade", source: "the built-in default" },
      editable: false,
      onChange() {
        throw new Error("a read-only picker wrote");
      },
    }),
  );
  assert.equal(choices().length, 0);
  assert.equal(host.querySelectorAll("button").length, 0);
  assert.match(host.textContent, /Gentle fade/);
});

test("under reduced motion nothing plays and the picker says so", async () => {
  document.documentElement.setAttribute("data-motion-pref", "reduced");
  const played = [];
  window.HTMLElement.prototype.animate = function (...args) {
    played.push(args);
    return { cancel() {} };
  };
  try {
    await render(
      h(TransitionPicker, {
        label: "T",
        value: null,
        offered: ["slide"],
        inherited: { name: "slide", source: "x" },
        editable: true,
        onChange() {},
      }),
    );
    await act(async () =>
      choices()[1].dispatchEvent(
        new window.MouseEvent("mouseover", { bubbles: true }),
      ),
    );
    await act(async () => choices()[1].focus());
    assert.equal(played.length, 0);
    assert.match(host.textContent, /Reduced motion is on/);
    document.documentElement.setAttribute("data-motion-pref", "full");
    await act(async () => choices()[2 - 1].blur());
    await act(async () => choices()[1].focus());
    assert.ok(played.length >= 2, "two panes play when motion is on");
  } finally {
    document.documentElement.removeAttribute("data-motion-pref");
    delete window.HTMLElement.prototype.animate;
  }
});

test("the compact picker is one row that opens the same group in a popover", async () => {
  const changes = [];
  const props = (value) => ({
    label: "Scene transition",
    value,
    offered: ["none", "fade", "slide", "zoom"],
    inherited: { name: "fade", source: "the built-in default" },
    editable: true,
    onChange: (next) => changes.push(next),
    hint: "Plays when a reader arrives here.",
    compact: true,
  });
  await render(h(TransitionPicker, props(null)));
  const triggers = host.querySelectorAll("[data-transition-trigger]");
  assert.equal(triggers.length, 1, "one row, not a tile per transition");
  assert.equal(choices().length, 0, "no tiles until the row is opened");
  assert.equal(
    host.querySelectorAll("[data-transition-thumb]").length,
    1,
    "one small thumbnail on the row",
  );
  assert.equal(
    trigger().getAttribute("aria-label"),
    "Scene transition: Default: Gentle fade. Change",
  );
  assert.doesNotMatch(
    host.textContent,
    /Plays when a reader arrives here/,
    "the help sits in the popover, not under the row",
  );

  await openRow();
  assert.deepEqual(
    opened().map((c) => c.dataset.transitionChoice),
    ["default", "none", "fade", "slide", "zoom"],
    "the same choices as the grid",
  );
  assert.ok(
    document.querySelector(
      '[role="radiogroup"][aria-label="Scene transition"]',
    ),
  );
  assert.equal(opened()[0].getAttribute("aria-checked"), "true");
  assert.equal(opened()[2].getAttribute("aria-label"), "Gentle fade, default");
  assert.deepEqual(
    opened().map((c) => c.tabIndex),
    [0, -1, -1, -1, -1],
    "one tab stop",
  );
  const panel = document.querySelector(
    '[data-slot="transition-picker-choices"]',
  );
  assert.match(panel.textContent, /Plays Gentle fade \(the built-in default\)/);
  assert.match(panel.textContent, /Plays when a reader arrives here/);

  await act(async () => opened()[0].focus());
  await key(opened()[0], "ArrowDown");
  assert.equal(document.activeElement, opened()[1]);
  assert.deepEqual(changes, [], "arrows write nothing");
  await key(opened()[1], "Escape");
  assert.equal(opened().length, 0, "Escape closes the popover");
  assert.deepEqual(changes, [], "Escape writes nothing");

  await openRow();
  await act(async () => opened()[3].click());
  assert.deepEqual(changes, ["slide"], "a choice writes once");
  assert.equal(opened().length, 0, "a choice closes the popover");

  await render(h(TransitionPicker, props("slide")));
  assert.equal(trigger().dataset.transitionTrigger, "slide");
  assert.equal(
    trigger().getAttribute("aria-label"),
    "Scene transition: Slide. Change",
    "the row names the level's own choice",
  );
  await openRow();
  assert.equal(opened()[3].getAttribute("aria-checked"), "true");
  await act(async () => opened()[3].click());
  assert.deepEqual(changes, ["slide"], "the chosen one writes nothing again");
  await openRow();
  await act(async () => opened()[0].click());
  assert.deepEqual(changes, ["slide", null], "Use the default removes it");

  await render(h(TransitionPicker, { ...props("swirl"), offered: ["fade"] }));
  assert.match(
    host.textContent,
    /swirl is not in this design's list/,
    "a name outside the list stays flagged under the closed row",
  );
  await render(h("div"));
});

test("the scene inspector and the connection panel mount the compact picker", () => {
  for (const path of [
    "src/story-player/explore/scene-panel.tsx",
    "src/story-studio/connection-panel.tsx",
  ])
    assert.match(
      read(path),
      /<TransitionPicker\b(?:(?!\/>)[\s\S])*?\bcompact\b/,
      `${path} uses the compact row`,
    );
});

test("a Slide preview shows the left pane while it moves out", async () => {
  const played = [];
  window.HTMLElement.prototype.animate = function (frames) {
    played.push({ pane: this.dataset.pane, frames });
    return { cancel() {} };
  };
  try {
    await render(
      h(TransitionPicker, {
        label: "T",
        value: null,
        offered: ["slide"],
        inherited: { name: "slide", source: "x" },
        editable: true,
        onChange() {},
      }),
    );
    await act(async () => choices()[1].focus());
    const leave = played.find((p) => p.pane === "leave");
    assert.ok(leave, "the left pane plays");
    assert.deepEqual(
      leave.frames.map((f) => f.opacity),
      [1, 1],
      "the left pane is visible while it slides out (it is hidden at rest)",
    );
  } finally {
    delete window.HTMLElement.prototype.animate;
  }
});

test("the connection panel writes the fixture's setTransition and null removes it", async () => {
  const fixture = JSON.parse(
    read("tests/fixtures/stories-rework/operations/transition-connection.json"),
  );
  const before = read(fixture.before);
  const applied = [];
  const context = {
    path: "story.md",
    text: before,
    model: readStudio(before),
    editable: true,
    selection: "cn-query",
    apply: (operations) => {
      applied.push(operations);
      return true;
    },
    propose: () => true,
    select() {},
    open() {},
    announce() {},
  };
  await render(
    h(ConnectionPanel, {
      context,
      motion: { design: FIXTURE_DESIGN, storyTransition: null },
    }),
  );
  assert.equal(
    host.querySelectorAll("[data-transition-trigger]").length,
    1,
    "the picker is in the connection panel, as one row",
  );
  await openRow();
  const zoom = document.querySelector('[data-transition-choice="zoom"]');
  assert.ok(zoom, "the row opens the design's list");
  // An Explore connection inherits the design's Explore step.
  assert.match(
    document.body.textContent,
    /Plays Zoom \(the design's transition for Explore\)/,
  );
  await act(async () => zoom.click());
  assert.deepEqual(applied.at(-1), fixture.operations);
  const result = dispatchStoryOperations(before, applied.at(-1));
  assert.equal(result.ok, true);
  assert.equal(result.text, read(fixture.after));
  // With the transition written, "Use the default" removes it.
  const after = read(fixture.after);
  await render(
    h(ConnectionPanel, {
      context: { ...context, text: after, model: readStudio(after) },
      motion: { design: FIXTURE_DESIGN, storyTransition: null },
    }),
  );
  await openRow();
  await act(async () =>
    document.querySelector('[data-transition-choice="default"]').click(),
  );
  assert.deepEqual(applied.at(-1), [
    {
      op: "setTransition",
      target: { connection: "cn-query" },
      transition: null,
    },
  ]);
  assert.equal(dispatchStoryOperations(after, applied.at(-1)).text, before);
});

test("the Map's connection panel gets the design's list and the story default from the host", async () => {
  const { ssrTestServer } = await import("./helpers/vite-server.mjs");
  const server = await ssrTestServer(root);
  const { connectionMotionOf } = await server.ssrLoadModule(
    `${root}src/managed/story-studio-extensions.tsx`,
  );
  await server.close();
  const fixture = JSON.parse(
    read("tests/fixtures/stories-rework/operations/transition-connection.json"),
  );
  const before = read(fixture.before);
  const text = before.replace(/^---\n/, "---\ndefaults:\n  transition: none\n");
  const manifest = {
    design: {
      stage: { transition: "fade" },
      motion: { transitions: ["fade", "zoom"], meaning: {} },
    },
  };
  const motion = connectionMotionOf(manifest, text);
  assert.equal(motion.storyTransition, "none");
  assert.deepEqual(connectionMotionOf(null, before), {
    design: null,
    storyTransition: null,
  });
  const context = {
    path: "story.md",
    text,
    model: readStudio(text),
    editable: true,
    selection: "cn-query",
    apply: () => true,
    propose: () => true,
    select() {},
    open() {},
    announce() {},
  };
  await render(h(ConnectionPanel, { context, motion }));
  await openRow();
  assert.deepEqual(
    opened().map((c) => c.dataset.transitionChoice),
    ["default", "fade", "zoom"],
    "only the two names the design lists",
  );
  assert.match(document.body.textContent, /Plays None \(the story's default\)/);
  await render(h("div"));
});

test("the studio extensions hand that motion to the connection panel", () => {
  assert.match(
    read("src/managed/story-studio-extensions.tsx"),
    /withConnectionPanel\(\s*scenePanel\([^)]*\),\s*connectionMotion,?\s*\)/,
  );
});

// The Design area's per-step write (`motion.meaning`), as the editor makes it on a draft.
const DESIGN_TEXT = `# The corporate design
name: sample # keep this
stage:
  transition: fade # the slide default
motion:
  # which names a story may use
  transitions: [none, fade, slide, zoom]
  animations: [appear]
  meaning:
    continue: slide # forward
    explore: zoom
`;

test("setting one step's transition changes that entry only, and null removes only that key", async () => {
  const { storyTextFacts } = await load("src/design/story-design-text.mjs");
  const apply = (text, meaning, next) => {
    const result = model.meaningSplice(
      text,
      storyTextFacts(text).plain,
      meaning,
      next,
    );
    assert.ok(result?.ok, JSON.stringify(result));
    return result.text;
  };
  const set = apply(DESIGN_TEXT, "continue", "fade");
  assert.equal(set, DESIGN_TEXT.replace("continue: slide", "continue: fade"));
  assert.match(set, /# forward/, "the comment on the line stays");
  const added = apply(DESIGN_TEXT, "goto", "none");
  assert.equal(
    added,
    DESIGN_TEXT.replace(
      "    explore: zoom\n",
      "    explore: zoom\n    goto: none\n",
    ),
    "a new step is one added line",
  );
  const removed = apply(DESIGN_TEXT, "explore", null);
  assert.equal(removed, DESIGN_TEXT.replace("    explore: zoom\n", ""));
  assert.equal(
    model.meaningSplice(
      DESIGN_TEXT,
      storyTextFacts(DESIGN_TEXT).plain,
      "goto",
      null,
    ),
    null,
    "nothing to remove writes nothing",
  );
});
