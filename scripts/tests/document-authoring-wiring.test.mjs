/**
 * DG-139 steps 1-2: the SourcePane hook in the shared workspace file stays additive. The two
 * existing onMount lines are unchanged and the aids load lazily, never in the reader bundle.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (path) =>
  readFileSync(
    fileURLToPath(new URL(`../../${path}`, import.meta.url)),
    "utf8",
  );
const workspace = read("src/managed/markdown-document-workspace.tsx");

test("the existing onMount lines are present unchanged, with one added statement after them", () => {
  const lines = workspace.split("\n").map((l) => l.trim());
  const attach = lines.findIndex((l) => l.startsWith("attachEditor("));
  assert.ok(attach > 0, "attachEditor call");
  assert.match(lines.join("\n"), /editorRef\.current = editor;/);
  assert.ok(
    lines.slice(attach, attach + 6).includes("setAuthoringEditor(editor);"),
  );
  assert.equal(workspace.split("setAuthoringEditor(editor)").length, 2);
});

test("the hook is one import, one state, one element", () => {
  // The aids and (step 7) the embed inspector each add one lazy import.
  assert.equal(workspace.split("./authoring/").length, 3);
  assert.match(
    workspace,
    /import \{ LazyAuthoringAids \} from "\.\/authoring\/lazy-authoring-aids";/,
  );
  assert.equal(workspace.split("<LazyAuthoringAids").length, 2);
  assert.equal(
    workspace.split("useState<MonacoCodeEditor | null>(null)").length,
    2,
  );
});

test("the aids load on demand and nothing else imports them eagerly", () => {
  const lazy = read("src/managed/authoring/lazy-authoring-aids.tsx");
  assert.match(lazy, /lazy\(\(\) => import\("\.\/authoring-aids"\)\)/);
  assert.doesNotMatch(lazy, /^import .*authoring-aids/m);
});

test("only the Image command uploads, and nothing calls a model", () => {
  const commands = read("src/managed/authoring/commands.ts");
  assert.equal(commands.split("upload: true").length, 2);
  for (const name of [
    "provider.ts",
    "items.ts",
    "fragments.ts",
    "authoring-aids.tsx",
  ])
    assert.doesNotMatch(read(`src/managed/authoring/${name}`), /\bfetch\(/);
});

test("the lazy wrapper loads nothing for a read-only editor", () => {
  const lazy = read("src/managed/authoring/lazy-authoring-aids.tsx");
  assert.match(lazy, /!aidsEnabled\(readOnly\)/);
});

test("both typing listeners ignore undo, redo and flush", () => {
  const aids = read("src/managed/authoring/authoring-aids.tsx");
  assert.equal(
    aids.split("event.isUndoing || event.isRedoing || event.isFlush").length,
    4,
  );
});

test("DG-224: a story's source opens the reference picker for a slide", () => {
  const aids = read("src/managed/authoring/authoring-aids.tsx");
  const dialogs = aids.match(/<ReferencePickerDialog[\s\S]*?\/>/g) ?? [];
  assert.equal(dialogs.length, 1, "the aids' one picker");
  assert.match(
    dialogs[0],
    /slide=\{shown\?\.document\.kind === "story"\}/,
    "the picker places parts on a slide exactly when the document is a story",
  );
});
