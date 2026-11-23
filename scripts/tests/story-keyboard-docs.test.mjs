/**
 * DG-289b, the story keyboard (acceptance 10, and the focus rules of acceptance 9 at unit level):
 *
 * - every key the controller exposes (`STORY_KEYS`, plus `Esc` for leaving a frame and closing
 *   the map) has a row in the "Stories" table of docs/keyboard.md, written as the control strip
 *   shows it (`keyNamesFor`), and the row names the operation;
 * - the chrome's focus rules (src/story-player/chrome/story-keys.ts): keys stop in a text field,
 *   a frame, media, a native scene, an open menu, a focused button's own Space, and on repeat.
 *
 * Run: node --test scripts/tests/story-keyboard-docs.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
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

const dom = new JSDOM("<!doctype html><body></body>");
for (const name of [
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLIFrameElement",
  "HTMLMediaElement",
])
  globalThis[name] = dom.window[name];

const { STORY_KEYS } = await load("src/story-player/navigation.ts");
const { keyName, keyNamesFor, focusOwnerOf, storyKeyOperation } = await load(
  "src/story-player/chrome/story-keys.ts",
);

/**
 * The "Stories" section's own table rows as `{ keys: string[], text }`: the player's keys, up to
 * the first subsection (Present and Story studio document their own surfaces' keys).
 */
function storiesTable() {
  const doc = readFileSync(`${root}docs/keyboard.md`, "utf8");
  const section = /^## Stories\n([\s\S]*?)(?=^#{2,3} )/m.exec(doc)?.[1];
  assert.ok(section, 'docs/keyboard.md has a "## Stories" section');
  const rows = section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) => line.split("|").map((cell) => cell.trim()));
  assert.ok(rows.length, "the Stories section has a table");
  return rows.map(([, keys, text]) => ({
    keys: [...keys.matchAll(/`([^`]+)`/g)].map((m) => m[1]),
    text,
  }));
}

/** The word a row must use for each operation. */
const WORDS = {
  continue: "Continue",
  explore: "Explore",
  return: "Return",
  back: "Back",
  map: "Map",
  overview: "overview",
  "leave-frame": "Leave a frame",
  "close-map": "close the map",
  link: "Jump",
};

test("every shortcut the controller exposes is in the Stories table, named as the strip names it", () => {
  const rows = storiesTable();
  const exposed = [
    ...STORY_KEYS.map((row) => ({ key: row.key, op: row.op })),
    { key: "Escape", op: "leave-frame" },
    { key: "Escape", op: "close-map" },
  ];
  for (const { key, op } of exposed) {
    const name = keyName(key);
    assert.ok(
      keyNamesFor(op).includes(name),
      `the strip shows ${name} for ${op}`,
    );
    const row = rows.find((r) => r.keys.includes(name));
    assert.ok(row, `docs/keyboard.md Stories lists \`${name}\` (${op})`);
    assert.ok(
      row.text.includes(WORDS[op]),
      `the \`${name}\` row says "${WORDS[op]}": ${row.text}`,
    );
  }
  // No row documents a key the controller does not have.
  const known = new Set([...exposed.map((e) => keyName(e.key))]);
  for (const row of rows)
    for (const name of row.keys)
      assert.ok(known.has(name), `\`${name}\` is a story key`);
});

const doc = dom.window.document;
doc.body.innerHTML = `
  <nav data-slot="story-control-strip"><button id="btn">Back</button></nav>
  <div role="menu"><div role="menuitem" id="item" tabindex="-1">A</div></div>
  <section data-story-stage>
    <div id="stage" tabindex="0"></div>
    <input id="field" type="text" />
    <input id="check" type="checkbox" />
    <textarea id="area"></textarea>
    <div id="editable" contenteditable="true"></div>
    <iframe id="frame"></iframe>
    <video id="video"></video>
  </section>`;
const at = (id) => doc.getElementById(id);
const key = (k, target, extra = {}) => ({
  key: k,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  target,
  ...extra,
});

test("the focus owner: text fields, frames, media, a native stage, the strip", () => {
  assert.equal(focusOwnerOf(at("field")), "text-field");
  assert.equal(focusOwnerOf(at("area")), "text-field");
  assert.equal(focusOwnerOf(at("check")), "stage");
  assert.equal(focusOwnerOf(at("frame")), "frame");
  assert.equal(focusOwnerOf(at("video")), "media");
  assert.equal(focusOwnerOf(at("stage")), "stage");
  assert.equal(focusOwnerOf(at("stage"), { stageKeysLocal: true }), "canvas");
  // The stage container itself stays the story's, even for a native scene.
  const container = doc.querySelector("[data-story-stage]");
  assert.equal(focusOwnerOf(container, { stageKeysLocal: true }), "stage");
  assert.equal(focusOwnerOf(at("btn")), "chrome");
  assert.equal(focusOwnerOf(at("field"), { mapOpen: true }), "map");
});

test("story keys stop where focus keeps its own keys", () => {
  assert.equal(storyKeyOperation(key("ArrowRight", at("stage"))), "continue");
  assert.equal(storyKeyOperation(key("ArrowRight", at("field"))), null);
  assert.equal(storyKeyOperation(key("ArrowRight", at("frame"))), null);
  assert.equal(storyKeyOperation(key("ArrowRight", at("video"))), null);
  // DG-412 reading rule 5: the arrows move the story also while a diagram (a native stage) has
  // the focus; every other key stays with the diagram.
  const native = { stageKeysLocal: true };
  for (const [arrow, op] of [
    ["ArrowRight", "continue"],
    ["ArrowLeft", "back"],
    ["ArrowDown", "explore"],
    ["ArrowUp", "return"],
  ])
    assert.equal(storyKeyOperation(key(arrow, at("stage")), native), op, arrow);
  for (const other of [" ", "m", "j", "Home", "Escape"])
    assert.equal(
      storyKeyOperation(key(other, at("stage")), native),
      null,
      other,
    );
  assert.equal(storyKeyOperation(key("ArrowDown", at("item"))), null);
  assert.equal(storyKeyOperation(key("m", at("field"))), null);
  // A focused strip button keeps Space; the arrows still reach the story.
  assert.equal(storyKeyOperation(key(" ", at("btn"))), null);
  assert.equal(storyKeyOperation(key("ArrowLeft", at("btn"))), "back");
  // Repeat, a modifier, or a key another handler took.
  assert.equal(
    storyKeyOperation(key("ArrowRight", at("stage"), { repeat: true })),
    null,
  );
  assert.equal(
    storyKeyOperation(key("ArrowRight", at("stage"), { altKey: true })),
    null,
  );
  assert.equal(
    storyKeyOperation(
      key("ArrowRight", at("stage"), { defaultPrevented: true }),
    ),
    null,
  );
  // Escape: leaves a focused frame, closes the map, else nothing.
  assert.equal(storyKeyOperation(key("Escape", at("frame"))), "leave-frame");
  assert.equal(storyKeyOperation(key("Escape", at("stage"))), null);
  assert.equal(
    storyKeyOperation(key("Escape", at("stage")), { mapOpen: true }),
    "close-map",
  );
  assert.equal(
    storyKeyOperation(key("M", at("stage")), { mapOpen: true }),
    "close-map",
  );
});
