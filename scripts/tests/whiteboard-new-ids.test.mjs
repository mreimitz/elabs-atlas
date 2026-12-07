/**
 * DG-534: the IDs the shared edit commands and the browser editor give new objects.
 *
 * - `nextId` (src/spec/whiteboard-edit.mjs) ends and answers a valid, unused ID whatever numbers
 *   the board's IDs hold. Run in a child process that is ended after a time, because the defect
 *   was an endless loop.
 * - The editor remembers every ID a text of its session declared: layout cells, areas and steps
 *   too, not only objects.
 * - The server's highest retired IDs are avoided, never validated: in a save conflict they are the
 *   other person's, and a board still holding an object they deleted stays editable.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  ID_PATTERN,
  loadWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { EditorController } = await load(
  "src/whiteboard/editor/editor-controller.ts",
);
const { EditorStore } = await load("src/whiteboard/editor/editor-store.ts");

const sticky = (id, x = 0) =>
  `  - id: ${id}\n    type: sticky\n    box: { x: ${x}, y: 0, w: 160, h: 160 }\n    text: Note\n`;
const boardOf = (...objects) =>
  `title: Board\nwhiteboard: 1\nobjects:\n${objects.join("")}`;

/** The IDs two stickies inserted into a board holding `ids` get, from a child that cannot hang. */
function inserted(ids) {
  const script = `
    import { insertObjects } from ${JSON.stringify(new URL("../../src/spec/whiteboard-edit.mjs", import.meta.url).href)};
    const box = { x: 0, y: 400, w: 80, h: 80 };
    const result = insertObjects(process.argv[1], [
      { type: "sticky", box }, { type: "sticky", box },
    ]);
    process.stdout.write(JSON.stringify(result));
  `;
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      script,
      boardOf(...ids.map((id, i) => sticky(id, i * 200))),
    ],
    { encoding: "utf8", timeout: 15_000, killSignal: "SIGKILL" },
  );
  assert.equal(child.error, undefined, `${ids}: ${child.error?.code}`);
  assert.equal(child.status, 0, child.stderr);
  const result = JSON.parse(child.stdout);
  assert.equal(result.ok, true, `${ids}: ${JSON.stringify(result)}`);
  return loadWhiteboard(result.text)
    .board.objects.map((object) => object.id)
    .filter((id) => !ids.includes(id));
}

for (const [ids, expected] of [
  [["n9007199254740992"], ["n1", "n2"]],
  [["n1000000000000000000000"], ["n1", "n2"]],
  [["n9007199254740991"], ["n9007199254740990", "n9007199254740989"]],
  [["n9007199254740990"], ["n9007199254740991", "n9007199254740989"]],
  [
    ["n9007199254740991", "n9007199254740992", "n1000000000000000000000", "n4"],
    ["n9007199254740990", "n9007199254740989"],
  ],
])
  test(`a board holding ${ids.join(", ")} gets valid new IDs`, () => {
    const made = inserted(ids);
    assert.deepEqual(made, expected);
    for (const id of made) {
      assert.match(id, ID_PATTERN);
      assert.ok(Number.isSafeInteger(Number(id.slice(1))), id);
    }
  });

function editor(text, host = {}) {
  const controller = new EditorController(new EditorStore(), {
    onChange: () => {},
    later: () => {},
    onCameraMoved: () => {},
    viewport: () => ({ width: 1000, height: 500 }),
    ...host,
  });
  controller.load(text);
  return controller;
}
const KEYS = { shift: false, mod: false, alt: false };
function drag(controller, from, to) {
  const at = (point) => ({ point, screen: point, button: 0, ...KEYS });
  controller.pointerDown(at(from));
  controller.pointerMove(at({ x: from.x + 2, y: from.y + 1 }));
  controller.pointerMove(at(to));
  controller.pointerUp();
}
const objects = (controller) =>
  loadWhiteboard(controller.store.text).board.objects;

test("a connector drawn after its layout was deleted does not get a deleted cell's ID", () => {
  const controller = editor(
    boardOf(
      sticky("n1"),
      `  - id: l1
    type: layout
    layout: card-grid
    box: { x: 400, y: 0, w: 600, h: 400 }
    cells:
      - id: c1
        box: { x: 0, y: 0, w: 300, h: 200 }
        members: []
      - id: c2
        box: { x: 300, y: 0, w: 300, h: 200 }
        members: []
`,
    ),
  );
  controller.store.setSelection(["l1"]);
  controller.onKey({ key: "Delete", ...KEYS });
  assert.deepEqual(
    objects(controller).map((object) => object.id),
    ["n1"],
  );
  controller.setTool("connector");
  drag(controller, { x: 400, y: 600 }, { x: 700, y: 800 });
  assert.deepEqual(
    objects(controller).map((object) => object.id),
    ["n1", "c3"],
  );
});

test("a board still holding an object the other person deleted stays editable in the conflict", () => {
  // Their save deleted n2, so the server's highest retired ID is n2; the text here still has it.
  const controller = editor(boardOf(sticky("n1"), sticky("n2", 200)), {
    retiredIds: () => ["n2"],
  });
  controller.store.setSelection(["n1"]);
  controller.onKey({ key: "ArrowDown", ...KEYS });
  assert.equal(objects(controller)[0].box.y, 8, "an edit of another object");
  controller.store.setSelection(["n2"]);
  controller.onKey({ key: "ArrowDown", ...KEYS });
  assert.equal(objects(controller)[1].box.y, 8, "an edit of the object itself");
  controller.setTool("sticky");
  drag(controller, { x: 600, y: 600 }, { x: 800, y: 800 });
  assert.deepEqual(
    objects(controller).map((object) => object.id),
    ["n1", "n2", "n3"],
  );
});
