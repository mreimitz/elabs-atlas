/**
 * A story's Properties draws its "Waiting screen" part before the panel's code (the slide editor) is
 * there. That first drawing has every row and word of the panel's own first drawing, so the window
 * does not grow when the panel arrives: the story's own screen and the shared one, for a person who
 * can edit and one who cannot. Only what can be pressed differs. Static rendering, no browser, no
 * server; the window's real height is measured by `design-picker-browser.mjs` ("Arrival").
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const { StoryWaitingScreenLoading, StoryWaitingScreenPanel } = (
  await runnerImport(
    `${root}scripts/tests/helpers/story-waiting-screen-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      // The slide renderer's stylesheet is not needed to render the part as text.
      plugins: [
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
          load: (id) => (id === "\0no-css" ? "export default {}" : null),
        },
      ],
    },
  )
).module;

const story = (...frontMatter) =>
  ["---", "title: Review", ...frontMatter, "---", "", "# Welcome", ""].join(
    "\n",
  );
const STORIES = {
  "the shared screen": {
    text: story("template: house"),
    badge: "Atlas default",
  },
  "its own screen": {
    text: story(
      "template: house",
      "waitingScreen:",
      "  source: |",
      "    --- {#s-waiting layout=cover}",
      "    # Back soon",
    ),
    badge: "Story override",
  },
  "no front matter": { text: "# Welcome\n", badge: "Atlas default" },
};

/** What takes up room: the markup without what only says whether a control can be pressed. */
const shape = (markup) =>
  markup.replaceAll(/ (?:disabled|aria-busy|aria-disabled)="[^"]*"/g, "");

for (const [name, { text, badge }] of Object.entries(STORIES))
  for (const readOnly of [false, true])
    test(`the part keeps its shape when the panel arrives: ${name}, ${readOnly ? "read only" : "editable"}`, () => {
      const loading = renderToStaticMarkup(
        h(StoryWaitingScreenLoading, { text, readOnly }),
      );
      const panel = renderToStaticMarkup(
        h(StoryWaitingScreenPanel, {
          documentId: "a-story",
          text,
          readOnly,
          onChange: () => assert.fail("drawing the panel changed the story"),
        }),
      );
      assert.match(loading, new RegExp(badge));
      assert.equal(shape(loading), shape(panel));
      assert.match(loading, /^<section[^>]* aria-busy="true"/);
      assert.doesNotMatch(panel, /aria-busy/);
      const buttons = loading.match(/<button[^>]*>/g) ?? [];
      assert.equal(buttons.length, readOnly ? 1 : 2);
      for (const button of buttons) assert.match(button, / disabled=""/);
    });
