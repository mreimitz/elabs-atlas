/**
 * DG-413 milestone 5: in edit, selecting a connection opens its inspector beside the map (320 wide,
 * fields 32 high, labels 12px), and a connection is deleted by the inspector's delete control or
 * by Delete on the selected line, as one step the studio's Undo message takes back.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, beforeEach, test } from "node:test";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "story-studio-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-studio-css" : null),
  load: (id) => (id === "\0story-studio-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const studio = await server.ssrLoadModule(
  "/scripts/tests/helpers/story-studio-entry.ts",
);
const { withConnectionPanel, deleteConnection } = await server.ssrLoadModule(
  "/src/story-studio/connection-panel.tsx",
);
const { scenePanel } = await server.ssrLoadModule(
  "/src/story-studio/scene-panel.tsx",
);
const { StoryStudio, studioActions, toast, Toaster } = studio;
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
globalThis.DOMMatrixReadOnly ??= class {
  m22 = 1;
  constructor() {}
};
globalThis.DOMMatrix ??= globalThis.DOMMatrixReadOnly;

const P = "/stories/studio-connection-delete";
const MIXED = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);
const theme = (child) =>
  h(ThemeProvider, { storageKey: null, motionStorageKey: null }, child);
const frame = () =>
  act(async () => new Promise((done) => requestAnimationFrame(done)));
const toastsSaying = (text) =>
  [...document.querySelectorAll("[data-sonner-toast]")].filter((el) =>
    el.textContent.includes(text),
  );

let mounted = [];
beforeEach(async () => {
  for (const { root, host } of mounted) {
    await act(async () => root.unmount());
    host.remove();
  }
  mounted = [];
  await act(async () => toast.dismiss());
  studioActions.reset();
});

async function mount({ editable = true } = {}) {
  const page = { text: MIXED, writes: [] };
  function Host() {
    const [current, setText] = useState(MIXED);
    page.text = current;
    return h(StoryStudio, {
      path: P,
      text: current,
      onSourceEdit: (next) => {
        page.writes.push(next);
        setText(next);
      },
      editable,
      phone: false,
      extensions: { panels: [withConnectionPanel(scenePanel())] },
    });
  }
  const toasterHost = document.createElement("div");
  document.body.append(toasterHost);
  const toasterRoot = createRoot(toasterHost);
  await act(async () => toasterRoot.render(theme(h(Toaster))));
  mounted.push({ root: toasterRoot, host: toasterHost });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(theme(h(Host))));
  mounted.push({ root, host });
  return { page, host };
}

const select = async (id) => {
  await act(async () => studioActions.select(P, id, true));
  await frame();
};
const click = (el) =>
  act(async () =>
    el.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    ),
  );

test("selecting a connection opens its inspector beside the map, 320 wide, its fields 32 high and labels 12px", async () => {
  const { host } = await mount();
  assert.ok(
    host.querySelector('[data-slot="studio-panel"]') === null,
    "no inspector before a selection",
  );
  await select("cn-detail");
  const panel = host.querySelector('[data-slot="studio-panel"]');
  assert.ok(panel, "the inspector opens on the connection's selection");
  assert.ok(
    panel.querySelector('[data-slot="connection-panel"]'),
    "it shows the connection",
  );
  assert.ok(
    [panel, ...panel.querySelectorAll("[style]")].some((el) =>
      (el.getAttribute("style") ?? "").includes("20rem"),
    ),
    "the inspector is 20rem (320px) wide",
  );
  const label = [...panel.querySelectorAll("label")].find(
    (el) => el.textContent === "Label",
  );
  const input = panel.querySelector(`[id="${label.htmlFor}"]`);
  assert.ok(input.classList.contains("h-8"), "the label field is 32 high");
  assert.ok(label.classList.contains("text-meta"), "the field's label is 12px");
  assert.ok(
    panel.parentElement.contains(host.querySelector(".react-flow")),
    "the inspector sits beside the map in its row, not over it",
  );
  // Closed by the author, it stays closed while the same connection stays selected.
  await act(async () => studioActions.setPanel(P, null));
  await frame();
  assert.ok(host.querySelector('[data-slot="studio-panel"]') === null);
});

test("the inspector's delete control deletes the connection as one step its Undo takes back", async () => {
  const { page, host } = await mount();
  await select("cn-detail");
  const remove = host.querySelector('[data-slot="connection-delete"]');
  assert.ok(remove, "the inspector has a delete control");
  assert.equal(remove.getAttribute("aria-label"), "Delete connection");
  assert.equal(
    remove.textContent,
    "",
    "an icon control: its name is in the tooltip",
  );
  await click(remove);
  await frame();
  assert.equal(page.writes.length, 1, "deleted in one write");
  assert.ok(!page.text.includes("cn-detail"), "the connection is gone");
  assert.ok(page.text.includes("cn-demo"), "the other connections stay");
  const [message] = toastsSaying("Connection deleted.");
  assert.ok(message, "the deletion is said with Undo");
  await click(message.querySelector("button"));
  await frame();
  assert.equal(page.text, MIXED, "Undo puts the connection and its text back");
});

test("Delete on the selected line deletes the connection; read-only and route lines delete nothing", async () => {
  const { page, host } = await mount();
  await select("cn-detail");
  // jsdom measures no nodes, so React Flow draws no edges: the selected line is stood in for by
  // an element as React Flow draws one, inside the map, where the map's key handler hears it.
  const edge = document.createElement("div");
  edge.className = "react-flow__edge";
  edge.setAttribute("data-id", "cn-detail");
  edge.tabIndex = 0;
  host.querySelector(".react-flow").append(edge);
  await act(async () =>
    edge.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Delete",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await frame();
  assert.equal(page.writes.length, 1);
  edge.remove();
  assert.ok(!page.text.includes("cn-detail"), "Delete removed the connection");
  assert.ok(toastsSaying("Connection deleted.").length, "said with Undo");

  const calls = [];
  const context = {
    editable: true,
    propose: (...args) => (calls.push(args), true),
    select: () => {},
  };
  assert.equal(
    deleteConnection(context, { id: "route:a>b", from: "a" }),
    false,
    "a route-only line is not a connection to delete",
  );
  assert.equal(
    deleteConnection({ ...context, editable: false }, { id: "c", from: "a" }),
    false,
  );
  assert.equal(calls.length, 0);
});

test("read-only, the inspector has no delete control", async () => {
  const { host } = await mount({ editable: false });
  await select("cn-detail");
  // Read-only, a selection opens no panel by itself: open it as a reader would.
  await act(async () => studioActions.setPanel(P, "scene"));
  await frame();
  assert.ok(
    host.querySelector('[data-slot="connection-panel"]'),
    "the read-only inspector shows the connection",
  );
  assert.ok(
    host.querySelector('[data-slot="connection-delete"]') === null,
    "nothing to delete without edit rights",
  );
});
