/**
 * DG-139 steps 1 and 2: where the slash menu and the `@` / `[[` completion apply. (a) inside a
 * directive's `ref=` value, (b) at the start of an otherwise empty line, (c) nowhere else:
 * mid-prose, front matter and code fences get nothing. Plus replace ranges and the tidy-up after
 * an item is accepted.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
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
const ctx = await load("src/managed/authoring/context.ts");
const acceptance = await load("src/managed/authoring/acceptance.ts");

const DOC = "0b9c1c2e-5d6f-4a1b-8c3d-1e2f3a4b5c6d";

/** A caret at `|` in `text` (the marker is removed). */
function at(text) {
  const offset = text.indexOf("|");
  assert.notEqual(offset, -1);
  const source = text.slice(0, offset) + text.slice(offset + 1);
  const before = source.slice(0, offset);
  const line = before.split("\n").length;
  const column = before.length - (before.lastIndexOf("\n") + 1) + 1;
  return { source, line, column, lineText: source.split("\n")[line - 1] };
}
const ask = (text) => ctx.completionContext(at(text));

test("(a) inside a quoted ref value: trigger, query and replace start", () => {
  assert.deepEqual(ask('::diagram{ref="@dat|"}'), {
    kind: "ref",
    directive: "diagram",
    query: "dat",
    replaceFrom: 17,
    quoted: true,
    trigger: "@",
  });
  assert.deepEqual(ask('::include{ref="[[Ove|]]"}'), {
    kind: "ref",
    directive: "include",
    query: "Ove",
    replaceFrom: 18,
    quoted: true,
    trigger: "[[",
  });
});

test("(a) an empty quoted value (the slash command's caret) and an unquoted one", () => {
  const empty = ask('::story{ref="|" step=""}');
  assert.equal(empty.kind, "ref");
  assert.equal(empty.query, "");
  assert.equal(empty.trigger, null);
  assert.equal(empty.replaceFrom, 14);
  const bare = ask("::catalog{ref=@aw|}");
  assert.deepEqual(
    [bare.directive, bare.quoted, bare.query, bare.replaceFrom],
    ["catalog", false, "aw", 16],
  );
});

test("(a) container forms and a ref after other attributes work; other attributes do not", () => {
  assert.equal(ask(':::diagram{lens=technical ref="@x|"}').kind, "ref");
  assert.equal(ask('::diagram{caption="@x|"}'), null);
  assert.equal(ask('::diagram{ref="ws/a" caption="@x|"}'), null);
  assert.equal(ask('::internal{ref="@x|"}'), null);
  assert.equal(ask('::note{ref="@x|"}'), null);
  // After the closing brace the line is prose again.
  assert.equal(ask('::diagram{ref="ws/a"} @x|'), null);
});

test("(b) at the start of an otherwise empty line", () => {
  assert.deepEqual(ask("Intro\n\n@sal|"), {
    kind: "line",
    query: "sal",
    replaceFrom: 2,
    trigger: "@",
  });
  assert.deepEqual(ask("[[Ove|]]"), {
    kind: "line",
    query: "Ove",
    replaceFrom: 3,
    trigger: "[[",
  });
  assert.equal(ask("  @x|").kind, "line");
  assert.equal(ask("# Title\n@x|").kind, "line");
  assert.equal(ask('::diagram{ref="ws/a"}\n@x|').kind, "line");
});

test("(c) nowhere else: mid-prose, continued paragraphs, lists, code, front matter", () => {
  assert.equal(ask("write to @bo|"), null);
  assert.equal(ask("see [[no|"), null);
  assert.equal(ask("one paragraph\n@x|"), null);
  assert.equal(ask("- @x|"), null);
  assert.equal(ask("> @x|"), null);
  assert.equal(ask("    @x|"), null);
  assert.equal(ask("@x| trailing text"), null);
  assert.equal(ask("```\n@x|\n```"), null);
  assert.equal(ask("~~~md\n\n@x|"), null);
  assert.equal(ask('```\n::diagram{ref="@x|"}\n```'), null);
  assert.equal(ask("---\ntitle: @x|\n---\n"), null);
  assert.equal(ask("---\ntitle: a\n---\n\n@x|").kind, "line");
  assert.equal(ask("```\ncode\n```\n\n@x|").kind, "line");
});

test("fragment values: step, node and section of a directive whose ref is a ws/ document", () => {
  const step = ask(`::story{ref="ws/${DOC}" step="st-|"}`);
  assert.deepEqual(step, {
    kind: "fragment",
    attr: "step",
    documentId: DOC,
    query: "st-",
    replaceFrom: 61,
  });
  assert.equal(ask(`::element{ref="ws/${DOC}" node="|"}`).attr, "node");
  assert.equal(ask(`::include{ref=ws/${DOC} section=ab|}`).attr, "section");
  // A ref that is not a document, a missing ref, or the wrong attribute for the directive.
  assert.equal(ask('::story{ref="catalog/aws/x/y" step="|"}'), null);
  assert.equal(ask('::story{step="|"}'), null);
  assert.equal(ask(`::diagram{ref="ws/${DOC}" step="|"}`), null);
  assert.equal(ask(`::story{ref="ws/${DOC}" node="|"}`), null);
});

test("the slash menu opens only for a lone / at a block start in prose", () => {
  const typed = (text) => ctx.slashTrigger(at(text));
  assert.deepEqual(typed("Intro\n\n/|"), {
    startLineNumber: 3,
    startColumn: 1,
    endLineNumber: 3,
    endColumn: 2,
  });
  assert.equal(typed("/|").startColumn, 1);
  assert.equal(typed("  /|").startColumn, 3);
  assert.equal(typed("a /|"), null);
  assert.equal(typed("and/|"), null);
  assert.equal(typed("    /|"), null);
  assert.equal(typed("text\n/|"), null);
  assert.equal(typed("```\n/|"), null);
  assert.equal(typed("---\ntitle: a\n/|"), null);
  assert.equal(typed("- /|"), null);
});

test("tidy-up removes the typed trigger and the closing brackets", () => {
  // `@dat` replaced by `ws/x` in `ref="@dat"`: line is now `::diagram{ref="@ws/x"}`.
  assert.deepEqual(
    acceptance.triggerRemovals('::diagram{ref="@ws/x"}', 17, 4),
    [{ startColumn: 16, endColumn: 17 }],
  );
  assert.deepEqual(
    acceptance.triggerRemovals('[[::diagram{ref="ws/x"}]]', 3, 21),
    [
      { startColumn: 1, endColumn: 3 },
      { startColumn: 24, endColumn: 26 },
    ],
  );
  // No trigger before the insertion (opened from the slash command): nothing to remove.
  assert.deepEqual(
    acceptance.triggerRemovals('::diagram{ref="ws/x"}', 16, 5),
    [],
  );
});

test("after a reference is filled the caret moves to the next empty value", () => {
  assert.equal(ctx.nextEmptyFragment('::story{ref="ws/a" step=""}'), 26);
  assert.equal(ctx.nextEmptyFragment('::element{ref="ws/a" node=""}'), 28);
  assert.equal(ctx.nextEmptyFragment('::include{ref="ws/a" section=""}'), 31);
  assert.equal(
    ctx.nextEmptyFragment('::story{ref="ws/a" step="st-abc"}'),
    null,
  );
  assert.equal(ctx.nextEmptyFragment('::diagram{ref="ws/a"}'), null);
  assert.equal(ctx.nextEmptyFragment('text step=""'), null);
});
