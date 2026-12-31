/**
 * DG-611 M4: the folder's design system banner, mounted. It names the system with where it comes
 * from and the folder read's counts, offers Change and Clear to whoever manages the folder only, and
 * shows the server's message when a change is refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
for (const name of ["HTMLElement", "Element", "Node", "Event", "KeyboardEvent"])
  globalThis[name] = window[name];
for (const name of [
  "CustomEvent",
  "MouseEvent",
  "FocusEvent",
  "InputEvent",
  "PointerEvent",
  "MutationObserver",
])
  if (window[name]) globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= () => {};
window.HTMLElement.prototype.hasPointerCapture ??= () => false;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/folder-design-banner-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const ME = "66666666-6666-4666-8666-666666666666";
const OTHER = "99999999-9999-4999-8999-999999999999";
const FOLDER = "77777777-7777-4777-8777-777777777777";
const PARENT = "88888888-8888-4888-8888-888888888888";
const SYSTEM = "11111111-1111-4111-8111-111111111111";
const L = ui.FOLDER_DESIGN_LABELS.banner;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const setting = (folderId, inherited) => ({
  packageId: SYSTEM,
  folderId,
  inherited,
});

const PUBLIC = "33333333-3333-4333-8333-333333333333";
const FIXED = "44444444-4444-4444-8444-444444444444";
/** The known folders: the Public root, a fixed folder below it, and `folder` inside that. */
const publicTree = (folder) => [
  { id: PUBLIC, parentId: null, slot: "public-root", ownerIds: [] },
  { id: FIXED, parentId: PUBLIC, slot: "public-assets", ownerIds: [] },
  folder,
];

async function mount({
  design,
  owners = [ME],
  refuse,
  folder = { id: FOLDER, name: "Brand", ownerIds: owners },
  folders = [],
  role,
}) {
  const calls = [];
  ui.configureManaged({
    client: {
      getFolderDesignSystem: async () => design,
      getDesignSystems: async () => ({
        systems: [
          {
            id: SYSTEM,
            label: "Harbour",
            official: false,
            publicationId: "p-1",
            board: { swatches: [] },
          },
        ],
      }),
      clearFolderDesignSystem: async (folderId) => {
        calls.push(["clear", folderId]);
        if (refuse) throw refuse;
      },
    },
  });
  ui.managedNavStore.set({
    index: { status: "ready", error: null, folders },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () => {
    tree.render(
      h(
        ui.GateSessionProvider,
        {
          value: {
            subject: { id: ME },
            deploymentRole: role,
            capabilities: {},
          },
        },
        h(ui.Toaster),
        h(ui.FolderDesignBanner, {
          folder,
          folderName: (id) => (id === PARENT ? "Clients" : null),
        }),
      ),
    );
    await tick();
  });
  const button = (label) => host.querySelector(`button[aria-label="${label}"]`);
  return {
    calls,
    button,
    banner: () => host.querySelector('[data-slot="folder-design-banner"]'),
    async press(label) {
      await act(async () => {
        button(label).click();
        await tick();
      });
    },
    async close() {
      await act(async () => {
        ui.toast.dismiss();
        tree.unmount();
      });
      host.remove();
    },
  };
}

const own = {
  own: { packageId: SYSTEM },
  nearest: setting(FOLDER, false),
  counts: { follow: 3, own: 1, complete: true },
};

test("DG-611: the banner names the folder's own system with its counts and offers Change and Clear", async (t) => {
  const view = await mount({ design: own });
  t.after(view.close);
  const text = view.banner().textContent;
  assert.ok(text.includes("Harbour"), text);
  assert.ok(text.includes(L.own), text);
  assert.ok(
    text.includes("3 of 4 assets follow it; 1 keep their own choice."),
    text,
  );
  assert.ok(view.button(L.change));
  await view.press(L.clear);
  assert.deepEqual(view.calls, [["clear", FOLDER]]);
});

test("DG-611: an inherited system names its folder, offers no Clear, and a partial count says At least", async (t) => {
  const view = await mount({
    design: {
      own: null,
      nearest: setting(PARENT, true),
      counts: { follow: 3, own: 1, complete: false },
    },
  });
  t.after(view.close);
  const text = view.banner().textContent;
  assert.ok(text.includes(L.from("Clients")), text);
  assert.ok(text.includes(L.countsPartial(3, 1)), text);
  assert.ok(view.button(L.change));
  assert.ok(!view.button(L.clear), "Clear is not offered");
});

test("DG-611: a person who does not own the folder sees the banner without Change or Clear", async (t) => {
  const view = await mount({ design: own, owners: [OTHER] });
  t.after(view.close);
  assert.ok(view.banner().textContent.includes("Harbour"));
  assert.ok(!view.button(L.change), "Change is not offered");
  assert.ok(!view.button(L.clear), "Clear is not offered");
});

test("DG-611: a refused Clear shows the server's message and the banner stays", async (t) => {
  const view = await mount({
    design: own,
    refuse: new ui.ManagedApiError(404, "not-found", "Not found.", "req-1"),
  });
  t.after(view.close);
  await view.press(L.clear);
  assert.match(
    document.querySelector("[data-sonner-toaster]")?.textContent ?? "",
    /Not found\./,
  );
  assert.ok(view.banner().textContent.includes("Harbour"));
});

test("DG-611: an administrator who does not own an ordinary Public folder is offered Change and Clear", async (t) => {
  const folder = {
    id: FOLDER,
    parentId: FIXED,
    name: "Brand",
    ownerIds: [OTHER],
  };
  const view = await mount({
    design: own,
    folder,
    folders: publicTree(folder),
    role: "platform-administrator",
  });
  t.after(view.close);
  assert.ok(view.button(L.change), "Change is offered");
  assert.ok(view.button(L.clear), "Clear is offered");
});

test("DG-611: the owner recorded on a fixed Public folder, no administrator, is offered neither", async (t) => {
  const folder = {
    id: FIXED,
    parentId: PUBLIC,
    slot: "public-assets",
    name: "Assets",
    ownerIds: [ME],
  };
  const view = await mount({
    design: own,
    folder,
    folders: [publicTree(folder)[0], folder],
  });
  t.after(view.close);
  assert.ok(view.banner().textContent.includes("Harbour"));
  assert.ok(!view.button(L.change), "Change is not offered");
  assert.ok(!view.button(L.clear), "Clear is not offered");
});
