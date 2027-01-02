/**
 * DG-593: the "Export whiteboard" dialog says that a placed item is drawn as an empty box, and
 * says nothing about a board without one.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/whiteboard-export-note.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { WHITEBOARD_PLACED_NOTE } from "../../src/spec/whiteboard-export.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BoardExportDialog, openBoardExportDialog } = await load(
  "src/whiteboard/export/board-export-dialog.tsx",
);

const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const without = `title: Plain
whiteboard: 1
objects:
  - id: n1
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 160 }
    text: Alone
`;

async function dialogText(boardId, text) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(h(BoardExportDialog, { boardId, text })));
  await act(async () => openBoardExportDialog(boardId));
  const dialog = document.querySelector('[data-slot="board-export-dialog"]');
  const shown = dialog?.textContent ?? null;
  await act(async () => view.unmount());
  host.remove();
  return shown;
}

test("a board with a placed document says it is drawn as an empty box", async () => {
  const shown = await dialogText("board-1", small);
  assert.ok(shown.includes(WHITEBOARD_PLACED_NOTE), shown);
});

test("a board without a placed item says nothing about it", async () => {
  const shown = await dialogText("board-2", without);
  assert.ok(shown, "the dialog is open");
  assert.ok(!shown.includes(WHITEBOARD_PLACED_NOTE), shown);
});
