/**
 * DG-158: the visual editor's React surface under jsdom. An image whose written source is an
 * Atlas asset (`asset:<id>`) is drawn through the page's resolver, both as a Markdown image and
 * as an `::image` directive, because the node views render in the adapter's portals. A save's
 * flush reports a change the engine has not reported yet (it reports 200 ms after a change).
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let editor;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // The fixed toolbar measures its row; jsdom has no layout to observe.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  React = await import("react");
  client = await import("react-dom/client");
  // One module graph for the surface and the flush registry it registers with.
  editor = (
    await runnerImport("virtual:visual-editor-test", {
      root,
      configFile: false,
      logLevel: "error",
      // The surface's own stylesheet import resolves to nothing too.
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:visual-editor-test" ? "\0visual-editor-test" : null,
          load: (id) =>
            id === "\0visual-editor-test"
              ? `export * from "${root}src/document-editor/visual-editor.tsx";\n` +
                `export { flushAuthoring } from "${root}src/state/authoring-flush.ts";`
              : null,
        },
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
          load: (id) => (id === "\0no-css" ? "export default {}" : null),
        },
      ],
    })
  ).module;
});

after(() => window?.close());

async function mount(value) {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(editor.VisualEditor, {
        value,
        onChange: () => {},
        readOnly: false,
        resolveImageSrc: (src) =>
          src.startsWith("asset:") ? `/content/${src.slice(6)}` : src,
      }),
    );
  });
  for (let i = 0; i < 50 && !host.querySelector(".ProseMirror img"); i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return { host, unmount: () => React.act(async () => reactRoot.unmount()) };
}

test("an asset picture is drawn through the page's resolver", async () => {
  const { host, unmount } = await mount(
    "Text ![walk](asset:df700685-f8ec-48ca-9487-f38b1b2d1fcb)\n",
  );
  const img = host.querySelector(".ProseMirror img[data-written-src]");
  assert.ok(img, "the picture is drawn");
  assert.equal(
    img.getAttribute("src"),
    "/content/df700685-f8ec-48ca-9487-f38b1b2d1fcb",
  );
  await unmount();
});

test("a framed picture (::image) is drawn through the page's resolver", async () => {
  const { host, unmount } = await mount(
    '::image{src="asset:df700685-f8ec-48ca-9487-f38b1b2d1fcb" alt="walk" width="50%"}\n',
  );
  const img = host.querySelector('.ProseMirror [data-directive="image"] img');
  assert.ok(img, "the framed picture is drawn");
  assert.equal(
    img.getAttribute("src"),
    "/content/df700685-f8ec-48ca-9487-f38b1b2d1fcb",
  );
  await unmount();
});

test("a save's flush reports a block inserted before the engine reported it", async () => {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  const changes = [];
  let handle = null;
  const props = (value) => ({
    value,
    onChange: (next) => changes.push(next),
    onReady: (made) => {
      handle = made;
    },
    readOnly: false,
  });
  await React.act(async () => {
    reactRoot.render(
      React.createElement(editor.VisualEditor, props("# Title\n\nFirst.\n")),
    );
  });
  for (let i = 0; i < 50 && !handle; i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  assert.ok(handle, "the editor is ready");
  assert.equal(
    editor.flushAuthoring(),
    true,
    "nothing pending: nothing reported",
  );
  assert.deepEqual(changes, []);
  const view = handle.view();
  const paragraph = view.state.schema.nodes.paragraph.create(
    null,
    view.state.schema.text("Second."),
  );
  await React.act(async () => {
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, paragraph));
  });
  // The save starts at once, before the engine's own report.
  assert.equal(editor.flushAuthoring(), true);
  assert.equal(changes.length, 1, "the flush reports the change");
  assert.match(changes[0], /First\.\n\nSecond\./);
  // The save writes its text back (a heading id added): the editor keeps the inserted block.
  const written = changes[0].replace("# Title", "# Title {#s-abc}");
  await React.act(async () => {
    reactRoot.render(React.createElement(editor.VisualEditor, props(written)));
  });
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  assert.match(handle.markdown(), /Second\./);
  assert.equal(editor.flushAuthoring(), true);
  await React.act(async () => reactRoot.unmount());
});

test("DG-191: a save that only gives headings their ids keeps the caret; an outside change still replaces the text", async () => {
  const { TextSelection } = await import("@milkdown/kit/prose/state");
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  const changes = [];
  let handle = null;
  const props = (value) => ({
    value,
    onChange: (next) => changes.push(next),
    onReady: (made) => {
      handle = made;
    },
    readOnly: false,
  });
  await React.act(async () => {
    reactRoot.render(
      React.createElement(
        editor.VisualEditor,
        props("# Title\n\nFirst line.\n\nLast line.\n"),
      ),
    );
  });
  for (let i = 0; i < 50 && !handle; i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  assert.ok(handle, "the editor is ready");
  // The person types at the end of the first line (a trailing space too, as when a pause starts
  // the autosave mid-sentence).
  const view = handle.view();
  let caret = 0;
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === "First line.") caret = pos + node.nodeSize;
  });
  assert.ok(caret > 0);
  await React.act(async () => {
    view.dispatch(
      view.state.tr
        .setSelection(TextSelection.create(view.state.doc, caret))
        .insertText(" more "),
    );
  });
  const at = view.state.selection.from;
  // The autosave flushes, then writes back the text it sends: the heading's new id only.
  assert.equal(editor.flushAuthoring(), true);
  assert.equal(changes.length, 1, "the flush reports the change");
  // The page takes the reported text as the body, as a controlled parent does.
  await React.act(async () => {
    reactRoot.render(
      React.createElement(editor.VisualEditor, props(changes[0])),
    );
  });
  const written = changes[0].replace("# Title", "# Title {#s-abc}");
  assert.notEqual(written, changes[0]);
  await React.act(async () => {
    reactRoot.render(React.createElement(editor.VisualEditor, props(written)));
  });
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  const after = handle.view().state;
  assert.equal(after.selection.empty, true);
  assert.equal(
    after.selection.from,
    at,
    "the caret stays where the person typed",
  );
  assert.equal(after.selection.$from.parent.textContent, "First line. more ");
  assert.equal(
    after.doc.firstChild.attrs.atlasId,
    "s-abc",
    "the heading has its id",
  );
  assert.match(handle.markdown(), /^# Title \{#s-abc\}\n/);
  assert.equal(
    changes.length,
    1,
    "taking the ids reports no change of its own",
  );
  // A real outside change (another pane, a newer head) still replaces the editor's text.
  await React.act(async () => {
    reactRoot.render(
      React.createElement(
        editor.VisualEditor,
        props("# Title {#s-abc}\n\nSomeone else's line.\n"),
      ),
    );
  });
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  assert.match(handle.markdown(), /Someone else's line\./);
  assert.doesNotMatch(handle.markdown(), /First line/);
  await React.act(async () => reactRoot.unmount());
});

test("owner 2026-10-19: a grid's boundary handle resizes its two columns in one undo step", async () => {
  const { undo } = await import("@milkdown/kit/prose/history");
  // The block grip's hover tracking hit-tests a moving pointer; jsdom has no layout.
  document.elementFromPoint ??= () => null;
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  let handle = null;
  await React.act(async () => {
    reactRoot.render(
      React.createElement(editor.VisualEditor, {
        value:
          ':::columns{ratio="1:2" divider="true"}\n:::column\nLeft\n:::\n:::column\nRight\n:::\n:::\n',
        onChange: () => {},
        onReady: (made) => {
          handle = made;
        },
        readOnly: false,
      }),
    );
  });
  const separator = () =>
    host.querySelector('[data-slot="atlas-column-resize"]');
  for (let i = 0; i < 50 && !(handle && separator()); i++)
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  assert.ok(handle, "the editor is ready");
  const grid = host.querySelector('.ProseMirror [data-slot="atlas-columns"]');
  assert.equal(grid.getAttribute("data-divider"), "true", "the line is marked");
  assert.equal(
    host.querySelectorAll('[data-slot="atlas-column-resize"]').length,
    1,
    "one boundary between two columns",
  );
  const sep = separator();
  assert.equal(sep.getAttribute("role"), "separator");
  assert.equal(sep.getAttribute("aria-orientation"), "vertical");
  assert.equal(sep.getAttribute("tabindex"), "0");
  assert.equal(sep.getAttribute("aria-valuenow"), "4", "1:2 on 12 units");
  assert.equal(sep.getAttribute("aria-valuemin"), "1");
  assert.equal(sep.getAttribute("aria-valuemax"), "11");
  assert.equal(sep.getAttribute("aria-valuetext"), "1 : 2");
  const view = handle.view();
  const undoOnce = () =>
    React.act(async () => {
      undo(view.state, view.dispatch);
    });

  // The keyboard: ArrowLeft takes one unit from the left column.
  await React.act(async () => {
    sep.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
    );
  });
  assert.ok(
    handle.markdown().includes(':::columns{ratio="1:3" divider="true"}'),
    handle.markdown(),
  );
  await undoOnce();
  assert.ok(handle.markdown().includes('ratio="1:2"'), handle.markdown());

  // The pointer: a 600px track is 50px a unit; 100px right is two units, 4:8 -> 6:6 (equal).
  Object.defineProperty(grid, "clientWidth", {
    configurable: true,
    value: 600,
  });
  const pointer = (type, clientX) =>
    React.act(async () => {
      separator().dispatchEvent(
        new window.MouseEvent(type, { bubbles: true, button: 0, clientX }),
      );
    });
  const before = handle.markdown();
  await pointer("pointerdown", 300);
  await pointer("pointermove", 350);
  await pointer("pointermove", 400);
  assert.equal(handle.markdown(), before, "nothing is written while dragging");
  assert.match(
    grid.style.gridTemplateColumns,
    /minmax\(0, 6fr\) minmax\(0, 6fr\)/,
    "the grid previews the widths",
  );
  await pointer("pointerup", 400);
  assert.ok(
    handle.markdown().includes(':::columns{divider="true"}\n'),
    `equal columns write no ratio: ${handle.markdown()}`,
  );
  await undoOnce();
  assert.ok(
    handle.markdown().includes(':::columns{ratio="1:2" divider="true"}'),
    `one undo restores the ratio: ${handle.markdown()}`,
  );

  // Escape lets go without writing.
  const kept = handle.markdown();
  await pointer("pointerdown", 300);
  await pointer("pointermove", 100);
  await React.act(async () => {
    separator().dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await pointer("pointerup", 100);
  assert.equal(handle.markdown(), kept);
  await React.act(async () => reactRoot.unmount());
});

test("owner 2026-10-19: a read-only editor draws no resize handle", async () => {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(
      React.createElement(editor.VisualEditor, {
        value:
          ':::columns{divider="true"}\n:::column\nA\n:::\n:::column\nB\n:::\n:::\n',
        onChange: () => {},
        readOnly: true,
      }),
    );
  });
  for (
    let i = 0;
    i < 50 && !host.querySelector('[data-slot="atlas-columns"]');
    i++
  )
    await React.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  // The grid view draws it (its line between the columns shows), only without handles.
  assert.equal(
    host
      .querySelector('[data-slot="atlas-columns"]')
      ?.getAttribute("data-divider"),
    "true",
  );
  assert.equal(host.querySelector('[data-slot="atlas-column-resize"]'), null);
  await React.act(async () => reactRoot.unmount());
});
