// DG-625: a design system's page keeps its mount and its one running read when the Design area
// read lands. The hosted page is mounted (no StrictMode) over a client fake whose area and system
// reads the test answers by hand, in either order. The page reads the system twice by design, once
// without its usage counts and then whole: one of each, and neither again when the area lands.
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { stringify } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";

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
for (const name of ["Event", "CustomEvent", "KeyboardEvent", "MouseEvent"])
  globalThis[name] = window[name];
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= () => {};

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, { plugins: [atlasPack()] });
after(() => server.close());
const load = (path) => server.ssrLoadModule(path);
const { DesignAreaPage } = await load("/src/design/design-area-page.tsx");
const { configureManaged } = await load("/src/managed/store.ts");
const { FIXTURE_CORPORATE } = await load(
  "/src/design/design-system-fixtures.ts",
);
const { PLAIN_DOCUMENT_DESIGN } =
  await import("../../src/themes/corporate/document-designs.mjs");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const SYSTEM = FIXTURE_CORPORATE.id;
const DESIGN = FIXTURE_CORPORATE.members.find(
  (member) => member.kind === "document-design",
).documentId;
const FOLDER = "33333333-3333-4333-8333-333333333333";

const areaAnswer = () => {
  const document = {
    id: DESIGN,
    folderId: FOLDER,
    kind: "document-design",
    title: "Plain",
    publicationId: "p1",
    publicationNumber: 1,
    owner: { id: "o", displayName: "Owner" },
    publishedAt: "2026-12-20T00:00:00Z",
    displayMetadataStatus: "recorded",
  };
  return {
    value: {
      children: { items: [{ id: FOLDER, slot: "design-documents" }] },
      viewer: { administrator: false, sections: [] },
      designs: [
        {
          folderId: FOLDER,
          complete: true,
          items: [{ document, source: stringify(PLAIN_DOCUMENT_DESIGN) }],
        },
      ],
    },
  };
};

/** The system as `view=without-usage` answers it, for what these pages draw. */
const UNCOUNTED = { ...FIXTURE_CORPORATE, usage: null };

/** Every area and system read, each waiting for the test to answer it. */
function fakeClient() {
  const reads = { area: [], uncounted: [], system: [] };
  const held = (list, signal) =>
    new Promise((resolve, reject) => list.push({ signal, resolve, reject }));
  configureManaged({
    client: {
      getDesignArea: ({ signal }) => held(reads.area, signal),
      getDesignSystemWithoutUsage: (_id, signal) =>
        held(reads.uncounted, signal),
      getDesignSystem: (_id, signal) => held(reads.system, signal),
      getDesignSystems: async () => ({ systems: [] }),
      listLibrary: async () => ({ items: [] }),
      listProposals: async () => ({ items: [] }),
    },
  });
  return reads;
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  });
const answer = async (read, value) => {
  read.resolve(value);
  await settle();
};

let mounted;
async function mount(route) {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  mounted = { host, tree };
  await act(async () =>
    tree.render(
      h(DesignAreaPage, {
        route: { kind: "managed", view: "design", ...route },
      }),
    ),
  );
  await settle();
  return host;
}
afterEach(async () => {
  await act(async () => mounted.tree.unmount());
  mounted.host.remove();
});

const page = (host) => host.querySelector('[data-surface="system"]');
const ready = (host) => page(host).hasAttribute("data-system-ready");

for (const view of [undefined, "colours"]) {
  const where = view ?? "overview";
  test(`${where}: the area answering after the system read started leaves that one read running`, async () => {
    const reads = fakeClient();
    const host = await mount({ system: SYSTEM, page: view });
    assert.equal(reads.uncounted.length, 1);
    const drawn = page(host);
    await answer(reads.area[0], areaAnswer());
    assert.equal(reads.uncounted.length, 1, "one read of the system");
    assert.equal(reads.uncounted[0].signal.aborted, false);
    assert.equal(reads.system.length, 0, "the counts are asked for after it");
    assert.equal(page(host), drawn, "the page kept its mount");
    await answer(reads.uncounted[0], UNCOUNTED);
    assert.equal(ready(host), true, "ready before the counts");
    await answer(reads.system[0], FIXTURE_CORPORATE);
    assert.equal(reads.uncounted.length, 1);
    assert.equal(reads.system.length, 1, "one read of the counts");
    assert.equal(ready(host), true);
  });

  test(`${where}: the system read answering first is not asked again when the area lands`, async () => {
    const reads = fakeClient();
    const host = await mount({ system: SYSTEM, page: view });
    await answer(reads.uncounted[0], UNCOUNTED);
    const drawn = page(host);
    // The area lands while the counts are still on their way.
    await answer(reads.area[0], areaAnswer());
    assert.equal(reads.uncounted.length, 1, "one read of the system");
    assert.equal(reads.system.length, 1, "one read of the counts");
    assert.equal(reads.system[0].signal.aborted, false);
    await answer(reads.system[0], FIXTURE_CORPORATE);
    assert.equal(page(host), drawn, "the page kept its mount");
    assert.equal(ready(host), true);
  });
}

test("Try again after a failed area read asks once more", async () => {
  const reads = fakeClient();
  const host = await mount({ system: "unfiled", page: "documents" });
  reads.area[0].reject(new Error("no"));
  await settle();
  const retry = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Retry",
  );
  assert.ok(retry, "the failed list offers Retry");
  await act(async () => retry.click());
  await settle();
  assert.equal(reads.area.length, 2);
  assert.equal(reads.area[1].signal.aborted, false);
});

for (const first of ["area", "system"]) {
  test(`an opened design shows its editor, the ${first} answering first`, async () => {
    const reads = fakeClient();
    const host = await mount({
      system: SYSTEM,
      page: "documents",
      member: DESIGN,
    });
    const order = [
      () => answer(reads.area[0], areaAnswer()),
      async () => {
        await answer(reads.uncounted[0], UNCOUNTED);
        await answer(reads.system[0], FIXTURE_CORPORATE);
      },
    ];
    if (first === "system") order.reverse();
    for (const step of order) await step();
    assert.equal(reads.uncounted.length, 1);
    assert.equal(reads.system.length, 1);
    assert.equal(ready(host), true);
    assert.ok(
      host.querySelector('[data-design-notice="readonly"]'),
      "the editor in its read-only state",
    );
    assert.match(page(host).textContent, /Plain/);
  });
}
