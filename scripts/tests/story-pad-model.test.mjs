/**
 * DG-412, the pad and the story keys (RS-32 v2 "Navigation: two directions", reading rule 5):
 *
 * - `padModel` (src/story-player/chrome/pad-model.ts) says for Back, Up, Down, Next and Link
 *   whether the direction exists here, the tooltip that names where it leads ("Build 2 of 2",
 *   the next scene's title, "Detour: …"), and the move it runs; `moveStep` gives each move's
 *   scene-change meaning and connection;
 * - `storyKeyAction` (use-story-keys.ts): the four arrows reach the story also while a diagram
 *   has the focus, every other key stays with the diagram; `useStoryKeys` runs the same rule on
 *   real keydown events;
 * - `StoryPad` draws the model: dimmed directions are `aria-disabled` and run nothing, Down sits
 *   on the gray plate when a detour waits, a press hands the action to the host.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-pad-model.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const { createNavigator } = await load("src/story-player/navigation.ts");
const { PAD_TEXT, padAction, padModel, moveStep } = await load(
  "src/story-player/chrome/pad-model.ts",
);
const { storyKeyAction, useStoryKeys } = await load(
  "src/story-player/chrome/use-story-keys.ts",
);
const { StoryPad } = await load("src/story-player/chrome/story-pad.tsx");
const { createExploreSession } = await load(
  "src/story-player/explore/explore-session.ts",
);
const { pilotManifest } = await load(
  "tests/story-player/explore-harness/pilot.ts",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const manifest = (name) =>
  JSON.parse(
    readFileSync(
      `${root}tests/fixtures/stories/nav/${name}.manifest.json`,
      "utf8",
    ),
  );
const press = (nav, s, ...directions) =>
  directions.reduce((at, direction) => nav.move(at, direction), s);
/** The parts of a control a reader sees and the press it runs. */
const seen = (c) =>
  c && {
    enabled: c.enabled,
    label: c.label,
    tooltip: c.tooltip,
    waiting: c.waiting,
    finish: c.finish,
    action: c.action,
  };
const move = (direction) => ({ kind: "move", direction });

test("at the start: nothing before, no detour, Next names the next scene", () => {
  const nav = createNavigator(manifest("concept"));
  const pad = padModel(nav, nav.start());
  assert.deepEqual(seen(pad.back), {
    enabled: false,
    label: "Back",
    tooltip: PAD_TEXT.backNone,
    waiting: false,
    finish: false,
    action: null,
  });
  assert.equal(pad.up.enabled, false);
  assert.equal(pad.up.tooltip, PAD_TEXT.upNone);
  assert.equal(pad.down.enabled, false);
  assert.equal(pad.down.waiting, false);
  assert.equal(pad.down.tooltip, PAD_TEXT.downNone);
  assert.deepEqual(seen(pad.next), {
    enabled: true,
    label: "Next, Platform overview",
    tooltip: "Platform overview",
    waiting: false,
    finish: false,
    action: move("next"),
  });
  assert.equal(pad.link, null, "no link icon when the scene has none");
  assert.deepEqual(
    ["back", "up", "down", "next"].map((d) => pad[d].shortcut),
    ["←", "↑", "↓", "→"],
  );
});

test("a waiting detour: Down on the gray plate names it; inside, Up and Down name the way", () => {
  const nav = createNavigator(manifest("concept"));
  const overview = press(nav, nav.start(), "next");
  const pad = padModel(nav, overview);
  assert.deepEqual(seen(pad.down), {
    enabled: true,
    label: "Down, Detour: Explore the architecture",
    tooltip: "Detour: Explore the architecture",
    waiting: true,
    finish: false,
    action: move("down"),
  });
  assert.equal(pad.back.tooltip, "Back: Opening");
  assert.equal(pad.back.label, "Back: Opening");
  assert.equal(pad.up.enabled, false);

  const arch = press(nav, overview, "down");
  const inArch = padModel(nav, arch);
  assert.equal(inArch.up.tooltip, "Back up to “Platform overview”");
  // DG-442: the detour has detours of its own; Down names the first (it goes deeper).
  assert.equal(inArch.down.tooltip, "Detour: Security detail");
  assert.equal(inArch.down.waiting, true);
  assert.equal(
    inArch.next.tooltip,
    "Back to “Platform overview”",
    "at a detour's end Next names the scene it returns to",
  );

  const inDemo = padModel(nav, press(nav, arch, "down", "down"));
  assert.equal(inDemo.up.tooltip, "Detour: Security detail");
  assert.equal(inDemo.down.enabled, false);
  assert.equal(inDemo.down.waiting, false);
  assert.equal(padAction(inDemo, "down"), null);
  assert.deepEqual(padAction(inDemo, "up"), move("up"));
});

test("builds first: Next says the build, Back the previous one", () => {
  const nav = createNavigator(manifest("branch"));
  const arch = press(nav, nav.start(), "next");
  assert.equal(arch.node, "sc-arch");
  assert.equal(padModel(nav, arch).next.tooltip, PAD_TEXT.build(2, 2));
  assert.equal(PAD_TEXT.build(2, 2), "Build 2 of 2");
  const built = padModel(nav, press(nav, arch, "next"));
  assert.equal(built.back.tooltip, "Back: Build 1 of 2");
  assert.equal(built.next.tooltip, "Live app");
});

test("a link is one extra control that names its scene and runs a jump", () => {
  const nav = createNavigator(manifest("branch"));
  const pad = padModel(nav, nav.start());
  assert.deepEqual(seen(pad.link), {
    enabled: true,
    label: "Jump: Short path, scene 4",
    tooltip: "Jump: Short path, scene 4",
    waiting: false,
    finish: false,
    action: move("link"),
  });
  assert.equal(pad.link.shortcut, "J");
});

test("after the last press Next is Finish; a scene alone has only Finish", () => {
  const nav = createNavigator(manifest("concept"));
  let s = nav.start();
  while (nav.successor(s).kind !== "end") s = nav.next(s);
  assert.equal(s.node, "s-next");
  const last = padModel(nav, s);
  assert.deepEqual(seen(last.next), {
    enabled: true,
    label: PAD_TEXT.finish,
    tooltip: PAD_TEXT.finishTip,
    waiting: false,
    finish: true,
    action: { kind: "finish" },
  });
  const alone = padModel(nav, nav.start(), { alone: true });
  assert.deepEqual(
    ["back", "up", "down"].map((d) => alone[d].enabled),
    [false, false, false],
  );
  assert.equal(alone.next.finish, true);
  assert.equal(alone.link, null);
});

test("moveStep gives each move's scene change and connection", () => {
  const nav = createNavigator(manifest("concept"));
  const start = nav.start();
  const overview = press(nav, start, "next");
  const arch = press(nav, overview, "down");
  const security = press(nav, arch, "down");
  const demo = press(nav, security, "down");
  assert.deepEqual(moveStep(nav, start, "back"), [null, null]);
  assert.deepEqual(moveStep(nav, start, "next"), ["continue", null]);
  assert.deepEqual(moveStep(nav, overview, "down"), ["explore", "cn-arch"]);
  assert.deepEqual(moveStep(nav, arch, "down"), ["explore", "cn-security"]);
  assert.deepEqual(moveStep(nav, security, "down"), ["explore", "cn-see-demo"]);
  assert.deepEqual(moveStep(nav, arch, "up"), ["return", null]);
  assert.deepEqual(moveStep(nav, demo, "up"), ["explore", "cn-security"]);
  assert.deepEqual(moveStep(nav, overview, "back"), ["back", null]);
  assert.deepEqual(moveStep(nav, overview, "link"), [null, null]);
  const branch = createNavigator(manifest("branch"));
  assert.deepEqual(moveStep(branch, branch.start(), "link"), ["goto", "cn-2"]);
});

// ---- keys: the arrows reach the story while a diagram has the focus ----

document.body.innerHTML = `
  <main id="host">
    <section data-story-stage id="stage" tabindex="0">
      <div id="canvas" class="react-flow__pane" tabindex="0"></div>
    </section>
    <nav><button id="btn">Back</button></nav>
  </main>
  <aside id="elsewhere"><button id="other">Other</button></aside>`;
const at = (id) => document.getElementById(id);
const key = (k, target, extra = {}) => ({
  key: k,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  target,
  ...extra,
});
const NATIVE = { stageKeysLocal: true };
const ARROWS = [
  ["ArrowRight", "next"],
  ["ArrowLeft", "back"],
  ["ArrowDown", "down"],
  ["ArrowUp", "up"],
];

test("reading rule 5: the four arrows, and in the reader M, S and E, reach the story while a diagram has the focus, other keys do not", () => {
  for (const mode of ["reader", "presenter"]) {
    for (const [arrow, direction] of ARROWS)
      assert.deepEqual(
        storyKeyAction(key(arrow, at("canvas")), mode, NATIVE),
        { kind: "direction", direction },
        `${mode} ${arrow} on a diagram`,
      );
    // Owner ruling 2026-11-23: the reader's S, E and M reach it from a diagram too; the
    // presenter's letters and every other key stay with the diagram.
    const kept = [" ", "j", "Home", "b", "n", "PageDown"];
    if (mode === "presenter") kept.push("m", "s", "e");
    for (const other of kept)
      assert.equal(
        storyKeyAction(key(other, at("canvas")), mode, NATIVE),
        null,
        `${mode} ${JSON.stringify(other)} stays with the diagram`,
      );
    // A modifier or a repeat keeps the arrow with the diagram too.
    assert.equal(
      storyKeyAction(
        key("ArrowRight", at("canvas"), { altKey: true }),
        mode,
        NATIVE,
      ),
      null,
    );
    assert.equal(
      storyKeyAction(
        key("ArrowRight", at("canvas"), { repeat: true }),
        mode,
        NATIVE,
      ),
      null,
    );
  }
  for (const [letter, op] of [
    ["m", "map"],
    ["M", "map"],
    ["s", "presenter"],
    ["e", "edit"],
  ])
    assert.deepEqual(
      storyKeyAction(key(letter, at("canvas")), "reader", NATIVE),
      { kind: "other", op },
      `reader ${letter} on a diagram`,
    );
  // A modifier or a repeat keeps the letter with the diagram.
  assert.equal(
    storyKeyAction(key("m", at("canvas"), { metaKey: true }), "reader", NATIVE),
    null,
  );
  assert.equal(
    storyKeyAction(key("s", at("canvas"), { repeat: true }), "reader", NATIVE),
    null,
  );
  // Off the diagram the same keys are the story's.
  assert.deepEqual(storyKeyAction(key("j", at("stage")), "reader"), {
    kind: "direction",
    direction: "link",
  });
  assert.deepEqual(storyKeyAction(key("J", at("stage")), "presenter"), {
    kind: "direction",
    direction: "link",
  });
  assert.deepEqual(storyKeyAction(key(" ", at("stage")), "reader"), {
    kind: "direction",
    direction: "next",
  });
  assert.deepEqual(storyKeyAction(key("PageDown", at("stage")), "presenter"), {
    kind: "direction",
    direction: "next",
  });
  assert.deepEqual(storyKeyAction(key("m", at("stage")), "reader"), {
    kind: "other",
    op: "map",
  });
  assert.deepEqual(storyKeyAction(key("s", at("stage")), "reader"), {
    kind: "other",
    op: "presenter",
  });
  assert.deepEqual(storyKeyAction(key("b", at("stage")), "presenter"), {
    kind: "other",
    op: "blank",
  });
});

/** Renders `element` into a fresh container; returns it and an unmount. */
async function render(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const rootNode = createRoot(container);
  await act(async () => rootNode.render(element));
  return {
    container,
    rerender: (next) => act(async () => rootNode.render(next)),
    unmount: async () => {
      await act(async () => rootNode.unmount());
      container.remove();
    },
  };
}

const keydown = (target, k) => {
  const event = new KeyboardEvent("keydown", {
    key: k,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
};

test("useStoryKeys runs the arrows and the reader's M, S and E from a focused diagram and leaves its other keys alone", async () => {
  const directions = [];
  const others = [];
  function Host() {
    useStoryKeys({
      mode: "reader",
      scope: { current: at("host") },
      context: () => NATIVE,
      onDirection: (direction) => directions.push(direction),
      onOther: (op) => {
        others.push(op);
      },
    });
    return null;
  }
  const view = await render(h(Host));
  const right = keydown(at("canvas"), "ArrowRight");
  assert.deepEqual(directions, ["next"]);
  assert.equal(
    right.defaultPrevented,
    true,
    "the diagram does not also scroll",
  );
  keydown(at("canvas"), "ArrowDown");
  assert.deepEqual(directions, ["next", "down"]);
  for (const other of ["j", " ", "Home"]) {
    const event = keydown(at("canvas"), other);
    assert.equal(
      event.defaultPrevented,
      false,
      `${other} stays with the diagram`,
    );
  }
  assert.deepEqual(directions, ["next", "down"]);
  assert.deepEqual(others, []);
  // Owner ruling 2026-11-23: the reader's M, S and E pass the diagram, as the arrows do.
  for (const letter of ["m", "s", "e"]) {
    const event = keydown(at("canvas"), letter);
    assert.equal(event.defaultPrevented, true, `${letter} reaches the reader`);
  }
  assert.deepEqual(others, ["map", "presenter", "edit"]);
  // A key typed outside the story's part of the page is not the story's.
  keydown(at("other"), "ArrowRight");
  assert.deepEqual(directions, ["next", "down"]);
  await view.unmount();
  keydown(at("canvas"), "ArrowRight");
  assert.deepEqual(
    directions,
    ["next", "down"],
    "unmounted, the hook listens to nothing",
  );
});

test("reader Esc goes back from the document bar too, but a menu or field outside the story keeps it", async () => {
  // Owner ruling 2026-11-22: Escape goes back from the reader to the story page, except while a
  // menu or dialog is open. The document bar (back, More) sits outside the reader's scope.
  const elsewhere = at("elsewhere");
  elsewhere.insertAdjacentHTML(
    "beforeend",
    `<div role="menu"><button id="menu-item" role="menuitem">Item</button></div>
     <input id="field" />`,
  );
  const others = [];
  function Host() {
    useStoryKeys({
      mode: "reader",
      scope: { current: at("host") },
      onDirection: () => {},
      onOther: (op) => {
        others.push(op);
      },
    });
    return null;
  }
  const view = await render(h(Host));
  const back = keydown(at("other"), "Escape");
  assert.deepEqual(others, ["overview"], "Esc on a bar button goes back");
  assert.equal(back.defaultPrevented, true);
  keydown(at("menu-item"), "Escape");
  keydown(at("field"), "Escape");
  assert.deepEqual(others, ["overview"], "a menu and a field keep their Esc");
  // Other keys typed outside the story stay outside it.
  keydown(at("other"), "s");
  assert.deepEqual(others, ["overview"]);
  await view.unmount();
  at("menu-item").parentElement.remove();
  at("field").remove();
});

test("StoryPad: Back, Up over Down, Next; dimmed runs nothing, Down waits on the gray plate", async () => {
  const nav = createNavigator(manifest("branch"));
  const actions = [];
  const onAction = (a) => actions.push(a);
  const cover = nav.start();
  const view = await render(
    h(StoryPad, { model: padModel(nav, cover), onAction }),
  );
  const buttons = () =>
    [...view.container.querySelectorAll("[data-pad]")].map(
      (b) => b.dataset.pad,
    );
  const pad = (id) => view.container.querySelector(`[data-pad="${id}"]`);
  assert.deepEqual(buttons(), ["link", "back", "up", "down", "next"]);
  assert.equal(pad("back").getAttribute("aria-disabled"), "true");
  assert.equal(pad("next").getAttribute("aria-disabled"), null);
  assert.equal(
    pad("next").getAttribute("aria-label"),
    "Next, The architecture",
  );
  assert.equal(pad("link").getAttribute("aria-keyshortcuts"), "J");
  assert.equal(pad("down").hasAttribute("data-waiting"), false);
  assert.doesNotMatch(pad("down").className, /bg-secondary/);
  // No key chips on the buttons: the name and the key are in the tooltip.
  assert.equal(view.container.textContent, "");

  await act(async () => pad("back").click());
  assert.deepEqual(actions, [], "a dimmed direction runs nothing");
  await act(async () => pad("next").click());
  await act(async () => pad("link").click());
  assert.deepEqual(actions, [move("next"), move("link")]);

  // On sc-arch a detour waits: Down on the gray plate, the only one.
  const arch = press(nav, cover, "next");
  await view.rerender(h(StoryPad, { model: padModel(nav, arch), onAction }));
  assert.deepEqual(buttons(), ["back", "up", "down", "next"]);
  assert.equal(pad("down").hasAttribute("data-waiting"), true);
  assert.match(pad("down").className, /bg-secondary/);
  assert.deepEqual(
    [...view.container.querySelectorAll(".bg-secondary")].map(
      (b) => b.dataset.pad,
    ),
    ["down"],
  );
  await act(async () => pad("down").click());
  assert.deepEqual(actions.at(-1), move("down"));

  // The last press: Next is Finish.
  let end = arch;
  while (nav.successor(end).kind !== "end") end = nav.next(end);
  await view.rerender(h(StoryPad, { model: padModel(nav, end), onAction }));
  assert.equal(pad("next").hasAttribute("data-finish"), true);
  await act(async () => pad("next").click());
  assert.deepEqual(actions.at(-1), { kind: "finish" });
  await view.unmount();
});

test("StoryPad: Down's tooltip ends at its own edge, left of Next, not centred over it (target-20)", async () => {
  const nav = createNavigator(manifest("branch"));
  const arch = press(nav, nav.start(), "next");
  const view = await render(
    h(StoryPad, { model: padModel(nav, arch), onAction() {} }),
  );
  const tipOf = async (id) => {
    const button = view.container.querySelector(`[data-pad="${id}"]`);
    await act(async () => {
      button.focus();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const tip = document.querySelector(
      '[data-slot="story-pad-tip"][data-state]',
    );
    const align = tip?.getAttribute("data-align") ?? null;
    await act(async () => {
      button.blur();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return align;
  };
  assert.equal(await tipOf("down"), "end");
  assert.equal(await tipOf("up"), "end");
  assert.equal(await tipOf("back"), "end");
  assert.equal(await tipOf("next"), "center");
  await view.unmount();
});

test("the reader's session runs the pad's moves; a scene alone moves nowhere", async () => {
  const manifest = pilotManifest();
  const adapterFor = (scene) => ({
    capabilities: {
      beats: false,
      capture: false,
      native: false,
      frame: false,
      media: false,
    },
    load: () => Promise.resolve(),
    render(element) {
      element.textContent = scene.title;
    },
    focus() {},
    pause() {},
    dispose() {},
    staticFallback: () => null,
    accessibleDescription: () => scene.title,
  });
  const hash = `#story/${manifest.story}`;
  window.history.replaceState({}, "", hash);
  const session = createExploreSession({
    manifest,
    hash,
    adapterFor,
    persist: false,
  });
  const stage = document.createElement("div");
  document.body.append(stage);
  session.attachStage(stage);
  const at = () => {
    const { state } = session.snapshot();
    return [state.node, state.stack.length];
  };
  try {
    await session.start("rt-main");
    await session.move("next");
    assert.deepEqual(at(), ["s-overview", 0]);
    await session.move("down");
    assert.deepEqual(at(), ["s-arch", 1]);
    // DG-442: s-arch has a detour of its own; Down goes deeper.
    await session.move("down");
    assert.deepEqual(at(), ["s-security", 2]);
    await session.move("up");
    assert.deepEqual(at(), ["s-arch", 1]);
    await session.move("up");
    assert.deepEqual(at(), ["s-overview", 0]);
    await session.move("up");
    assert.deepEqual(at(), ["s-overview", 0], "no way up on the route");
    await session.enterAlone("s-security");
    await session.move("link");
    assert.equal(session.snapshot().state.node, "s-security", "alone: no link");
  } finally {
    session.dispose();
    stage.remove();
  }
});

test("the reader reads each quick key at the place the key before it reached (DG-442)", async () => {
  const manifest = pilotManifest();
  const adapterFor = (scene) => ({
    capabilities: {
      beats: false,
      capture: false,
      native: false,
      frame: false,
      media: false,
    },
    // Each scene takes a moment to load: keys pressed meanwhile wait their turn.
    load: () => new Promise((resolve) => setTimeout(resolve, 5)),
    render(element) {
      element.textContent = scene.title;
    },
    focus() {},
    pause() {},
    dispose() {},
    staticFallback: () => null,
    accessibleDescription: () => scene.title,
  });
  const hash = `#story/${manifest.story}`;
  window.history.replaceState({}, "", hash);
  const session = createExploreSession({
    manifest,
    hash,
    adapterFor,
    persist: false,
  });
  const stage = document.createElement("div");
  document.body.append(stage);
  session.attachStage(stage);
  const at = () => {
    const { state } = session.snapshot();
    return [state.node, state.stack.length];
  };
  try {
    await session.start("rt-main");
    assert.deepEqual(at(), ["s-open", 0]);
    // Right then Down at once: Down is read on the overview, which has detours.
    await Promise.all([session.move("next"), session.move("down")]);
    assert.deepEqual(at(), ["s-arch", 1]);
    await Promise.all([session.move("up"), session.move("up")]);
    assert.deepEqual(at(), ["s-overview", 0], "the second Up finds no way up");
    // Left twice at once: one scene back, then nothing before the start.
    await Promise.all([session.move("back"), session.move("back")]);
    assert.deepEqual(at(), ["s-open", 0]);
  } finally {
    session.dispose();
    stage.remove();
  }
});
