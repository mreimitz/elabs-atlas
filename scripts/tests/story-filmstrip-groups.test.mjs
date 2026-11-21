// DG-365 (RS-32 D6): the Slides view's filmstrip groups a story's slides by route, the default
// route first, a section stop listing its slides under the section's title, then the slides no
// route stops at (src/story-editor/slide-actions.ts `filmstripGroups` and `filmstripHeadings`,
// which src/story-editor/filmstrip.tsx renders).
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
      load: (id) => (id === "\0no-css" ? "export default {}" : null),
    },
  ],
});
after(() => server.close());
const actions = await server.ssrLoadModule(
  `${root}src/story-editor/slide-actions.ts`,
);
const { Filmstrip, FILMSTRIP_LABELS } = await server.ssrLoadModule(
  `${root}src/story-editor/filmstrip.tsx`,
);

// Two routes, the default one written second; a titled section met twice on the default route
// with another stop between; a section without a title; an optional section; a slide on no
// route; a stop that is no slide of the deck.
const STORY = `---
template: corporate
title: "Groups"
story:
  sections:
    - id: sec-intro
      title: Introduction
      scenes: [s-a, s-b]
    - id: sec-plain
      scenes: [s-d]
  routes:
    - id: rt-short
      title: Short tour
      stops: [s-c, sec-plain]
      optional: [sec-plain]
    - id: rt-main
      title: Main tour
      default: true
      stops: [sec-intro, s-c, sec-intro, sc-missing]
---

--- {#s-a layout=title-content}
# A

--- {#s-b layout=title-content}
# B

--- {#s-c layout=title-content}
# C

--- {#s-d layout=title-content}
# D

--- {#s-e layout=title-content}
# E
`;
const IDS = ["s-a", "s-b", "s-c", "s-d", "s-e"];
const LABELS = { onNoRoute: "Not on a route", slides: "Slides" };
const groups = actions.filmstripGroups(STORY, IDS, LABELS);
const { sections } = actions.storyStructure(STORY);

test("one group per route, the default route first, then the slides no route stops at", () => {
  assert.deepEqual(
    groups.map((g) => [g.route, g.title]),
    [
      ["rt-main", "Main tour"],
      ["rt-short", "Short tour"],
      [null, "Not on a route"],
    ],
  );
  assert.deepEqual(
    groups.map((g) => g.entries.map((e) => e.slideId)),
    [["s-a", "s-b", "s-c", "s-a", "s-b"], ["s-c", "s-d"], ["s-e"]],
  );
});

test("a section stop lists its slides as that section's, and an optional stop marks them optional", () => {
  assert.deepEqual(
    groups[0].entries.map((e) => [e.slideId, e.section, e.optional]),
    [
      ["s-a", "sec-intro", false],
      ["s-b", "sec-intro", false],
      ["s-c", null, false],
      ["s-a", "sec-intro", false],
      ["s-b", "sec-intro", false],
    ],
  );
  assert.deepEqual(
    groups[1].entries.map((e) => [e.slideId, e.section, e.optional]),
    [
      ["s-c", null, false],
      ["s-d", "sec-plain", true],
    ],
  );
});

test("a section's heading stands where a run of its slides starts, its id when it has no title", () => {
  assert.deepEqual(
    groups.map((g) => actions.filmstripHeadings(g.entries, sections)),
    [
      ["Introduction", null, null, "Introduction", null],
      [null, "sec-plain"],
      [null],
    ],
  );
});

test("a slides-only story is one group in source order, with no headings", () => {
  const plain = `---\ntemplate: corporate\n---\n\n--- {#s-a layout=cover}\n# A\n\n--- {#s-b layout=cover}\n# B\n`;
  const only = actions.filmstripGroups(plain, ["s-a", "s-b"], LABELS);
  assert.deepEqual(
    only.map((g) => [g.route, g.title, g.entries.map((e) => e.slideId)]),
    [[null, "Slides", ["s-a", "s-b"]]],
  );
  assert.deepEqual(actions.filmstripHeadings(only[0].entries, []), [
    null,
    null,
  ]);
});

test("the filmstrip renders the groups and the section headings in that order", () => {
  const html = renderToStaticMarkup(
    createElement(Filmstrip, {
      source: STORY,
      onSourceEdit: () => {},
      slides: IDS.map((id) => ({
        id,
        title: id.slice(2).toUpperCase(),
        layout: "title-content",
      })),
      layouts: ["title-content"],
      presented: null,
      onPresent: () => {},
      phone: false,
    }),
  );
  const routes = [...html.matchAll(/data-route="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(routes, ["rt-main", "rt-short", ""]);
  const main = html.slice(
    html.indexOf('data-route="rt-main"'),
    html.indexOf('data-route="rt-short"'),
  );
  assert.equal(main.split(">Introduction<").length - 1, 2);
  const short = html.slice(
    html.indexOf('data-route="rt-short"'),
    html.indexOf('data-route=""'),
  );
  assert.match(short, />sec-plain</);
  assert.match(html, new RegExp(`>${FILMSTRIP_LABELS.onNoRoute}<`));
});
