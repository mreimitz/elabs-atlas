// DG-527: the search window's marks draw their ink in the highlight foreground token, never
// inherited. An inherited ink on the `--highlight` fill read below 4.5:1 in the dark theme.
// The shipped `HighlightedText` renders the mark; its colour classes are pinned here.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module } = await runnerImport("/src/shell/search-evidence.tsx", {
  root,
});

const markup = (props) =>
  renderToStaticMarkup(
    createElement(module.HighlightedText, {
      text: "the tested value here",
      ranges: [{ start: 4, end: 16 }],
      ink: "mark",
      ...props,
    }),
  );
const classesOf = (html) =>
  html.match(/<mark[^>]*class="([^"]*)"/)?.[1].split(/\s+/) ?? [];

test("a search mark is filled with the highlight token and inked with its foreground token", () => {
  const classes = classesOf(markup({}));
  assert.ok(classes.includes("bg-highlight"), classes.join(" "));
  assert.ok(classes.includes("text-highlight-foreground"), classes.join(" "));
  assert.ok(!classes.includes("text-inherit"), "the ink is never inherited");
});

test("a title mark keeps the same ink and adds the semibold weight", () => {
  const classes = classesOf(markup({ bold: true }));
  assert.ok(classes.includes("text-highlight-foreground"));
  assert.ok(classes.includes("font-semibold"));
});

test("the sidebar and popover bold matches are unchanged: no mark element, their own inks", () => {
  for (const [ink, color] of [
    ["sidebar", "text-sidebar-foreground"],
    ["popover", "text-popover-foreground"],
  ]) {
    const html = markup({ ink });
    assert.ok(!html.includes("<mark"), `${ink} draws no mark`);
    assert.match(html, new RegExp(`<strong[^>]*class="[^"]*${color}`));
    assert.ok(!html.includes("text-highlight-foreground"));
  }
});
