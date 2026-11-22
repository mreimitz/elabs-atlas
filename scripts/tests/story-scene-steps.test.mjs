/**
 * DG-368 milestone 5: the steps editor of a diagram or illustration stop. The panel model builds
 * `setSceneBeats` calls the operation's own fixtures describe; the mounted panel adds, renames,
 * moves and removes steps, each as one write; a refusal shows its message and writes nothing; a
 * reader sees the list without controls.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, beforeEach, test } from "node:test";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "story-steps-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-steps-css" : null),
  load: (id) => (id === "\0story-steps-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const studio = await server.ssrLoadModule(
  "/scripts/tests/helpers/story-studio-entry.ts",
);
const { scenePanel } = await server.ssrLoadModule(
  "/src/story-studio/scene-panel.tsx",
);
const steps = await server.ssrLoadModule("/src/story-studio/scene-steps.tsx");
const { dispatchStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/dispatch.ts",
);
const { StoryStudio, studioActions } = studio;
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const read = (p) =>
  readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const BASE = read("tests/fixtures/stories-rework/base.md");
const P = "/stories/steps";
const labelsOf = (host) =>
  [...host.querySelectorAll('[data-slot="scene-steps-name"]')].map(
    (i) => i.value,
  );
const orderOf = (text) =>
  [...text.matchAll(/- id: (bt-[a-z0-9]+)/g)].map((m) => m[1]);

test("the model builds the operations the fixtures describe", () => {
  const beats = [{ id: "bt-src" }, { id: "bt-eng" }];
  assert.deepEqual(steps.moveStep("sc-arch", beats, 1, 0), {
    op: "setSceneBeats",
    sceneId: "sc-arch",
    action: "move",
    beatId: "bt-eng",
    after: null,
  });
  assert.equal(steps.moveStep("sc-arch", beats, 0, 0), null);
  const three = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.equal(steps.moveStep("s", three, 0, 2).after, "c");
  assert.equal(steps.moveStep("s", three, 2, 1).after, "a");
  assert.equal(steps.addStep("s", "X").after, undefined);
  assert.equal(steps.addStep("s", "X", null).after, null);
  // Each call is the fixture's operation, run on the base story.
  const move = JSON.parse(
    read("tests/fixtures/stories-rework/operations/scene-beats-move.json"),
  );
  const run = dispatchStoryOperations(BASE, [
    steps.moveStep("sc-arch", beats, 1, 0),
  ]);
  assert.equal(run.ok, true);
  assert.equal(run.text, read(move.after));
});

let mounted = null;
beforeEach(async () => {
  if (mounted) {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    mounted = null;
  }
  studioActions.reset();
});
const frame = () =>
  act(async () => new Promise((done) => requestAnimationFrame(done)));

async function mount(text, editable = true) {
  const page = { text, writes: [] };
  function Host() {
    const [current, setText] = useState(text);
    page.text = current;
    return h(StoryStudio, {
      path: P,
      text: current,
      onSourceEdit: (next) => {
        page.writes.push(next);
        setText(next);
      },
      editable,
      phone: false,
      extensions: { panels: [scenePanel()] },
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const r = createRoot(host);
  await act(async () =>
    r.render(
      h(ThemeProvider, { storageKey: null, motionStorageKey: null }, h(Host)),
    ),
  );
  mounted = { root: r, host };
  await act(async () => studioActions.select(P, "sc-arch", true));
  await frame();
  const toggle = host.querySelector('[data-slot="studio-panel-toggle"]');
  if (toggle && !host.querySelector('[data-slot="scene-steps"]'))
    await act(async () =>
      toggle.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
  return { page, host };
}
const click = (el) =>
  act(async () =>
    el.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    ),
  );
async function type(input, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = (el) =>
  act(async () =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );

test("the steps are listed in order, and each change is one write", async () => {
  const { page, host } = await mount(BASE);
  assert.deepEqual(labelsOf(host), ["Sources", "Engine"]);

  await type(
    host.querySelectorAll('[data-slot="scene-steps-name"]')[0],
    "Inputs",
  );
  await enter(host.querySelectorAll('[data-slot="scene-steps-name"]')[0]);
  assert.equal(page.writes.length, 1, "a rename is one write");
  assert.deepEqual(labelsOf(host), ["Inputs", "Engine"]);

  await click(host.querySelectorAll('[data-slot="scene-steps-down"]')[0]);
  assert.equal(page.writes.length, 2, "a move is one write");
  assert.deepEqual(orderOf(page.text).slice(0, 2), ["bt-eng", "bt-src"]);

  await click(host.querySelectorAll('[data-slot="scene-steps-add-after"]')[0]);
  await type(host.querySelector('[data-slot="scene-steps-new"]'), "Cache");
  await enter(host.querySelector('[data-slot="scene-steps-new"]'));
  assert.equal(page.writes.length, 3, "an add is one write");
  assert.deepEqual(labelsOf(host), ["Engine", "Cache", "Inputs"]);

  await click(host.querySelector('[data-slot="scene-steps-add"]'));
  await type(host.querySelector('[data-slot="scene-steps-new"]'), "Report");
  await click(host.querySelector('[data-slot="scene-steps-confirm"]'));
  assert.deepEqual(labelsOf(host), ["Engine", "Cache", "Inputs", "Report"]);

  await click(host.querySelectorAll('[data-slot="scene-steps-remove"]')[1]);
  assert.deepEqual(labelsOf(host), ["Engine", "Inputs", "Report"]);
  assert.equal(page.writes.length, 5);
});

test("a refusal shows its message and writes nothing", async () => {
  const { page, host } = await mount(BASE);
  await click(host.querySelector('[data-slot="scene-steps-add"]'));
  await type(host.querySelector('[data-slot="scene-steps-new"]'), "   ");
  await enter(host.querySelector('[data-slot="scene-steps-new"]'));
  assert.equal(page.writes.length, 0);
  assert.match(
    host.querySelector('[data-slot="scene-steps-refused"]')?.textContent ?? "",
    /^Not changed: /,
  );
  assert.equal(page.text, BASE);
});

test("a reader sees the steps without controls", async () => {
  const { host } = await mount(BASE, false);
  const list = host.querySelector('[data-slot="scene-steps"]');
  assert.ok(list);
  assert.deepEqual(
    [...list.querySelectorAll('[data-slot="scene-steps-label"]')].map(
      (e) => e.textContent,
    ),
    ["Sources", "Engine"],
  );
  assert.equal(list.querySelectorAll("button, input").length, 0);
});

test("a stop of another kind has no steps editor", async () => {
  const { host } = await mount(BASE);
  await act(async () => studioActions.select(P, "sc-query", true));
  await frame();
  assert.equal(host.querySelector('[data-slot="scene-steps"]'), null);
});

test("the labels never say scene", () => {
  const said = JSON.stringify(
    Object.values(steps.SCENE_STEPS_LABELS).map((v) =>
      typeof v === "function" ? v("Name") : v,
    ),
  );
  assert.doesNotMatch(said, /\bscenes?\b/i);
});
