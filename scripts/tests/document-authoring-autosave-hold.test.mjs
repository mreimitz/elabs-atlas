/**
 * DG-139: autosave holds while Atlas's reference picker is open, so a half-typed query
 * (`::diagram{ref="Zephyrg"}`) is never sent and refused. The picker session
 * (src/managed/authoring/picker-session.ts) takes the hold when it is armed and releases it when
 * it ends: an acceptance, an undo or redo, the context ending, Escape, blur, the caret leaving
 * the line, and the aids' unmount. Driven with a stand-in editor and a stand-in hold.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { createPickerSession } = (
  await runnerImport(`${root}src/managed/authoring/picker-session.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** The editor events the session listens to, fired by hand. */
function stubEditor() {
  const listeners = { key: new Set(), blur: new Set(), caret: new Set() };
  const on = (set) => (listener) => {
    set.add(listener);
    return { dispose: () => set.delete(listener) };
  };
  const fire = (set, event) => {
    for (const listener of set) listener(event);
  };
  return {
    onKeyDown: on(listeners.key),
    onDidBlurEditorText: on(listeners.blur),
    onDidChangeCursorPosition: on(listeners.caret),
    key: (key) => fire(listeners.key, { browserEvent: { key } }),
    blur: () => fire(listeners.blur),
    caret: (lineNumber) =>
      fire(listeners.caret, { position: { lineNumber, column: 1 } }),
    listening: () =>
      listeners.key.size + listeners.blur.size + listeners.caret.size,
  };
}

/** Autosave holds as `ManagedEditing.holdAutosave` hands them out. */
function stubHolds() {
  let taken = 0;
  let released = 0;
  return {
    hold() {
      taken++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        released++;
      };
    },
    taken: () => taken,
    active: () => taken - released,
  };
}

/** A session attached to an editor, armed on `line` as `arm()` in authoring-aids.tsx does. */
function opened(line = 3) {
  const holds = stubHolds();
  const editor = stubEditor();
  const session = createPickerSession(holds.hold);
  const detach = session.attach(editor);
  const arm = () => {
    session.armed = true;
    session.line = line;
  };
  arm();
  return { holds, editor, session, detach, arm };
}

test("arming the picker takes one autosave hold; re-arming while typing takes no second", () => {
  const { holds, session, arm } = opened();
  assert.equal(session.armed, true);
  assert.equal(holds.active(), 1);
  arm();
  arm();
  assert.equal(holds.taken(), 1);
  assert.equal(holds.active(), 1);
});

test("ending the session (acceptance, undo or redo, the context ending) releases the hold", () => {
  const { holds, session, arm } = opened();
  session.armed = false;
  assert.equal(session.armed, false);
  assert.equal(holds.active(), 0);
  session.armed = false;
  assert.equal(holds.active(), 0, "ending twice releases once");
  arm();
  assert.equal(holds.taken(), 2, "a new session takes a new hold");
  assert.equal(holds.active(), 1);
});

test("Escape (it closes the suggest widget) releases the hold; other keys do not", () => {
  const { holds, editor, session } = opened();
  editor.key("a");
  editor.key("ArrowDown");
  assert.equal(holds.active(), 1);
  editor.key("Escape");
  assert.equal(session.armed, false);
  assert.equal(holds.active(), 0);
});

test("the editor losing focus releases the hold", () => {
  const { holds, editor, session } = opened();
  editor.blur();
  assert.equal(session.armed, false);
  assert.equal(holds.active(), 0);
});

test("the caret leaving the line releases the hold; moving along it does not", () => {
  const { holds, editor, session } = opened(3);
  editor.caret(3);
  assert.equal(holds.active(), 1);
  editor.caret(4);
  assert.equal(session.armed, false);
  assert.equal(holds.active(), 0);
});

test("unmount (or another editor, or read-only) releases the hold and stops listening", () => {
  const { holds, editor, session, detach, arm } = opened();
  detach();
  assert.equal(session.armed, false);
  assert.equal(holds.active(), 0);
  assert.equal(editor.listening(), 0);
  detach();
  // A pending `later` that arms after the unmount takes nothing it could never release.
  arm();
  assert.equal(session.armed, false);
  assert.equal(holds.taken(), 1);
  // Attached to the next editor, the session holds again and that editor ends it.
  const next = stubEditor();
  session.attach(next);
  arm();
  assert.equal(holds.active(), 1);
  next.key("Escape");
  assert.equal(holds.active(), 0);
});

test("the aids hold through the editing session and end the picker session where it ended", () => {
  const aids = readFileSync(
    `${root}src/managed/authoring/authoring-aids.tsx`,
    "utf8",
  );
  // Source-level checks: the component needs React and Monaco to run, which this suite lacks.
  assert.match(
    aids,
    /createPickerSession\(\(\) => managedEditing\(\)\.holdAutosave\(\)\)/,
  );
  assert.match(
    aids,
    /const ending = host\.session\.attach\(editor\);\s*return \(\) => \{[^}]*ending\(\);/,
  );
  // The acceptance and the undo/redo branches end the session, as does the context ending.
  const accepted = aids.indexOf("if (accepted) {");
  const replay = aids.indexOf(
    "if (event.isUndoing || event.isRedoing || event.isFlush) {",
  );
  for (const at of [accepted, replay]) {
    assert.ok(at > 0);
    const end = aids.indexOf("host.session.armed = false;", at);
    assert.ok(end > at && end - at < 600, "the branch ends the session");
  }
  assert.match(aids, /if \(!context\) host\.session\.armed = false;/);
  // Typing a chained fragment value (`step=""` after a pick) keeps the session and its hold:
  // that value is a half-typed query the server would refuse too.
  assert.doesNotMatch(
    aids,
    /context\.kind === "fragment"\) host\.session\.armed/,
  );
  // Public Monaco API only.
  const session = readFileSync(
    `${root}src/managed/authoring/picker-session.ts`,
    "utf8",
  );
  assert.doesNotMatch(
    `${aids}\n${session}`,
    /getContribution|_contextKeyService|suggestController/,
  );
});
