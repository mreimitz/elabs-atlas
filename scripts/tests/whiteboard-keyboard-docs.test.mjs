/**
 * DG-534: the whiteboard editor's keys are listed twice, as `whiteboard-*` entries in `SHORTCUTS`
 * (`src/shell/keymap.ts`) and as the table under "## Whiteboard editor" in `docs/keyboard.md`.
 * This keeps the two in step, row for row, keeps every tool letter the editor binds (`TOOLS`,
 * `src/whiteboard/editor/editor-tools.ts`) in the list, and keeps every entry in the Settings
 * shortcut list (`SHORTCUT_GROUPS`, `src/settings/settings-sheet.tsx`).
 *
 * The keymap module needs a browser, so its `SHORTCUTS` array is read from the source text (as
 * `process-drag.test.mjs` does); the tool letters are read from source text too, and a missing
 * file reads as "", so a tree without the tools fails on the assertions, not on loading.
 */
// First: the shell's client-only stores render with their client snapshot (as the Settings
// tests load them).
import "./helpers/ssr-client-stores.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const source = (file) => {
  try {
    return readFileSync(`${root}${file}`, "utf8");
  } catch {
    return "";
  }
};
const keymap = source("src/shell/keymap.ts");
const doc = source("docs/keyboard.md");
const TOOLS = [
  ...source("src/whiteboard/editor/editor-tools.ts").matchAll(
    /\{ tool: "([a-z]+)", key: "([A-Z])" \}/g,
  ),
].map(([, tool, key]) => ({ tool, key }));
const storage = new Map();
globalThis.localStorage ??= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window ??= {
  location: { hash: "", pathname: "/", search: "", href: "http://x/" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const settings = (
  await runnerImport(`${root}scripts/tests/helpers/settings-ui-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const list = /export const SHORTCUTS[\s\S]*?\n\];/.exec(keymap)?.[0] ?? "";
const strings = (text) =>
  text ? [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]) : null;
const entries = [...list.matchAll(/\{([^{}]*?id: "whiteboard-[^{}]*?)\}/g)].map(
  ([, body]) => ({
    id: /id: "([^"]+)"/.exec(body)[1],
    keys: strings(/keys: \[((?:\s*"(?:[^"\\]|\\.)*",?)*)\s*\]/.exec(body)?.[1]),
    alt: strings(/alt: \[((?:\s*"(?:[^"\\]|\\.)*",?)*)\s*\]/.exec(body)?.[1]),
    label: /label:\s*"((?:[^"\\]|\\.)*)"/.exec(body)[1],
  }),
);

const section =
  /\n## Whiteboard editor\n([\s\S]*?)(?=\n## )/.exec(doc)?.[1] ?? "";
const cells = (line) =>
  line
    .slice(1, -1)
    .split(" | ")
    .map((cell) => cell.trim());
const rows = section
  .split("\n")
  .filter((line) => line.startsWith("|"))
  .slice(2)
  .map(cells);
const keysOf = (cell) =>
  cell ? [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]) : null;

test("the keymap lists the whiteboard editor's keys", () => {
  assert.ok(entries.length >= 20, `found ${entries.length} whiteboard entries`);
  for (const entry of entries) {
    assert.ok(entry.keys?.length, `${entry.id} has keys`);
    assert.match(entry.label, /^Whiteboard: /, `${entry.id} names the board`);
  }
  assert.equal(
    new Set(entries.map((entry) => entry.id)).size,
    entries.length,
    "no whiteboard ID twice",
  );
});

test("docs/keyboard.md lists the same whiteboard keys, row for row", () => {
  assert.ok(section, "docs/keyboard.md has a Whiteboard editor section");
  assert.equal(rows.length, entries.length, "one table row per entry");
  entries.forEach((entry, index) => {
    const [keys, alt, what] = rows[index];
    const label = entry.label.replace(/^Whiteboard: /, "");
    assert.deepEqual(keysOf(keys), entry.keys, `${entry.id} keys`);
    assert.deepEqual(alt ? keysOf(alt) : null, entry.alt, `${entry.id} alt`);
    assert.equal(
      what,
      label[0].toUpperCase() + label.slice(1),
      `${entry.id} text`,
    );
  });
});

test("the Settings shortcut list shows every whiteboard key, in the Whiteboard group", () => {
  assert.equal(settings.SETTINGS_SHEET_LABELS.groups.whiteboard, "Whiteboard");
  assert.deepEqual(
    settings.SHORTCUT_GROUPS.whiteboard,
    entries.map((entry) => entry.id),
    "the group lists the whiteboard keys in the keymap's order",
  );
  for (const [group, ids] of Object.entries(settings.SHORTCUT_GROUPS))
    if (group !== "whiteboard")
      for (const id of ids)
        assert.doesNotMatch(id, /^whiteboard-/, `${id} sits in ${group}`);
});

test("Enter's two meanings and the Outline's Shift+Enter are listed, each once", () => {
  const bound = (...keys) =>
    entries
      .filter((e) => [e.keys, e.alt].some((k) => k?.join() === keys.join()))
      .map((e) => [e.id, e.label]);
  const enter = bound("Enter");
  assert.deepEqual(
    enter.map(([id]) => id),
    ["whiteboard-place", "whiteboard-edit-text"],
  );
  assert.match(enter[0][1], /with a creation tool on/);
  assert.match(enter[1][1], /with the Select tool/);
  const add = bound("Shift", "Enter");
  assert.deepEqual(
    add.map(([id]) => id),
    ["whiteboard-outline-add"],
  );
  assert.match(add[0][1], /on an Outline entry/);
});

test("every tool letter the editor binds is in the keymap", () => {
  assert.equal(TOOLS.length, 10);
  for (const { tool, key } of TOOLS) {
    const entry = entries.find((e) => e.id === `whiteboard-${tool}`);
    assert.ok(entry, `whiteboard-${tool} is listed`);
    assert.deepEqual(entry.keys, [key], `whiteboard-${tool} is ${key}`);
  }
});
