/**
 * DG-580: the Create window's type list and gallery (src/home/create/type-list.tsx, gallery.tsx):
 * how the keyboard moves through them, what search does with Enter and Escape, and that every
 * tile has its own drawing (tile-drawings.tsx).
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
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
for (const key of [
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "CustomEvent",
  "KeyboardEvent",
])
  globalThis[key] = window[key];
globalThis.window = window;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { TypeList } = await load("src/home/create/type-list.tsx");
const { Gallery } = await load("src/home/create/gallery.tsx");
const { TileDrawing } = await load("src/home/create/tile-drawings.tsx");
const { galleryGroups, searchGallery } = await load(
  "src/home/create/gallery-model.ts",
);
const { CHART_FORMS } = await import("../../src/spec/chart-schema.mjs");

const TYPES = ["diagram", "document", "story", "whiteboard", "chart"];
const data = {
  types: TYPES,
  starts: {},
  whiteboardTemplates: [],
  chartTemplates: [],
  tableTemplates: [],
  profile: null,
  storyRefusal: () => null,
};

let unmount = async () => {};
afterEach(async () => {
  await unmount();
  unmount = async () => {};
});
after(() => dom.window.close());

async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  await act(async () => app.render(element));
  unmount = async () => {
    await act(async () => app.unmount());
    host.remove();
  };
  return host;
}

/** Presses a key where the focus is; answers whether the event reached the document unhandled. */
async function press(key, init = {}) {
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await act(async () => document.activeElement.dispatchEvent(event));
  return event;
}

async function type(input, text) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

const tabStops = (host) =>
  [...host.querySelectorAll('[role="radio"]')].filter(
    (node) => node.tabIndex === 0,
  );
const checked = (host) => [
  ...host.querySelectorAll('[role="radio"][aria-checked="true"]'),
];
const tileOf = (node) => node.getAttribute("data-tile");

/** A gallery that keeps its choice, as the window does. */
async function gallery({
  of = "chart",
  from = data,
  chosen,
  perRow = 3,
  query: opened = "",
} = {}) {
  const log = [];
  function Held() {
    const [query, setQuery] = useState(opened);
    const [key, setKey] = useState(
      chosen ?? galleryGroups(of, from)[0].tiles[0].key,
    );
    return h(Gallery, {
      groups: query.trim()
        ? searchGallery(query, from)
        : galleryGroups(of, from),
      query,
      onQuery: setQuery,
      chosenKey: key,
      onChoose: (tile) => {
        log.push(tile.key);
        if (!tile.refusal) setKey(tile.key);
      },
      onDone: () => log.push("done"),
      tilesPerRow: perRow,
      searchRef: { current: null },
    });
  }
  const host = await mount(h(Held));
  return { host, log, search: host.querySelector('input[type="search"]') };
}

test("the types are one tab stop, and the arrows move and choose", async () => {
  const chosen = [];
  function Held() {
    const [value, setValue] = useState("diagram");
    return h(TypeList, {
      types: TYPES,
      value,
      onChange: (next) => {
        chosen.push(next);
        setValue(next);
      },
    });
  }
  const host = await mount(h(Held));
  const list = host.querySelector('[data-slot="create-types"]');
  assert.equal(list.getAttribute("role"), "radiogroup");
  assert.deepEqual(
    tabStops(host).map((node) => node.dataset.type),
    ["diagram"],
  );
  tabStops(host)[0].focus();
  await press("ArrowDown");
  await press("ArrowRight");
  assert.deepEqual(chosen, ["document", "story"]);
  assert.equal(document.activeElement.dataset.type, "story");
  assert.equal(tabStops(host).length, 1);
  await press("ArrowUp");
  await press("ArrowLeft");
  await press("ArrowLeft");
  assert.equal(chosen.at(-1), "chart", "before the first comes the last");
});

test("the gallery is one tab stop over all its groups, and the arrows cross them", async () => {
  const { host, log } = await gallery();
  const groups = galleryGroups("chart", data);
  assert.equal(tabStops(host).length, 1);
  assert.equal(tileOf(tabStops(host)[0]), groups[0].tiles[0].key);
  tabStops(host)[0].focus();
  for (const _ of groups[0].tiles) await press("ArrowRight");
  assert.equal(log.at(-1), groups[1].tiles[0].key);
  assert.equal(tileOf(document.activeElement), groups[1].tiles[0].key);
  assert.equal(tabStops(host).length, 1);
  await press("ArrowLeft");
  assert.equal(log.at(-1), groups[0].tiles.at(-1).key);
});

test("down and up keep the column, also into the next group", async () => {
  const { host } = await gallery();
  const [first, second] = galleryGroups("chart", data);
  const rows = Math.ceil(first.tiles.length / 3);
  tabStops(host)[0].focus();
  await press("ArrowRight");
  await press("ArrowDown");
  assert.equal(tileOf(document.activeElement), first.tiles[4].key);
  for (let row = 1; row < rows; row++) await press("ArrowDown");
  const into = document.activeElement.closest("[data-group]").dataset.group;
  assert.equal(into, second.id);
  await press("ArrowUp");
  assert.equal(
    document.activeElement.closest("[data-group]").dataset.group,
    first.id,
  );
});

test("on one sideways row, down and up go to the next and the one before", async () => {
  const { host, log } = await gallery({ of: "diagram", perRow: null });
  tabStops(host)[0].focus();
  await press("ArrowDown");
  assert.equal(log.at(-1), galleryGroups("diagram", data)[0].tiles[1].key);
  await press("ArrowUp");
  assert.equal(log.at(-1), galleryGroups("diagram", data)[0].tiles[0].key);
});

test("a form under two questions shows its ring twice; the one chosen is the checked one", async () => {
  const groups = galleryGroups("chart", data);
  const twice = groups
    .flatMap((group) => group.tiles)
    .find(
      (tile) =>
        groups.filter((group) => group.tiles.some((t) => t.key === tile.key))
          .length === 2,
    );
  const { host, log } = await gallery();
  const places = [...host.querySelectorAll(`[data-tile="${twice.key}"]`)];
  assert.equal(places.length, 2);
  await act(async () => places[1].click());
  assert.deepEqual(log, [twice.key]);
  assert.ok(places.every((node) => node.hasAttribute("data-chosen")));
  assert.deepEqual(checked(host), [places[1]]);
});

test("Enter in search takes the first hit, then moves on", async () => {
  const { log, search } = await gallery({ of: "diagram" });
  search.focus();
  await type(search, "waterfall");
  await press("Enter");
  assert.deepEqual(log, ["chart:waterfall", "done"]);
});

test("Enter with nothing typed keeps the choice and moves on", async () => {
  const { log, search } = await gallery({ of: "diagram" });
  search.focus();
  await press("Enter");
  assert.deepEqual(log, ["done"]);
});

test("Enter neither chooses nor moves on while words are being composed, or without a hit", async () => {
  const { log, search } = await gallery({ of: "diagram" });
  search.focus();
  await type(search, "waterfall");
  await press("Enter", { isComposing: true });
  await type(search, "zzzz");
  await press("Enter");
  assert.deepEqual(log, []);
});

test("Cmd or Ctrl with Enter is the window's, not the search field's", async () => {
  const { log, search } = await gallery({ of: "diagram" });
  search.focus();
  const event = await press("Enter", { metaKey: true });
  assert.deepEqual(log, []);
  assert.equal(event.defaultPrevented, false);
});

test("the first Escape clears the field and stops there; the second reaches the window", async () => {
  const { search } = await gallery({ of: "diagram" });
  // Radix's dialogs listen on the document, in the capture phase.
  const reached = [];
  const listen = (event) => event.key === "Escape" && reached.push(event);
  document.addEventListener("keydown", listen, { capture: true });
  try {
    search.focus();
    await type(search, "tree");
    await press("Escape");
    assert.equal(search.value, "");
    assert.equal(reached.length, 0);
    await press("Escape");
    assert.equal(reached.length, 1);
  } finally {
    document.removeEventListener("keydown", listen, { capture: true });
  }
});

test("no hit says so", async () => {
  const { host, search } = await gallery({ of: "diagram" });
  await type(search, "zzzz");
  assert.ok(host.textContent.includes("Nothing matches “zzzz”."));
  assert.equal(host.querySelectorAll('[role="radio"]').length, 0);
});

test("a starter the design cannot draw stays, says why, and can be asked", async () => {
  const { host, log } = await gallery({
    of: "story",
    from: {
      ...data,
      storyRefusal: (id) =>
        id === "walkthrough-with-detours" ? "Needs a branch slide." : null,
    },
  });
  const refused = host.querySelector(
    '[data-tile="story:walkthrough-with-detours"]',
  );
  assert.equal(refused.getAttribute("aria-disabled"), "true");
  assert.ok(refused.textContent.includes("Needs a branch slide."));
  tabStops(host)[0].focus();
  await press("ArrowRight");
  assert.equal(document.activeElement, refused, "its reason can be read");
  assert.equal(tileOf(checked(host)[0]), "story:linear-deck");
  await press("ArrowRight");
  assert.equal(log.at(-1), "story:demo-story", "and the arrows go past it");
});

test("three tiles a row, two for a type with fewer than four; search always has three", async () => {
  const rowOf = (host) =>
    host.querySelector("[data-per-row]").getAttribute("data-per-row");
  const diagram = await gallery({ of: "diagram" });
  assert.equal(rowOf(diagram.host), "3");
  await unmount();
  const story = await gallery({ of: "story" });
  assert.equal(rowOf(story.host), "2");
  await type(story.search, "linear");
  assert.equal(rowOf(story.host), "3");
});

test("every tile has a drawing, and no two charts share one", async () => {
  const drawings = new Map();
  for (const of of TYPES)
    for (const tile of galleryGroups(of, data).flatMap((g) => g.tiles)) {
      const host = await mount(h(TileDrawing, { tile }));
      const svg = host.querySelector('svg[viewBox="0 0 120 80"]');
      assert.ok(svg?.childElementCount > 0, `${tile.key} has a drawing`);
      assert.equal(svg.getAttribute("aria-hidden"), "true");
      assert.ok(!/NaN|undefined/.test(svg.innerHTML), tile.key);
      drawings.set(tile.key, svg.innerHTML);
      await unmount();
    }
  assert.equal(new Set(drawings.values()).size, drawings.size);
});

test("a house chart shows its form's drawing; one that cannot be read, an empty sheet", async () => {
  const { newChartText } =
    await import("../../src/chart/chart-create-model.mjs");
  const shown = async (text, tile = {}) => {
    const host = await mount(
      h(TileDrawing, {
        tile: {
          key: "chart:template:t",
          type: "chart",
          id: "template:t",
          label: "T",
          line: null,
          refusal: null,
          template: { id: "t", title: "T", text },
          ...tile,
        },
      }),
    );
    const { innerHTML } = host;
    await unmount();
    return innerHTML;
  };
  const form = CHART_FORMS.find((entry) => entry.id === "bars");
  const { text } = newChartText({ form: form.id, name: "House" });
  const own = await mount(
    h(TileDrawing, { tile: { type: "chart", id: "bars", label: "Bars" } }),
  );
  const bars = own.innerHTML;
  await unmount();
  assert.equal(await shown(text), bars);
  const broken = await shown("chart: [");
  assert.ok(broken.includes("<path"));
  assert.notEqual(broken, bars);
});
