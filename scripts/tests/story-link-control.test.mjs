/**
 * DG-370: the slide editor's Link control writes through `linkElement` only (RS-32 operations
 * contract, "Slide editor | Link | linkElement"), byte for byte the operation fixtures'
 * `after` files (tests/fixtures/stories-rework/operations/link-*.json), never edited here.
 *
 * - `linkElementOperation` run through `applyEditorOperations` gives the fixtures' bytes, and
 *   `readElementLink` reads each link back; null removes it.
 * - `linkScenes` lists the story's scenes by label, the fixture's target among them; a title's
 *   `==marks==` are dropped and two same-titled scenes carry their ids.
 * - The Slide tab's Link section (`ElementLinkSection`) links a box to a web address from its
 *   address field (the website fixture's bytes), says the link it holds, and Remove writes the
 *   removal; a refused address writes nothing; a reader sees no Remove, cannot pick a scene
 *   and cannot apply.
 *
 * - `buttonPlace` puts the words Link button where it covers no other slot (above, else beside or
 *   below), and `popoverSide` opens the popover on a side with room, below first.
 *
 * The scene picker (a menu) is driven in the browser (scripts/tests/story-links-browser.mjs).
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-link-control.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const rootPath = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(rootPath);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${rootPath}${path}`);
const {
  ElementLinkSection,
  buttonPlace,
  LINK_LABELS,
  linkElementOperation,
  linkScenes,
  popoverSide,
  readElementLink,
} = await load("src/story-editor/link-control.tsx");
const { applyEditorOperations } = await load(
  "src/story-editor/slide-actions.ts",
);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const REWORK = `${rootPath}tests/fixtures/stories-rework/`;
const read = (path) => readFileSync(`${REWORK}${path}`, "utf8");
const base = read("base.md");
const fixture = (name) => JSON.parse(read(`operations/${name}.json`));

test("linkElement from the control's operation gives the fixtures' bytes", () => {
  for (const name of ["link-scene", "link-website"]) {
    const { operations, after: afterPath, previews } = fixture(name);
    const { slideId, elementId, target } = operations[0];
    const result = applyEditorOperations(base, [
      linkElementOperation(slideId, elementId, target),
    ]);
    assert.equal(result.ok, true, name);
    assert.equal(
      result.text,
      readFileSync(`${rootPath}${afterPath}`, "utf8"),
      name,
    );
    assert.deepEqual(result.previews, previews, name);
    assert.deepEqual(readElementLink(result.text, slideId, elementId), target);
    assert.equal(readElementLink(base, slideId, elementId), null);
    const removed = applyEditorOperations(result.text, [
      linkElementOperation(slideId, elementId, null),
    ]);
    assert.equal(removed.ok, true);
    assert.equal(readElementLink(removed.text, slideId, elementId), null);
  }
});

test("the scene picker lists the story's scenes by label", () => {
  const scenes = linkScenes(base);
  const ids = scenes.map((s) => s.id);
  assert.ok(ids.includes("sc-arch"), ids.join(" "));
  assert.equal(new Set(ids).size, ids.length, "each scene once");
  for (const scene of scenes) assert.ok(scene.label.trim(), scene.id);
});

test("the scene picker drops highlight marks and tells same-titled scenes apart", () => {
  assert.match(base, /^# One platform, from source to ==answer==$/m);
  const label = (scenes, id) => scenes.find((s) => s.id === id)?.label;
  assert.equal(
    label(linkScenes(base), "s-overview"),
    "One platform, from source to answer",
  );
  const twin = base.replace("# Security detail", "# Business value");
  assert.notEqual(twin, base);
  const scenes = linkScenes(twin);
  assert.equal(label(scenes, "s-value"), "Business value (s-value)");
  assert.equal(label(scenes, "s-security"), "Business value (s-security)");
  assert.equal(label(scenes, "s-next"), label(linkScenes(base), "s-next"));
});

async function render(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const writes = [];
  const draw = (source) =>
    act(async () =>
      root.render(
        h(ElementLinkSection, {
          slideId: "s-overview",
          elementId: "b-sources",
          editable: true,
          ...props,
          source,
          onSourceEdit: (next) => writes.push(next),
        }),
      ),
    );
  await draw(props.source);
  return {
    writes,
    draw,
    q: (s) => host.querySelector(s),
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

async function type(input, value) {
  const set = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
const submit = (form) =>
  act(async () => {
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
const click = (el) =>
  act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });

test("the Link section links a box to a web address and removes it", async () => {
  const website = fixture("link-website");
  const view = await render({ source: base });
  assert.equal(
    view.q('[data-slot="story-link-current"]').textContent,
    LINK_LABELS.none,
  );
  assert.equal(view.q('[data-slot="story-link-remove"]'), null);

  await type(view.q('[data-slot="story-link-address"]'), "javascript:alert(1)");
  await submit(view.q('[data-slot="story-link-address"]').form);
  assert.equal(view.writes.length, 0, "a refused address writes nothing");
  assert.equal(
    view.q('[data-slot="story-link-refusal"]').textContent,
    LINK_LABELS.badAddress,
  );

  await type(
    view.q('[data-slot="story-link-address"]'),
    website.operations[0].target.url,
  );
  await submit(view.q('[data-slot="story-link-address"]').form);
  assert.equal(view.writes.length, 1);
  const linked = readFileSync(`${rootPath}${website.after}`, "utf8");
  assert.equal(view.writes[0], linked, "the website fixture's bytes");

  await view.draw(linked);
  assert.equal(
    view.q('[data-slot="story-link-current"]').textContent,
    LINK_LABELS.toAddress(website.operations[0].target.url),
  );
  await click(view.q('[data-slot="story-link-remove"]'));
  assert.equal(view.writes.length, 2);
  assert.equal(
    view.writes[1],
    applyEditorOperations(linked, [
      linkElementOperation("s-overview", "b-sources", null),
    ]).text,
    "Remove is linkElement with no target",
  );
  await view.close();
});

test("a reader sees the link without a way to change it", async () => {
  const linked = read("operations/link-scene.after.md");
  const view = await render({
    source: linked,
    elementId: "b-engine",
    editable: false,
  });
  const label = linkScenes(linked).find((s) => s.id === "sc-arch").label;
  assert.equal(
    view.q('[data-slot="story-link-current"]').textContent,
    LINK_LABELS.toScene(label),
  );
  assert.equal(view.q('[data-slot="story-link-remove"]'), null);
  assert.equal(
    view.q('[data-slot="story-link-scene"]').disabled,
    true,
    "the scene picker is closed to a reader",
  );
  assert.equal(view.q('[data-slot="story-link-apply"]').disabled, true);
  assert.equal(view.q('[data-slot="story-link-address"]').readOnly, true);
  await view.close();
});

test("the Link button and its popover keep clear of other slots and the text", () => {
  const box = (left, top, right, bottom) => ({ left, top, right, bottom });
  const editor = box(100, 200, 700, 500);
  const bounds = box(0, 0, 1000, 800);
  assert.equal(buttonPlace(editor, 60, 28, [], bounds), 0, "above when free");
  const subtitle = box(100, 150, 700, 190);
  assert.equal(
    buttonPlace(editor, 60, 28, [subtitle], bounds),
    1,
    "beside when a subtitle sits above",
  );
  assert.equal(
    buttonPlace(box(100, 200, 960, 500), 60, 28, [subtitle], bounds),
    2,
    "on the left when the right has no room",
  );
  assert.equal(
    buttonPlace(
      box(0, 200, 1000, 500),
      60,
      28,
      [box(0, 150, 1000, 190)],
      bounds,
    ),
    3,
    "below when neither side has room",
  );
  const view = { width: 1000, height: 800 };
  assert.equal(popoverSide(editor, 288, 240, view), "bottom");
  assert.equal(popoverSide(box(100, 300, 700, 700), 288, 240, view), "top");
  assert.equal(popoverSide(box(100, 100, 600, 700), 288, 240, view), "right");
  assert.equal(popoverSide(box(400, 100, 1000, 700), 288, 240, view), "left");
});
