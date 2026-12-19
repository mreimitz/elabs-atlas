// DG-293 (slice S4, the DG-225 rule): a story's order belongs to the studio's map, outline and
// route editor, so the slide views carry no slide-reorder control. The filmstrip's menu offers
// exactly add, duplicate, duplicate and animate, hide or show, and delete; neither the
// filmstrip, the slides pane nor the hosted slides surface takes a drag or offers a move. The
// build panel's reorder (src/story-editor/build-panel.tsx) is the order of a slide's animation
// builds, not of the slides, and is not covered here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, "utf8");

const SLIDE_VIEWS = [
  "src/story-editor/filmstrip.tsx",
  "src/story-editor/slides-pane.tsx",
  "src/managed/story-slides.tsx",
];

test("the filmstrip's menu offers exactly its six actions, none of them a move", () => {
  const source = read("src/story-editor/filmstrip.tsx");
  const actions = new Set(
    [...source.matchAll(/data-filmstrip-action=\{?"?([^"}\s]+)/g)].map(
      (m) => m[1],
    ),
  );
  // The hide item names its action by condition: `shown ? "hide" : "show"`.
  actions.delete("shown");
  if (/data-filmstrip-action=\{shown \? "hide" : "show"\}/.test(source)) {
    actions.add("hide");
    actions.add("show");
  }
  assert.deepEqual([...actions].sort(), [
    "add",
    "delete",
    "duplicate",
    "duplicate-animate",
    "hide",
    "show",
  ]);
  const type = read("src/story-editor/slide-actions.ts").match(
    /export type FilmstripAction =([^;]+);/,
  );
  assert.ok(type, "FilmstripAction is declared");
  assert.deepEqual(
    [...type[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(),
    ["add", "delete", "duplicate", "duplicate-animate", "hide", "show"],
  );
});

for (const path of SLIDE_VIEWS) {
  test(`${path} takes no drag of a slide and offers no reorder or move`, () => {
    const code = read(path)
      // Comments describe what the view does; only the code is checked.
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const pattern of [
      /\bdraggable\b/,
      /\bonDrag(Start|Over|End|Enter|Leave)?\b/,
      /\bonDrop\b/,
      /@dnd-kit|useSortable|Reorder\.|Sortable/,
      /reorder|moveSlide|moveScene|move(Up|Down)\b/i,
      /"Move\b/,
      /\bGripVertical\b|\bGripHorizontal\b|\bArrowUpDown\b/,
    ])
      assert.doesNotMatch(code, pattern, `${path}: ${pattern}`);
  });
}
