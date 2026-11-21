// DG-365 (RS-32 D6): one undo and redo history for Story, Slides and Source.
//
// - The source editor's keys step the story's history inside the editor's frame, before the
//   editor's own undo sees them, and stop there: one press is one step (`routeStoryUndoKeys`).
// - A change made by an operation is a step of its own, never merged with typing around it
//   (`recordStoryChange`).
// - The story map (studio) steps the same history: an edit made in Source after a studio change is
//   taken back first by the studio's Ctrl+Z, then the studio's change, never refused as "stale".
// - The Slides view's Insert menu offers pictures and diagrams by name, as `ws/<id>`.
// - The slide editor walk's story: the create body matches the API's CreateStory, the filmstrip's
//   Add writes `s-slide-1`, and the typed body and the undone layout give the text the walk reads.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const noCss = {
  name: "story-one-undo-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-one-undo-css" : null),
  load: (id) => (id === "\0story-one-undo-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const studio = await server.ssrLoadModule(
  "/scripts/tests/helpers/story-studio-entry.ts",
);
const history = await server.ssrLoadModule(
  "/src/story-editor/story-history.ts",
);
const actions = await server.ssrLoadModule(
  "/src/story-editor/slide-actions.ts",
);
const { slideAssetFinder } = await server.ssrLoadModule(
  "/src/managed/story-slide-assets.ts",
);
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { StoryStudio, studioActions } = studio;
const {
  observeStorySource,
  recordStoryChange,
  resetStoryHistory,
  routeStoryUndoKeys,
  storyHistoryActions,
} = history;

beforeEach(() => {
  resetStoryHistory();
  studioActions.reset();
});

const keydown = (init) =>
  new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });

test("the source editor's Cmd+Z steps the story's history once and never reaches the editor's own undo", () => {
  const P = "/stories/source-keys";
  let text = "a";
  const write = (next) => {
    text = next;
    observeStorySource(P, next);
  };
  observeStorySource(P, "a", 0);
  observeStorySource(P, "a b", 1000);
  observeStorySource(P, "a b c", 2000);
  text = "a b c";
  // The editor's frame, its text area inside, and the page around it.
  const frame = document.createElement("div");
  frame.className = "monaco-editor";
  const area = document.createElement("textarea");
  frame.append(area);
  document.body.append(frame);
  let editorUndo = 0;
  let pageUndo = 0;
  area.addEventListener("keydown", () => (editorUndo += 1));
  const onPage = () => (pageUndo += 1);
  window.addEventListener("keydown", onPage);
  const unbind = routeStoryUndoKeys(frame, P, () => text, write);
  try {
    const undo = keydown({ key: "z", metaKey: true });
    area.dispatchEvent(undo);
    assert.equal(text, "a b", "one press, one step back");
    assert.equal(undo.defaultPrevented, true);
    assert.equal(editorUndo, 0, "the editor's own undo never sees the key");
    assert.equal(pageUndo, 0, "the page's binding never sees it either");
    area.dispatchEvent(keydown({ key: "z", ctrlKey: true, shiftKey: true }));
    assert.equal(text, "a b c", "Shift+Ctrl+Z redoes");
    area.dispatchEvent(keydown({ key: "y", ctrlKey: true }));
    assert.equal(text, "a b c", "nothing left to redo");
    area.dispatchEvent(keydown({ key: "a", metaKey: true }));
    assert.equal(editorUndo, 1, "other keys reach the editor");
    unbind();
    area.dispatchEvent(keydown({ key: "z", metaKey: true }));
    assert.equal(text, "a b c", "unbound, the history is not stepped");
  } finally {
    window.removeEventListener("keydown", onPage);
    frame.remove();
  }
});

test("an operation's change is a step of its own between bursts of typing", () => {
  const P = "/stories/op-step";
  observeStorySource(P, "a", 0);
  observeStorySource(P, "ab", 100);
  // An operation 100 ms after typing, then typing 100 ms after it: three steps, not one.
  recordStoryChange(P, "ab", "ab\n--- {#s-slide-1}", 200);
  observeStorySource(P, "ab\n--- {#s-slide-1}\nx", 300);
  let text = "ab\n--- {#s-slide-1}\nx";
  const write = (next) => (text = next);
  assert.ok(storyHistoryActions.undo(P, text, write));
  assert.equal(text, "ab\n--- {#s-slide-1}");
  assert.ok(storyHistoryActions.undo(P, text, write));
  assert.equal(text, "ab");
  // A history no view started yet begins at the text the operation ran on.
  const Q = "/stories/op-first";
  recordStoryChange(Q, "one", "two", 0);
  text = "two";
  assert.ok(storyHistoryActions.undo(Q, text, write));
  assert.equal(text, "one");
});

const STORY = `---
kind: customer-pitch
template: corporate
title: "Last stop"
story:
  routes:
    - title: "Main"
      id: rt-main
      default: true
      stops: [s-open, s-mid, s-end]
---

--- {#s-open layout=cover}
# Last stop

--- {#s-mid}
# The middle

What it is about.

--- {#s-end layout=end}
::slot{name=cta}
Thank you
`;

test("the story map's Ctrl+Z takes back an edit made in Source first, then its own change: one history", async () => {
  const P = "/stories/one-history";
  const page = { text: STORY, set: null };
  function Host() {
    const [current, setText] = useState(STORY);
    page.text = current;
    page.set = setText;
    return h(StoryStudio, {
      path: P,
      text: current,
      onSourceEdit: setText,
      editable: true,
      phone: false,
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => {
    reactRoot.render(
      h(ThemeProvider, { storageKey: null, motionStorageKey: null }, h(Host)),
    );
  });
  try {
    const row = () => host.querySelector('[data-outline-id="s-mid"]');
    const undoButton = () => host.querySelector('[data-slot="studio-undo"]');
    assert.equal(undoButton().disabled, true, "nothing to undo yet");
    // A studio change: rename the middle stop.
    await act(async () => row().dispatchEvent(keydown({ key: "F2" })));
    const field = host.querySelector('[data-slot="studio-outline-rename"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(field, "The heart");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => field.dispatchEvent(keydown({ key: "Enter" })));
    const renamed = page.text;
    assert.match(renamed, /# The heart/);
    // An edit in Source: another view writes the same text store.
    const typed = renamed.replace(
      "What it is about.",
      "What it is about, typed in Source.",
    );
    await act(async () => page.set(typed));
    assert.equal(undoButton().disabled, false);
    await act(async () =>
      row().dispatchEvent(keydown({ key: "z", ctrlKey: true })),
    );
    assert.equal(page.text, renamed, "the Source edit is taken back first");
    await act(async () =>
      row().dispatchEvent(keydown({ key: "z", ctrlKey: true })),
    );
    assert.equal(page.text, STORY, "then the studio's rename");
    assert.equal(undoButton().disabled, true, "the history is at its start");
    await act(async () =>
      row().dispatchEvent(keydown({ key: "z", ctrlKey: true, shiftKey: true })),
    );
    assert.equal(page.text, renamed, "Redo brings the rename back");
    assert.deepEqual(storyHistoryActions.counts(P), { undo: 1, redo: 1 });
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

test("the Insert menu's picture and diagram finders list the person's assets of that kind as ws/<id>", async () => {
  const items = (rows) => ({ items: rows });
  const reads = {
    listDocuments: async ({ view }) =>
      view === "mine"
        ? items([
            {
              id: "11111111-1111-4111-8111-111111111111",
              title: "Team photo",
              kind: "image",
              updatedAt: "2026-11-20",
            },
            {
              id: "22222222-2222-4222-8222-222222222222",
              title: "Data flow",
              kind: "diagram",
              updatedAt: "2026-11-21",
            },
            {
              id: "33333333-3333-4333-8333-333333333333",
              title: "Notes",
              kind: "doc",
              updatedAt: "2026-11-19",
            },
          ])
        : items([]),
    listLibrary: async () =>
      items([
        {
          id: "44444444-4444-4444-8444-444444444444",
          title: "Engine",
          kind: "component",
          updatedAt: "2026-11-18",
        },
      ]),
  };
  const find = slideAssetFinder(reads);
  assert.deepEqual(await find("picture"), [
    { ref: "ws/11111111-1111-4111-8111-111111111111", name: "Team photo" },
  ]);
  assert.deepEqual(await find("diagram"), [
    { ref: "ws/22222222-2222-4222-8222-222222222222", name: "Data flow" },
    { ref: "ws/44444444-4444-4444-8444-444444444444", name: "Engine" },
  ]);
});

test("the slide editor walk's story: CreateStory's body, the new slide's s-slide-1, the saved texts the walk reads", async () => {
  const api = JSON.parse(await read("schema/managed-api.v1.json"));
  const create = api.components.schemas.CreateStory;
  assert.deepEqual([...create.required].sort(), ["folderId", "title", "yaml"]);
  assert.equal(create.additionalProperties, false);
  const created =
    api.paths["/api/v1/stories"].post.responses["201"].content[
      "application/json"
    ].schema;
  assert.equal(
    created.$ref,
    "#/components/schemas/Document",
    "the walk reads body.id",
  );
  assert.ok(api.components.schemas.Document.required.includes("id"));

  // The walk's own source (scripts/tests/helpers/slide-editor-walk.mjs, `storySource`).
  const walk = await read("scripts/tests/helpers/slide-editor-walk.mjs");
  const title = "Slide editor light 1";
  const source = [
    "---",
    "template: corporate",
    `title: ${JSON.stringify(title)}`,
    "---",
    "",
    "--- {#s-first layout=title-content}",
    "# The first slide",
    "",
    "A sentence on the first slide.",
    "",
  ].join("\n");
  assert.ok(
    walk.includes('"--- {#s-first layout=title-content}"') &&
      walk.includes('"template: corporate"'),
    "the walk still writes this story",
  );

  const manifest = parse(
    await read("tests/fixtures/design/corporate.story-template.yaml"),
  );
  const layouts = Object.keys(manifest.layouts ?? {});
  assert.ok(
    layouts.includes("title-content") && layouts.includes("title-2-content"),
  );
  const apply = (text, ops) => {
    const result = actions.applyEditorOperations(text, ops);
    assert.equal(result.ok, true, result.message);
    return result.text;
  };
  const added = apply(
    source,
    actions.filmstripOperations(source, "add", "s-first", {
      layouts,
      layout: "title-content",
      route: null,
    }),
  );
  assert.ok(added.includes("--- {#s-slide-1 layout=title-content}"), added);
  const main = manifest.layouts["title-content"].main ?? null;
  const slot = { region: main === "content" ? null : "content" };
  const fill = actions.fillSlotOperation(
    added,
    "s-slide-1",
    slot,
    "Our first sentence on a new slide",
  );
  assert.ok(fill, "the empty body takes typed text");
  const filled = apply(added, [fill]);
  assert.match(
    filled,
    /--- \{#s-slide-1 layout=title-content\}\nOur first sentence on a new slide\n/,
  );
});
