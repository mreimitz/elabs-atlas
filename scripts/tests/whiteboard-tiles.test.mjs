/**
 * DG-537: the tiles of a board as they are drawn, in the read view, the editor and the outline.
 *
 * - Every kind and state draws in exactly the object's box; a preview arriving changes no box (A3).
 * - A restricted or missing tile holds no title, kind, picture or button of its source (A6, A9).
 * - Access withdrawn while the board is open takes the picture off the page (A8).
 * - "Open asset" is offered on an accessible tile that is pointed at, selected or tapped (A10, A14).
 *   A placed scene opens its story at that scene. Escape on the button, and access lost while it
 *   has the focus, go back to the board.
 * - A tile is flat and stays in the board's drawing order; moving the camera renders no tile.
 * - The outline names a readable source by its title and a restricted one by the sentence alone.
 * - Without a provider a placement keeps its neutral placeholder.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { window } = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const RECT = {
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 1200,
  bottom: 800,
  width: 1200,
  height: 800,
};
window.Element.prototype.getBoundingClientRect = () => RECT;
window.Element.prototype.setPointerCapture = () => {};
window.Element.prototype.hasPointerCapture = () => false;
window.Element.prototype.releasePointerCapture = () => {};
/** What lies under the pointer, as the test says. */
let under = null;
document.elementFromPoint = () => under;

const entry = {
  name: "entry",
  enforce: "pre",
  resolveId: (id) =>
    id === "virtual:tiles-test"
      ? "\0tiles-test"
      : id.endsWith(".css")
        ? "\0empty-css"
        : null,
  load: (id) =>
    id === "\0empty-css"
      ? ""
      : id === "\0tiles-test"
        ? [
            'export { WhiteboardEditor, WhiteboardView, outlineOpen } from "@/scripts/tests/helpers/whiteboard-canvases.mjs";',
            'export { TileFace, cardLayout, cardLine } from "@/src/whiteboard/tiles/board-tile.tsx";',
            'export { removeCommand } from "@/src/whiteboard/editor/editor-commands.ts";',
            'export { removableTiles } from "@/src/whiteboard/tiles/removable-tile.ts";',
            'export { loadWhiteboard } from "@/src/spec/whiteboard-source.mjs";',
            'export { watchCamera, whenStill } from "@/src/whiteboard/tiles/tile-camera.ts";',
            'export { TileOverlay } from "@/src/whiteboard/tiles/tile-overlay.tsx";',
            'export { BoardTilesContext } from "@/src/whiteboard/tiles/tiles-context.ts";',
            'export { createTileLoader } from "@/src/whiteboard/tiles/tile-loader.ts";',
            'export { TILE_LABELS } from "@/src/whiteboard/tiles/tile-model.ts";',
            'export { configureManaged } from "@/src/managed/store.ts";',
            'export { ManagedApiError } from "@/src/managed/client.ts";',
            'export { standsStill } from "@/src/whiteboard/tiles/tile-still.ts";',
            'export { hostedTileDeps, onReturn, openTileSource, parsePlacementStates } from "@/src/whiteboard/tiles/tile-provider.tsx";',
          ]
            .join("\n")
            .replaceAll("@/", root)
        : null,
  // Counts every run of the board's own removal, whoever asks for it.
  transform: (code, id) =>
    id.endsWith("/src/spec/whiteboard-edit.mjs")
      ? code.replace(
          /export function removeObjects\([^\n]*\) \{/,
          "$& globalThis.removals += 1;",
        )
      : null,
};
globalThis.removals = 0;
const {
  WhiteboardEditor,
  WhiteboardView,
  outlineOpen,
  TileFace,
  cardLayout,
  cardLine,
  TileOverlay,
  removeCommand,
  removableTiles,
  loadWhiteboard,
  watchCamera,
  whenStill,
  BoardTilesContext,
  createTileLoader,
  TILE_LABELS,
  configureManaged,
  ManagedApiError,
  standsStill,
  hostedTileDeps,
  onReturn,
  openTileSource,
  parsePlacementStates,
} = (
  await runnerImport("virtual:tiles-test", {
    server: { fs: { strict: false } },
    plugins: [entry],
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");

const BOARD = `whiteboard: 1
title: Placed
objects:
  - id: p-open
    type: placement
    asset: src-diagram
    resolution: live
    box: { x: 0, y: 0, w: 480, h: 320 }
  - id: p-again
    type: placement
    asset: src-diagram
    resolution: live
    box: { x: 520, y: 0, w: 480, h: 320 }
  - id: p-secret
    type: placement
    asset: src-secret
    resolution: live
    box: { x: 0, y: 360, w: 360, h: 240 }
  - id: im1
    type: image
    media: media-01
    box: { x: 520, y: 360, w: 320, h: 240 }
    alt: Rack photo
  - id: n-top
    type: sticky
    box: { x: 20, y: 20, w: 160, h: 160 }
    text: On top
`;
const REFUSED = Object.assign(new Error("not found"), { status: 404 });
const PICTURE = { url: "blob:x", width: 400, height: 300 };
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1)
      await new Promise((done) => setImmediate(done));
  });

/** A board's tiles whose sources and pictures the test controls. */
function board() {
  const sources = new Map([["src-diagram", "r1"]]);
  const opened = [];
  const asked = [];
  let made = 0;
  let gate = null;
  const state = { failing: false, placements: [] };
  const loader = createTileLoader({
    read: async (asset) => {
      asked.push(`read ${asset}`);
      const revisionId = sources.get(asset);
      if (!revisionId) throw REFUSED;
      return {
        asset,
        revisionId,
        title: "Order flow",
        kind: "diagram",
        publicationId: null,
      };
    },
    refused: (error) => error === REFUSED,
    content: async (source, part, tools) => {
      asked.push(`content ${source.asset} ${source.revisionId}`);
      if (gate) await gate;
      if (state.failing) throw new Error("offline");
      return { body: { kind: "picture", picture: await tools.hold({}) } };
    },
    boardImage: (media) => `/board/${media}`,
    fetchBlob: async () => ({}),
    states: async () => state.placements,
    createUrl: () => `blob:${(made += 1)}`,
    revokeUrl: () => undefined,
    measure: async () => ({ width: 4, height: 3 }),
    later: (task) => task(),
    now: () => 0,
  });
  return {
    loader,
    sources,
    opened,
    asked,
    state,
    hold() {
      let release;
      gate = new Promise((done) => (release = done));
      return () => {
        gate = null;
        release();
      };
    },
    value: {
      loader,
      open: (source, kind) => opened.push({ ...source, kind }),
    },
  };
}

/** What is still on the page, so a failed test leaves nothing for the next one. */
const mounted = new Set();
afterEach(async () => {
  for (const unmount of [...mounted]) await unmount();
});

async function mount(element, value) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(
      value ? h(BoardTilesContext.Provider, { value }, element) : element,
    ),
  );
  const unmount = async () => {
    mounted.delete(unmount);
    await act(async () => view.unmount());
    host.remove();
    under = null;
  };
  mounted.add(unmount);
  return unmount;
}
const readView = () =>
  h(WhiteboardView, { state: { status: "ready", text: BOARD } });
const tile = (id) => $(`[data-whiteboard-item="tile"][data-id="${id}"]`);
const boxes = () =>
  $$('[data-whiteboard-item="tile"]').map((g) => [
    g.dataset.id,
    g.getAttribute("transform"),
    g.querySelector("[data-tile-surface]")?.getAttribute("width") ?? null,
    g.querySelector("[data-tile-surface]")?.getAttribute("height") ?? null,
  ]);
const openButtons = () => $$('[data-slot="whiteboard-tile-open"]');
const pointer = (target, type, more = {}) =>
  act(async () => {
    const event = new window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 50,
      clientY: 250,
      ...more,
    });
    Object.defineProperty(event, "pointerId", { value: 1 });
    Object.defineProperty(event, "pointerType", {
      value: more.pointerType ?? "mouse",
    });
    if (more.timeStamp !== undefined)
      Object.defineProperty(event, "timeStamp", { value: more.timeStamp });
    target.dispatchEvent(event);
  });
const key = (target, name) =>
  act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
const host = () => $('[data-slot="whiteboard-view"]');

// ── One face per kind and state ─────────────────────────────────────────────────────────

const face = (view, more = {}) =>
  renderToStaticMarkup(
    h("svg", null, h(TileFace, { view, w: 480, h: 320, ...more })),
  );
const named = (kind, body, status = "ready") => ({
  status,
  kind,
  title: "Order flow",
  scene: null,
  ...(body ? { body } : {}),
});
const surface = /data-tile-surface="" width="480" height="320"/;
const areas = (html) =>
  [...html.matchAll(/<rect data-tile-surface=""[^>]*>/g)].map(([rect]) => rect);
/** One area over the whole box, to point at: unseen, or soft; never with an outline. */
const standsOn = (html, fill, why) => {
  assert.equal(areas(html).length, 1, why);
  assert.match(html, surface, why);
  assert.ok(areas(html)[0].includes(`style="fill:${fill}"`), why);
};

test("a diagram, a chart, an image and a scene's picture stand on the board itself and fill their box", () => {
  for (const kind of ["diagram", "chart", "image", "story"]) {
    const html = face(named(kind, { kind: "picture", picture: PICTURE }));
    standsOn(html, "transparent", kind);
    const [image] = html.match(/<image data-tile-preview=""[^>]*>/);
    assert.match(image, /href="blob:x"/, kind);
    assert.match(image, / x="0" y="0" width="480" height="320"/, kind);
    assert.match(image, /preserveAspectRatio="xMidYMid meet"/, kind);
    assert.equal(html.match(/<rect/g).length, 1, kind);
    assert.doesNotMatch(html, /<text|Order flow/, kind);
    assert.doesNotMatch(html, /foreignObject|<a |<button|tabindex/i, kind);
  }
});

test("DG-593: a tile's note stands under its picture, which keeps the rest of the box", () => {
  const view = named("chart", { kind: "picture", picture: PICTURE });
  const image = (html) => html.match(/<image data-tile-preview=""[^>]*>/)[0];
  const noted = face({ ...view, note: "Published version" });
  assert.match(image(noted), / x="0" y="0" width="480" height="296"/);
  assert.match(image(noted), /preserveAspectRatio="xMidYMid meet"/);
  // It stands below the picture, bare on the board like what is placed there.
  assert.match(noted, /data-tile-note=""><text x="8" y="312"/);
  assert.equal(noted.match(/<rect/g).length, 1);
  const plain = face(view);
  assert.match(image(plain), / x="0" y="0" width="480" height="320"/);
  assert.doesNotMatch(plain, /data-tile-note/);
});

test("DG-536: a cropped image draws its window over the whole box, and nothing outside it", () => {
  const html = face(named("image", { kind: "picture", picture: PICTURE }), {
    own: true,
    w: 320,
    h: 240,
    crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 },
  });
  const [frame] = html.match(/<svg data-tile-crop=""[^>]*>/);
  assert.match(
    frame,
    / x="0" y="0" width="320" height="240" overflow="hidden"/,
  );
  const [image] = html.match(/<image data-tile-preview=""[^>]*>/);
  // The picture is twice as large each way, its right half's middle over the box.
  assert.match(image, / x="-320" y="-120" width="640" height="480"/);
});

test("only a tile without content has a visible area, and none has an outline", () => {
  const soft = "color-mix(in oklab, var(--muted-foreground) 8%, transparent)";
  const picture = { kind: "picture", picture: PICTURE };
  standsOn(face({ status: "restricted" }), soft);
  standsOn(face({ status: "missing" }), soft);
  standsOn(face(named("diagram", null, "error")), soft);
  standsOn(face(named("diagram", null, "loading")), soft);
  for (const html of [
    face(named("whiteboard", { kind: "card" })),
    face(named("doc", { kind: "excerpt", text: "Move." })),
    face(named("chart", picture), { small: true }),
    face(named("chart", null, "loading"), { small: true }),
    face({ ...named(null, picture), title: null }, { own: true }),
  ])
    standsOn(html, "transparent");
});

/** A block in place of content, seen on the paper: twice the tint of an empty tile. */
const BLOCK = "color-mix(in oklab, var(--muted-foreground) 16%, transparent)";
const blocksOf = (html) =>
  [...html.matchAll(/<rect [^>]*style="fill:([^"]*)"/g)]
    .map(([, fill]) => fill)
    .filter((fill) => fill !== "transparent");

test("the blocks of a scene's sketch are seen on the board", () => {
  const sketch = (preview) =>
    face(named("story", { kind: "scene", title: "Why", preview }));
  assert.deepEqual(
    blocksOf(sketch({ kind: "diagram", boxes: ["One", "Two", "Three"] })),
    [BLOCK, "var(--accent)", BLOCK],
  );
  assert.deepEqual(blocksOf(sketch({ kind: "media" })), [BLOCK]);
});

test("a failed tile says its whole sentence first, and its name where a line is left", () => {
  const failed = named("diagram", null, "error");
  const sentence = (html) =>
    [...html.matchAll(/<tspan[^>]*>([^<]*)</g)].map(([, part]) => part);
  const low = face(failed, { w: 200, h: 90 });
  assert.equal(sentence(low).join(" "), TILE_LABELS.failed);
  assert.doesNotMatch(low, /data-tile-title/);
  const high = face(failed, { w: 200, h: 160 });
  assert.equal(sentence(high).join(" "), TILE_LABELS.failed);
  assert.match(high, /data-tile-title=""[^>]*>Order flow</);
});

const PLACED = {
  type: "placement",
  asset: "src-diagram",
  part: null,
  resolution: "live",
};
const actions = () => $('[data-slot="whiteboard-tile-actions"]');

/** One tile with its buttons; `zoomTo` moves the camera over it. */
async function overlay(view, [w, high], more = {}, source = PLACED) {
  const unmount = await mount(
    h(
      "div",
      null,
      h(
        "svg",
        null,
        h(
          "g",
          {
            "data-slot": "whiteboard-camera",
            transform: "translate(0 0) scale(1)",
          },
          h(TileFace, { view, w, h: high }),
        ),
      ),
      h(TileOverlay, {
        tiles: [{ id: "t", box: { x: 0, y: 0, w, h: high }, source }],
        active: null,
        onRemove: () => undefined,
        ...more,
      }),
    ),
    {
      loader: {
        view: () => view,
        kindOf: () => view.kind ?? null,
        version: () => 0,
        subscribeAll: () => () => undefined,
      },
      open: () => undefined,
    },
  );
  const zoomTo = async (k) => {
    await act(async () =>
      $('[data-slot="whiteboard-camera"]').setAttribute(
        "transform",
        `translate(0 0) scale(${k})`,
      ),
    );
    await settle();
  };
  return { unmount, zoomTo };
}

test("Open asset never covers the name of a failed tile, for a mouse or a finger", async () => {
  const view = named("diagram", null, "error");
  const named200 = [];
  for (const size of [
    [480, 320],
    [200, 160],
    [200, 120],
    [200, 90],
  ]) {
    const { unmount, zoomTo } = await overlay(view, size, { active: "t" });
    assert.ok($('[data-slot="whiteboard-tile-open"]'));
    for (const k of [0.5, 0.75, 1, 1.25, 2, 4, 1]) {
      await zoomTo(k);
      const why = `${size.join("x")} at ${k}`;
      const words = $$("[data-tile-message] tspan");
      assert.equal(
        words.map((part) => part.textContent).join(" "),
        TILE_LABELS.failed,
        why,
      );
      const title = $("[data-tile-title]");
      if (!title) continue;
      named200.push(why);
      const top = (Number(title.getAttribute("y")) - 14 * 0.75) * k;
      // A finger's button ends 44 px under the gap of 8.
      assert.ok(top >= 52, `${why}: the name begins at ${top}`);
    }
    await unmount();
  }
  for (const why of ["480x320 at 0.5", "200x160 at 1", "200x160 at 4"])
    assert.ok(named200.includes(why), why);
  assert.ok(!named200.includes("200x160 at 0.5"));
});

test("Remove on a low missing tile is there before the tile is active, clear of the words", async () => {
  const { unmount, zoomTo } = await overlay({ status: "missing" }, [200, 90]);
  const remove = $('[data-slot="whiteboard-tile-remove"]');
  const place = remove.parentElement.classList;
  assert.equal($$('[data-slot="whiteboard-tile-remove"]').length, 1);
  for (const name of [
    "hidden",
    "group-data-[clear=true]/tile:flex",
    "group-data-[room=false]/tile:top-2",
    "group-data-[room=false]/tile:justify-end",
  ])
    assert.ok(place.contains(name), name);
  const seen = {};
  for (const k of [0.5, 1, 2]) {
    await zoomTo(k);
    seen[k] = [actions().dataset.room, actions().dataset.clear];
    const words = $("[data-tile-message] tspan");
    const top = (Number(words.getAttribute("y")) - 14 * 0.75) * k;
    if (actions().dataset.clear === "true") assert.ok(top >= 52, `${k}`);
  }
  assert.deepEqual(seen, {
    0.5: ["false", "false"],
    1: ["false", "true"],
    2: ["false", "true"],
  });
  assert.equal($('[data-slot="whiteboard-tile-remove"]'), remove);
  await unmount();
  const active = await overlay({ status: "missing" }, [200, 90], {
    active: "t",
  });
  const shown = $('[data-slot="whiteboard-tile-remove"]').parentElement;
  assert.ok(shown.classList.contains("flex"));
  assert.ok(!shown.classList.contains("hidden"), "active: at every zoom");
  await active.unmount();
});

test("the hatching leaves the words of a restricted tile free, without a colour of its own", () => {
  const html = face({ status: "restricted" }, { w: 200, h: 160 });
  const free = [...html.matchAll(/data-tile-unhatched=""[^>]* y="([^"]+)"/g)];
  const lines = [...html.matchAll(/<tspan[^>]* y="([^"]+)"/g)];
  assert.ok(lines.length > 0);
  assert.equal(free.length, lines.length);
  for (const [i, [, y]] of lines.entries())
    assert.equal(Number(y) - Number(free[i][1]), 14);
  const [, mask] = /<mask id="([^"]+)"/.exec(html);
  assert.ok(html.includes(`mask="url(#${mask})"`));
  assert.doesNotMatch(html, /var\(--canvas\)|paint-order/);
});

/** Sizes as a browser lays them out; jsdom has none. */
function withSizes(sizes) {
  const held = ["offsetWidth", "offsetHeight"].map((name) => [
    name,
    Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, name),
  ]);
  for (const [i, [name]] of held.entries())
    Object.defineProperty(window.HTMLElement.prototype, name, {
      configurable: true,
      get() {
        if (this.dataset.slot === "whiteboard-tile-approved")
          return sizes.mark[i];
        return this.querySelector('[data-slot="whiteboard-tile-open"]')
          ? sizes.row[i]
          : 0;
      },
    });
  return () => {
    for (const [name, was] of held)
      if (was) Object.defineProperty(window.HTMLElement.prototype, name, was);
      else delete window.HTMLElement.prototype[name];
  };
}

test("the mark Approved version shows with content, only while the tile is active or selected", async () => {
  const source = { ...PLACED, resolution: "approved" };
  const mark = () => $('[data-slot="whiteboard-tile-approved"]');
  const ready = named("diagram", { kind: "picture", picture: PICTURE });
  const shows = async (view, more, from = source) => {
    const { unmount } = await overlay(view, [480, 320], more, from);
    const found = mark();
    const result = found && {
      text: found.textContent,
      hidden: found.getAttribute("aria-hidden"),
      group: actions().getAttribute("aria-label"),
      classes: found.className,
      left: found.style.left,
      top: found.style.top,
    };
    await unmount();
    return result;
  };
  assert.equal(await shows(ready, {}), null, "never over resting content");
  for (const more of [{ active: "t" }, { selected: ["other", "t"] }]) {
    const seen = await shows(ready, more);
    assert.equal(seen.text, "Approved version");
    assert.equal(seen.hidden, "true");
    assert.equal(seen.group, "Order flow \u00b7 Approved version");
    assert.deepEqual([seen.left, seen.top], ["8px", "8px"]);
    assert.match(seen.classes, /\bbg-secondary\b/);
    assert.doesNotMatch(seen.classes, /border|\bring|shadow/);
  }
  assert.equal(await shows(ready, { active: "t" }, PLACED), null);
  const card = named("whiteboard", { kind: "card" });
  assert.equal(await shows(card, { active: "t" }), null, "a card has its own");
  for (const status of ["restricted", "missing"])
    assert.equal(await shows({ status }, { active: "t" }), null, status);
});

test("the mark goes where it and Open asset do not both fit", async () => {
  const restore = withSizes({ mark: [120, 32], row: [90, 32] });
  try {
    const source = { ...PLACED, resolution: "approved" };
    const ready = named("diagram", { kind: "picture", picture: PICTURE });
    const { unmount, zoomTo } = await overlay(
      ready,
      [234, 160],
      { active: "t" },
      source,
    );
    assert.ok($('[data-slot="whiteboard-tile-open"]'));
    const seen = [];
    for (const k of [1, 0.99, 2, 0.5]) {
      await zoomTo(k);
      seen.push(actions().dataset.marked);
    }
    assert.deepEqual(seen, ["true", "false", "true", "false"]);
    const mark = $('[data-slot="whiteboard-tile-approved"]').classList;
    assert.ok(mark.contains("invisible"));
    assert.ok(mark.contains("group-data-[marked=true]/tile:visible"));
    await unmount();
    // Selected with others there is no "Open asset": the mark needs room for itself only.
    const alone = await overlay(ready, [140, 100], { selected: ["t"] }, source);
    assert.equal(actions().dataset.marked, "true");
    await alone.zoomTo(0.9);
    assert.equal(actions().dataset.marked, "false");
    await alone.unmount();
  } finally {
    restore();
  }
});

test("Try again and Remove stand under the sentence, inside the tile, at every zoom", async () => {
  const sizes = [
    [480, 320],
    [200, 320],
    [200, 160],
    [200, 90],
  ];
  const under = [];
  const zooms = [0.5, 1, 1.25, 2, 4];
  // One tile stays mounted while the camera moves, as on a board.
  const tileAt = async (view, w, high) => {
    const { unmount, zoomTo } = await overlay(view, [w, high]);
    const surface = $("[data-tile-surface]");
    for (const k of zooms) {
      await zoomTo(k);
      check(`${view.status} ${w}x${high} at ${k}`, w, high, k);
    }
    assert.equal($("[data-tile-surface]"), surface, "still the same tile");
    await unmount();
  };
  const check = (why, w, high, k) => {
    const buttons = actions();
    assert.equal(buttons.style.width, `${w * k}px`, why);
    if (buttons.dataset.room === "true") {
      under.push(why);
      const top = parseFloat(buttons.style.getPropertyValue("--tile-fix"));
      const last = $$("[data-tile-message] tspan").at(-1);
      // Letters reach about a quarter of their size below the line they stand on.
      const ends = (Number(last.getAttribute("y")) + 14 / 4) * k;
      assert.ok(
        top >= ends,
        `${why}: the button is at ${top}, words to ${ends}`,
      );
      assert.ok(top + 44 <= high * k, `${why}: a finger's button fits`);
      const place = buttons.querySelector("button").parentElement;
      assert.ok(place.classList.contains("top-(--tile-fix)"), why);
    }
  };
  for (const view of [named("diagram", null, "error"), { status: "missing" }])
    for (const [w, high] of sizes) await tileAt(view, w, high);
  for (const why of [
    "error 480x320 at 0.5",
    "error 480x320 at 4",
    "error 200x320 at 1",
    "error 200x160 at 1",
    "missing 480x320 at 1",
  ])
    assert.ok(under.includes(why), why);
  // No room under the words: the button comes beside "Open asset" while the tile is active.
  assert.ok(!under.includes("error 200x90 at 1"));
});

test("a document shows its title and first lines and a scene its title and words", () => {
  const text = face(
    named("doc", { kind: "excerpt", text: "Move the store first." }),
  );
  assert.match(
    text,
    /data-tile-text="title".*Order flow.*data-tile-text="excerpt"/,
  );
  assert.match(text, /data-tile-text="excerpt"/);
  assert.match(text, /Move the store first\./);
  assert.doesNotMatch(text, /data-tile-picture-block/);
  const partial = face(
    named("doc", { kind: "excerpt", text: "Move.", picture: null }, "partial"),
  );
  assert.deepEqual(blocksOf(partial), [BLOCK]);
  const scene = face(
    named("story", {
      kind: "scene",
      title: "Why it matters",
      preview: {
        kind: "slide",
        kicker: null,
        title: null,
        lede: "One shared store.",
      },
    }),
  );
  assert.match(scene, /data-tile-text="scene"[^>]*>.*Why it matters/);
  assert.match(scene, /One shared store\./);
});

test("every other kind is a typed card; an approved placement carries its mark", () => {
  const card = face(named("whiteboard", { kind: "card" }));
  assert.match(card, /data-tile-card=/);
  assert.match(card, /data-tile-kind-label=""[^>]*>Whiteboard</);
  assert.doesNotMatch(card, /Approved version|data-tile-preview/);
  const approved = face(named("diagram", { kind: "card" }), { approved: true });
  assert.match(approved, /Approved version/);
  assert.doesNotMatch(approved, /data-tile-preview/);
});

test("restricted, missing and failed say their sentence in the same box", () => {
  for (const status of ["restricted", "missing"]) {
    const html = face({ status });
    assert.match(html, surface);
    const words = html
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    assert.equal(words, TILE_LABELS[status]);
    assert.doesNotMatch(html, /<image|data-tile-(title|bar|card|kind-label)/);
  }
  assert.equal(TILE_LABELS.restricted, "You do not have access to this item.");
  assert.equal(TILE_LABELS.missing, "This item is no longer available.");
  const failed = face(named("diagram", null, "error"));
  assert.match(failed, surface);
  assert.match(failed, /This preview could not be loaded\./);
  assert.match(failed, />Order flow</);
});

test("a restricted tile too small for words is its lock on the hatching, nothing else", () => {
  const html = face({ status: "restricted" }, { small: true });
  assert.match(html, surface);
  assert.match(html, /data-tile-hatch/);
  const icons = html.match(/<svg[^>]*class="[^"]*lucide[^>]*>/g) ?? [];
  assert.equal(icons.length, 1);
  assert.match(icons[0], /lucide-lock/);
  assert.equal(html.replace(/<[^>]+>/g, "").trim(), "");
  assert.doesNotMatch(html, /<image|data-tile-(title|bar|card|kind-label)/);
});

test("under its smallest size a tile is its icon and name; a picture asset stays a picture", () => {
  const body = { kind: "picture", picture: PICTURE };
  const small = face(named("chart", body), { small: true });
  assert.doesNotMatch(small, /data-tile-preview/);
  assert.match(small, />Order flow</);
  assert.match(
    face(named("image", body), { small: true }),
    /data-tile-preview/,
  );
});

test("a named tile too small for its preview shows no progress; a picture still loads", () => {
  const progress = /data-tile-progress/;
  const waits = named("chart", null, "loading");
  assert.match(face(waits), progress);
  const small = face(waits, { small: true });
  assert.doesNotMatch(small, progress);
  assert.match(small, />Order flow</);
  assert.match(face({ ...waits, title: null }, { small: true }), progress);
  assert.match(face({ ...waits, kind: "image" }, { small: true }), progress);
  assert.match(face(waits, { small: true, own: true }), progress);
});

test("the approved mark and the kind are whole or not there", () => {
  assert.deepEqual(cardLine(200, 50, 100), { mark: true, kind: true });
  assert.deepEqual(cardLine(158, 50, 100), { mark: true, kind: true });
  assert.deepEqual(cardLine(157, 50, 100), { mark: true, kind: false });
  assert.deepEqual(cardLine(99, 50, 100), { mark: false, kind: true });
  assert.deepEqual(cardLine(49, 50, 100), { mark: false, kind: false });
  assert.deepEqual(cardLine(200, 50, 0), { mark: false, kind: true });
  const card = named("diagram", { kind: "card" });
  const wide = face(card, { approved: true });
  assert.match(wide, /data-tile-approved="" display="inline"/);
  const narrow = face(card, { approved: true, w: 90 });
  assert.match(narrow, /data-tile-approved="" display="none"/);
});

test("the name beside an icon grows zoomed out, and stays inside the tile", () => {
  assert.ok(14 * cardLayout(480, 320, 0.25).scale * 0.25 >= 11.99);
  for (const k of [0.25, 0.5, 0.75, 1, 4]) {
    const card = cardLayout(280, 96, k);
    assert.ok(card.scale >= 1 && card.scale * 28 <= 96, `card at ${k}`);
  }
});

// ── On the board ────────────────────────────────────────────────────────────────────────

test("a preview arriving, changing and going moves no box", async () => {
  const b = board();
  const release = b.hold();
  const unmount = await mount(readView(), b.value);
  await settle();
  assert.equal(tile("p-open").dataset.tileState, "loading");
  const before = boxes().filter(([id]) => id !== "im1");
  release();
  await settle();
  assert.equal(tile("p-open").dataset.tileState, "ready");
  assert.deepEqual(
    boxes().filter(([id]) => id !== "im1"),
    before,
  );
  b.sources.set("src-diagram", "r2");
  await act(async () => b.loader.refresh());
  await settle();
  assert.deepEqual(
    b.asked.filter((a) => a.startsWith("content")),
    ["content src-diagram r1", "content src-diagram r2"],
  );
  assert.deepEqual(
    boxes().filter(([id]) => id !== "im1"),
    before,
  );
  await unmount();
});

test("a note above a tile is drawn after it", async () => {
  const unmount = await mount(readView(), board().value);
  const drawn = [...$('[data-slot="whiteboard-camera"]').children];
  const note = drawn.findIndex((e) => e.textContent.includes("On top"));
  assert.ok(note > drawn.indexOf(tile("p-open")));
  assert.ok($("foreignObject") === null);
  await unmount();
});

test("access withdrawn while the board is open takes the picture off the page", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  const picture = tile("p-open").querySelector("image").getAttribute("href");
  b.sources.delete("src-diagram");
  await act(async () => b.loader.refresh({ assets: ["src-diagram"] }));
  await settle();
  for (const id of ["p-open", "p-again"]) {
    assert.equal(tile(id).dataset.tileState, "restricted");
    assert.equal(tile(id).dataset.tileKind, undefined);
    assert.ok(tile(id).querySelector("image") === null);
  }
  assert.ok(!document.body.innerHTML.includes(`"${picture}"`));
  assert.ok(!document.body.textContent.includes("Order flow"));
  await unmount();
});

test("pointing at an accessible tile offers Open asset, which opens its source", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  assert.equal(openButtons().length, 0);
  await pointer(tile("p-open").querySelector("image"), "pointerover");
  assert.equal(openButtons().length, 1);
  const [button] = openButtons();
  assert.equal(button.textContent, "Open asset");
  assert.equal(
    button
      .closest('[data-slot="whiteboard-tile-actions"]')
      .getAttribute("aria-label"),
    "Order flow",
  );
  // The pointer on the button is still on the tile.
  await pointer(button, "pointerover");
  assert.equal(openButtons().length, 1);
  await pointer(button, "click");
  assert.equal(b.opened.length, 1);
  assert.equal(b.opened[0].asset, "src-diagram");
  assert.equal(b.opened[0].kind, "diagram");
  await pointer(tile("p-secret").querySelector("rect"), "pointerover");
  assert.equal(openButtons().length, 0);
  await unmount();
});

test("a placed scene opens its story at that scene; every other placement opens its document's page", () => {
  const asset = "11111111-1111-4111-8111-111111111111";
  const opens = (kind, part) => {
    window.location.hash = "";
    openTileSource({ type: "placement", asset, part }, kind);
    return window.location.hash;
  };
  assert.equal(opens("story", "s 2"), `#story/${asset}/s%202`);
  const page = opens("story", null);
  assert.equal(page, `#m/doc/${asset}`);
  assert.equal(opens("diagram", "a"), page, "a diagram's part has no page");
  assert.equal(opens(null, "a"), page);
});

test("Escape on Open asset gives the board the focus and keeps the selection", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  under = tile("p-open");
  await pointer(tile("p-open"), "pointerdown");
  await pointer(host(), "pointerup");
  openButtons()[0].focus();
  await key(openButtons()[0], "Escape");
  assert.ok(document.activeElement === host());
  assert.ok($('[data-slot="whiteboard-view-selection"]'));
  assert.equal(openButtons().length, 1);
  await unmount();

  let controller;
  await mount(
    h(WhiteboardEditor, {
      text: BOARD,
      onChange: () => undefined,
      onReady: (made) => {
        controller = made;
      },
    }),
    b.value,
  );
  await settle();
  await act(async () => controller.select(["p-open"]));
  openButtons()[0].focus();
  await key(openButtons()[0], "Escape");
  assert.ok(document.activeElement === $('[data-slot="whiteboard-editor"]'));
  assert.deepEqual([...controller.store.getSelection()], ["p-open"]);
});

test("access lost while Open asset has the focus gives the focus to the board", async () => {
  const b = board();
  await mount(readView(), b.value);
  await settle();
  under = tile("p-open");
  await pointer(tile("p-open"), "pointerdown");
  await pointer(host(), "pointerup");
  openButtons()[0].focus();
  assert.ok(document.activeElement === openButtons()[0]);
  b.sources.delete("src-diagram");
  await act(async () => b.loader.refresh());
  await settle();
  assert.equal(openButtons().length, 0);
  assert.ok(document.activeElement === host());
});

test("a tap selects a tile and offers Open asset; a drag and a restricted tile do not", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  const touch = { pointerType: "touch" };
  const tap = async (element, dx = 0) => {
    under = element;
    await pointer(element, "pointerdown", touch);
    await pointer(host(), "pointerup", { ...touch, clientX: 50 + dx });
  };
  await tap(tile("p-open"), 40);
  assert.equal(openButtons().length, 0);
  await tap(tile("p-open"));
  assert.equal(openButtons().length, 1);
  await tap(tile("p-secret"));
  assert.equal(openButtons().length, 0);
  assert.ok($('[data-slot="whiteboard-view-selection"]'));
  await tap($('[data-slot="whiteboard-canvas"]'));
  assert.ok($('[data-slot="whiteboard-view-selection"]') === null);
  await unmount();
});

test("Enter and a double click open the selected tile, never a restricted one", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  for (const [id, opened] of [
    ["p-secret", 0],
    ["p-open", 1],
  ]) {
    under = tile(id);
    await pointer(tile(id), "pointerdown");
    await pointer(host(), "pointerup");
    await key(host(), "Enter");
    assert.equal(b.opened.length, opened, `Enter on ${id}`);
  }
  under = tile("p-secret");
  await pointer(host(), "dblclick");
  assert.equal(b.opened.length, 1);
  under = tile("p-again");
  await pointer(host(), "dblclick");
  assert.equal(b.opened.length, 2);
  await unmount();
});

test("a failed tile offers Try again, and that loads it", async () => {
  const b = board();
  b.state.failing = true;
  const unmount = await mount(readView(), b.value);
  await settle();
  assert.equal(tile("p-open").dataset.tileState, "error");
  const retry = $(
    '[data-tile-id="p-open"] [data-slot="whiteboard-tile-retry"]',
  );
  assert.equal(retry.textContent, "Try again");
  b.state.failing = false;
  retry.focus();
  await pointer(retry, "click");
  await settle();
  assert.equal(tile("p-open").dataset.tileState, "ready");
  assert.ok($('[data-slot="whiteboard-tile-retry"]') === null);
  assert.ok(
    document.activeElement === host(),
    "the keyboard stays on the board",
  );
  await unmount();
});

test("a missing tile offers Remove to an author only", async () => {
  const b = board();
  b.state.placements = [{ id: "p-secret", access: "missing" }];
  const unmount = await mount(readView(), b.value);
  await settle();
  assert.equal(tile("p-secret").dataset.tileState, "missing");
  assert.ok($('[data-slot="whiteboard-tile-remove"]') === null);
  const removed = [];
  const spot = {
    id: "p-secret",
    box: { x: 0, y: 360, w: 360, h: 240 },
    source: {
      type: "placement",
      asset: "src-secret",
      part: null,
      resolution: "live",
    },
  };
  const close = await mount(
    h(TileOverlay, {
      tiles: [spot],
      active: null,
      onRemove: (id) => removed.push(id),
    }),
    b.value,
  );
  const button = $('[data-slot="whiteboard-tile-remove"]');
  assert.equal(button.textContent, "Remove");
  await pointer(button, "click");
  assert.deepEqual(removed, ["p-secret"]);
  await close();
  await unmount();
});

test("the camera moves without changing what a tile holds", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  const picture = tile("p-open").querySelector("image");
  const views = [];
  const { view } = b.loader;
  b.loader.view = (source) => (views.push(source), view(source));
  await key(host(), "ArrowRight");
  await key(host(), "ArrowDown");
  assert.ok(tile("p-open").querySelector("image") === picture);
  assert.deepEqual(views, [], "no tile and no tile button rendered");
  await unmount();
});

test("the editor draws the same tiles", async () => {
  const b = board();
  const unmount = await mount(
    h(WhiteboardEditor, { text: BOARD, onChange: () => undefined }),
    b.value,
  );
  await settle();
  assert.equal(tile("p-open").dataset.tileState, "ready");
  assert.equal(tile("p-secret").dataset.tileState, "restricted");
  assert.equal(tile("im1").dataset.tileType, "image");
  await unmount();
});

/** A readable tile, a missing one and a note in one group, and a note beside it. */
const grouped = (lock = "") => `whiteboard: 1
title: Grouped
objects:
  - id: p-in
    type: placement
    asset: src-diagram
    resolution: live
    box: { x: 0, y: 0, w: 480, h: 320 }
  - id: p-gone
    type: placement
    asset: src-gone
    resolution: live
    box: { x: 520, y: 0, w: 480, h: 320 }
  - id: n-in
    type: sticky
    box: { x: 0, y: 360, w: 160, h: 160 }
    text: In the group
  - id: g1
    type: group
    members: [p-in, p-gone, n-in]
${lock}  - id: n-out
    type: sticky
    box: { x: 520, y: 360, w: 160, h: 160 }
    text: Outside
`;

/** The editor on `text`, its canvas, and what its author does. */
async function edit(text, b) {
  let now = text;
  await mount(
    h(WhiteboardEditor, { text, onChange: (next) => (now = next) }),
    b.value,
  );
  await settle();
  const canvas = $('[data-slot="whiteboard-canvas"]').parentElement;
  const fire = (type, [x, y]) => {
    const at = $('[data-slot="whiteboard-camera"]').getAttribute("transform");
    const [left, top, k] = at.match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
    return act(async () =>
      canvas.dispatchEvent(
        Object.assign(
          new window.MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: left + x * k,
            clientY: top + y * k,
          }),
          { pointerId: 1, pointerType: "mouse" },
        ),
      ),
    );
  };
  const click = async (point) => {
    await fire("pointerdown", point);
    await fire("pointerup", point);
  };
  return {
    text: () => now,
    point: (at) => fire("pointermove", at),
    cancel: (at) => fire("pointercancel", at),
    click,
    doubleClickEnds: (at) => fire("dblclick", at),
    async doubleClick(at) {
      await click(at);
      await click(at);
      await fire("dblclick", at);
    },
    key: (name, extra) =>
      act(async () =>
        canvas.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: name,
            bubbles: true,
            ...extra,
          }),
        ),
      ),
  };
}
const offered = () =>
  openButtons().map((b) => b.closest("[data-tile-id]").dataset.tileId);
const MISSING = [{ id: "p-gone", access: "missing" }];

test("a missing tile in a locked group offers no Remove, and nothing in the group moves", async () => {
  const b = board();
  b.state.placements = MISSING;
  const author = await edit(grouped("    locked: true\n"), b);
  await act(async () => b.loader.refresh());
  await settle();
  assert.equal(tile("p-gone").dataset.tileState, "missing");
  await author.point([760, 100]);
  const remove = $('[data-slot="whiteboard-tile-remove"]');
  await act(async () => remove?.click());
  await author.key("ArrowRight");
  assert.equal(author.text(), grouped("    locked: true\n"));
  assert.ok(remove === null);
});

test("Remove takes a missing member out of its group and keeps what is selected", async () => {
  const b = board();
  b.state.placements = MISSING;
  const author = await edit(grouped(), b);
  await act(async () => b.loader.refresh());
  await settle();
  await author.click([600, 440]);
  await act(async () => $('[data-slot="whiteboard-tile-remove"]').click());
  assert.doesNotMatch(author.text(), /p-gone/);
  assert.match(author.text(), /id: p-in/);
  const left = author.text();
  await author.key("ArrowRight");
  assert.equal(author.text(), left.replace("x: 520, y: 360", "x: 528, y: 360"));
});

/** What a browser sends after a tap's release, to whatever then stands under the finger. */
const tapEnds = async (under) => {
  await pointer(under, "mousedown", { detail: 1 });
  await pointer(under, "mouseup", { detail: 1 });
  await pointer(under, "click", { detail: 1 });
};
const press = async (button) => {
  await pointer(button, "pointerdown", { pointerType: "touch" });
  await pointer(button, "pointerup", { pointerType: "touch" });
  await tapEnds(button);
};

test("the tap that shows Open asset does not press it; the next one does, and so does the keyboard", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  const touch = { pointerType: "touch" };
  under = tile("p-open");
  await pointer(tile("p-open"), "pointerdown", touch);
  await pointer(host(), "pointerup", touch);
  await tapEnds(openButtons()[0]);
  assert.equal(b.opened.length, 0, "the tap only selected the tile");
  assert.ok(document.activeElement === host(), "the board has the focus");
  await pointer(openButtons()[0], "click", { detail: 0 });
  assert.equal(b.opened.length, 1, "Enter on the button, or a screen reader");
  await press(openButtons()[0]);
  assert.equal(b.opened.length, 2, "a tap on the button");
  await unmount();

  const author = await edit(BOARD, b);
  await author.click([300, 250]);
  await tapEnds(openButtons()[0]);
  assert.equal(b.opened.length, 2, "the same in the editor");
  assert.ok(document.activeElement === $('[data-slot="whiteboard-editor"]'));
  await press(openButtons()[0]);
  assert.equal(b.opened.length, 3);
});

test("the events' own times tell a tap's click from a later press", async () => {
  const b = board();
  await mount(readView(), b.value);
  await settle();
  under = tile("p-open");
  await pointer(tile("p-open"), "pointerdown", { timeStamp: 900 });
  await pointer(host(), "pointerup", { timeStamp: 1000 });
  await pointer(openButtons()[0], "click", { detail: 1, timeStamp: 1001 });
  assert.equal(b.opened.length, 0);
  await pointer(openButtons()[0], "click", { detail: 1, timeStamp: 1600 });
  assert.equal(b.opened.length, 1);
});

test("the tap that selects a missing tile does not remove it", async () => {
  const b = board();
  b.state.placements = [{ id: "p-secret", access: "missing" }];
  const author = await edit(BOARD, b);
  await act(async () => b.loader.refresh());
  await settle();
  await author.click([180, 480]);
  const remove = () => $('[data-slot="whiteboard-tile-remove"]');
  await tapEnds(remove());
  assert.equal(author.text(), BOARD);
  await press(remove());
  assert.doesNotMatch(author.text(), /p-secret/);
});

test("what may be removed is read from the board, with the answer of the board's own removal", () => {
  const object = (id, more) => `  - id: ${id}\n${more}`;
  const note = (id, more = "") =>
    object(
      id,
      `    type: sticky\n    box: { x: 0, y: 0, w: 160, h: 160 }\n    text: ${id}\n${more}`,
    );
  const placed = (id, more = "") =>
    object(
      id,
      `    type: placement\n    asset: src-${id}\n    resolution: live\n    box: { x: 0, y: 0, w: 480, h: 320 }\n${more}`,
    );
  const line = (id, from, to, more = "") =>
    object(
      id,
      `    type: connector\n    from: ${from}\n    to: ${to}\n${more}`,
    );
  const at = (id) => `{ object: ${id}, anchor: right }`;
  const group = (id, members, more = "") =>
    object(id, `    type: group\n    members: [${members}]\n${more}`);
  const LOCKED = "    locked: true\n";
  const NOTES = note("n1") + note("n2") + note("n3");
  const cases = {
    "a free tile": [placed("p"), true],
    "a locked tile": [placed("p", LOCKED), false],
    "in a group": [placed("p") + group("g", "p, n1"), true],
    "in a locked group": [placed("p") + group("g", "p, n1", LOCKED), false],
    "in a group in a locked group": [
      placed("p") + group("g", "p, n1") + group("outer", "g, n2", LOCKED),
      false,
    ],
    "beside a locked note in a group": [
      placed("p") + note("n4", LOCKED) + group("g", "p, n4"),
      true,
    ],
    "in a locked frame": [
      placed("p") +
        object(
          "f",
          `    type: frame\n    box: { x: 0, y: 0, w: 900, h: 900 }\n    members: [p]\n${LOCKED}`,
        ),
      true,
    ],
    "with a connector": [placed("p") + line("c", at("p"), at("n1")), true],
    "with a locked connector from it": [
      placed("p") + line("c", at("p"), at("n1"), LOCKED),
      false,
    ],
    "with a locked connector to it, the second of two": [
      placed("p") +
        line("c", at("p"), at("n1")) +
        line("d", "{ point: { x: 900, y: 0 } }", at("p"), LOCKED),
      false,
    ],
    "with a connector in a locked group": [
      placed("p") + line("c", at("p"), at("n1")) + group("g", "c, n2", LOCKED),
      false,
    ],
    "with a locked connector between others": [
      placed("p") + line("c", at("n1"), at("n2"), LOCKED),
      true,
    ],
  };
  for (const [name, [objects, can]] of Object.entries(cases)) {
    const text = `whiteboard: 1\ntitle: Locks\nobjects:\n${NOTES}${objects}`;
    const { board: parsed, diagnostics } = loadWhiteboard(text);
    assert.ok(parsed, `${name}: ${JSON.stringify(diagnostics)}`);
    const removed = removeCommand(text, ["p"]);
    assert.equal(removed.ok, can, `${name}: the board's own removal`);
    if (!can) assert.equal(removed.reason, "locked", name);
    assert.equal(removableTiles(parsed)("p"), can, name);
  }
  assert.equal(removableTiles(null)("p"), false);
});

test("offering Remove runs no removal; pressing it runs one", async () => {
  const b = board();
  b.state.placements = MISSING;
  const author = await edit(grouped(), b);
  globalThis.removals = 0;
  await act(async () => b.loader.refresh());
  await settle();
  await author.click([600, 440]);
  await author.key("ArrowRight");
  assert.match(author.text(), /x: 528, y: 360/, "the board changed");
  const remove = $('[data-slot="whiteboard-tile-remove"]');
  assert.ok(remove !== null);
  assert.equal(globalThis.removals, 0);
  await act(async () => remove.click());
  assert.equal(globalThis.removals, 1);
});

test("a double click on a missing tile's Remove leaves nothing else on the board", async () => {
  const b = board();
  b.state.placements = MISSING;
  const author = await edit(grouped(), b);
  await act(async () => b.loader.refresh());
  await settle();
  // The browser's order: the tile and its button go with the first click, so the second press and
  // the double click land on the canvas under them.
  const remove = $('[data-slot="whiteboard-tile-remove"]');
  await act(async () => {
    for (const type of ["pointerdown", "pointerup"])
      remove.dispatchEvent(new window.MouseEvent(type, { bubbles: true }));
    remove.click();
  });
  const removed = author.text();
  assert.doesNotMatch(removed, /p-gone/);
  await author.click([760, 100]);
  await author.doubleClickEnds([760, 100]);
  assert.equal(author.text(), removed);
  // The next double click is the board's again.
  await author.doubleClick([760, 100]);
  assert.notEqual(author.text(), removed);
});

test("a pointer the browser takes away points at nothing", async () => {
  const b = board();
  const author = await edit(grouped(), b);
  await author.point([240, 100]);
  assert.deepEqual(offered(), ["p-in"]);
  await author.cancel([240, 100]);
  assert.deepEqual(offered(), []);
});

test("a tile in a group: pointing offers Open asset, the selection stays the group, and it opens once the group is gone", async () => {
  const b = board();
  const author = await edit(grouped(), b);
  await author.point([240, 100]);
  assert.deepEqual(offered(), ["p-in"]);
  await author.doubleClick([240, 100]);
  await author.key("Enter");
  assert.deepEqual(b.opened, [], "the group is selected, not the tile");
  await author.key("ArrowRight");
  assert.match(author.text(), /x: 8, y: 0/);
  assert.match(author.text(), /x: 8, y: 360/, "the whole group moved");

  await author.key("g", { ctrlKey: true, shiftKey: true });
  assert.doesNotMatch(author.text(), /type: group/);
  await author.click([600, 440]);
  await author.doubleClick([248, 100]);
  assert.equal(b.opened.length, 1, "on its own, a double-click opens it");
  await author.key("Enter");
  assert.equal(b.opened.length, 2, "and so does Enter");
});

test("a tile on its own opens with a double-click and with Enter", async () => {
  const b = board();
  const author = await edit(BOARD, b);
  await author.doubleClick([300, 250]);
  assert.equal(b.opened.length, 1);
  await author.key("Enter");
  assert.equal(b.opened.length, 2);
});

test("the editor's menu offers Open asset exactly where the tile does, also after access is lost", async () => {
  const b = board();
  let controller;
  await mount(
    h(WhiteboardEditor, {
      text: grouped(),
      onChange: () => undefined,
      onReady: (made) => {
        controller = made;
      },
    }),
    b.value,
  );
  await settle();
  const target = { kind: "board-object", ids: ["p-in"] };
  assert.equal(controller.menuApplies("open-asset", target), true);
  assert.equal(
    controller.menuApplies("open-asset", { ...target, ids: ["p-gone"] }),
    false,
    "its source was refused",
  );
  await act(async () => void controller.menuRun("open-asset", target));
  assert.deepEqual(
    b.opened.map(({ asset, kind }) => [asset, kind]),
    [["src-diagram", "diagram"]],
  );
  b.sources.delete("src-diagram");
  await act(async () => b.loader.refresh());
  await settle();
  assert.equal(controller.menuApplies("open-asset", target), false);
  assert.equal(controller.openAsset("p-in"), false);
  assert.equal(b.opened.length, 1);
});

test("DG-536: Crop image shows the rest of the picture and a bar; Cancel leaves, Apply writes", async () => {
  const b = board();
  let controller;
  const changes = [];
  await mount(
    h(WhiteboardEditor, {
      text: BOARD,
      onChange: (next) => changes.push(next),
      onReady: (made) => {
        controller = made;
      },
    }),
    b.value,
  );
  const target = { kind: "board-object", ids: ["im1"] };
  assert.equal(
    controller.menuApplies("crop", { ...target, ids: ["p-open"] }),
    false,
    "an Atlas asset is not cropped",
  );
  await settle();
  const canvas = $('[data-slot="whiteboard-editor"]');
  const bar = () => $('[data-slot="whiteboard-pending-bar"]');
  const press = (slot) => act(async () => $(`[data-slot="${slot}"]`).click());
  const begin = () => act(async () => void controller.menuRun("crop", target));
  assert.equal(controller.menuApplies("crop", target), true);
  await begin();
  assert.equal(bar().textContent, "Crop imageCancelApply");
  const around = $('[data-slot="whiteboard-crop"] image');
  assert.equal(
    around.getAttribute("href"),
    tile("im1").querySelector("image").getAttribute("href"),
  );
  assert.match(
    $('[data-slot="whiteboard-pending-news"]').textContent,
    /Arrow keys move the window.*Enter to apply, Escape to cancel/,
  );
  const handle = $('[data-handle="se"]');
  assert.notEqual(handle.style.visibility, "hidden", "the handles are there");
  await press("whiteboard-pending-cancel");
  assert.equal(bar(), null);
  assert.equal($('[data-slot="whiteboard-crop"]'), null);
  assert.equal(document.activeElement, canvas);
  assert.deepEqual(changes, []);
  await begin();
  await act(async () =>
    canvas.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "ArrowLeft",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  const shown = tile("im1").querySelector("[data-tile-crop]");
  assert.ok(Number(shown.getAttribute("width")) < 320, "the tile shows it");
  assert.deepEqual(changes, []);
  await press("whiteboard-pending-place");
  assert.equal(changes.length, 1);
  assert.match(changes[0], /crop:/);
  assert.equal(bar(), null);
});

test("the outline names a source by its title and a restricted one by the sentence", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  await act(async () => outlineOpen.set(true));
  await settle();
  const name = (id) =>
    $(
      `[data-outline-id="${id}"] > [data-slot="whiteboard-outline-entry"]`,
    ).textContent.trim();
  assert.match(name("p-open"), /Order flow$/);
  assert.match(name("p-secret"), /You do not have access to this item\.$/);
  assert.doesNotMatch(name("p-secret"), /src-secret|p-secret|Order/);
  assert.match(name("im1"), /Rack photo$/);
  await act(async () => outlineOpen.set(false));
  await unmount();
});

test("without a provider a placement stays the neutral placeholder", async () => {
  const unmount = await mount(readView());
  assert.ok($('[data-whiteboard-item="tile"]') === null);
  assert.equal($$('[data-whiteboard-item="placeholder"]').length, 4);
  await unmount();
});

test("a chart's picture waits until its columns have grown", async () => {
  const chart = document.createElement("div");
  chart.innerHTML = '<svg><rect height="0"></rect></svg>';
  let height = 0;
  const grow = setInterval(() => {
    height += 10;
    chart.querySelector("rect").setAttribute("height", String(height));
    if (height === 100) clearInterval(grow);
  }, 40);
  await standsStill(chart, new AbortController().signal);
  assert.equal(chart.querySelector("rect").getAttribute("height"), "100");
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(standsStill(chart, stopped.signal));
});

// ── The hosted answers ──────────────────────────────────────────────────────────────────

test("only well-formed placement states are read; refused answers are 403 and 404", async () => {
  assert.deepEqual(
    parsePlacementStates({
      revisionId: "r",
      placements: [
        { id: "a", access: "missing" },
        { id: "b", access: "maybe" },
        { access: "ok" },
        null,
      ],
    }),
    [{ id: "a", access: "missing" }],
  );
  assert.deepEqual(parsePlacementStates({}), []);
  const deps = hostedTileDeps("board/1", null);
  const before = globalThis.fetch;
  const asked = [];
  let status = 404;
  globalThis.fetch = async (address) => {
    asked.push(address);
    return new Response("{}", {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const { signal } = new AbortController();
    const failure = async () =>
      deps.fetchBlob("/x", signal).then(
        () => assert.fail("no picture"),
        (error) => error,
      );
    assert.equal(deps.refused(await failure()), true);
    status = 503;
    assert.equal(deps.refused(await failure()), false);
    status = 200;
    assert.equal(
      deps.refused(await failure()),
      false,
      "an answer that is no picture",
    );
    assert.deepEqual(await deps.states(signal), []);
    assert.equal(asked.at(-1), "/api/v1/documents/board%2F1/placements");
  } finally {
    globalThis.fetch = before;
  }
});

test("a document's headings are larger and heavier than its text", () => {
  const html = face(
    named("doc", {
      kind: "excerpt",
      text: "Move first.\nOrder of work\nIngest stays up.",
      headings: [1],
    }),
  );
  assert.match(
    html,
    /data-tile-text="heading" style="[^"]*font-size:15px;font-weight:600"[^>]*><tspan[^>]*>Order of work</,
  );
  assert.equal(html.match(/data-tile-text="excerpt"/g).length, 2);
});

test("coming back to the page is one refresh, whichever events the browser sends", (t) => {
  let now = 5_000;
  t.mock.method(performance, "now", () => now);
  let count = 0;
  const stop = onReturn(() => (count += 1));
  const back = () => {
    document.dispatchEvent(new window.Event("visibilitychange"));
    now += 5;
    window.dispatchEvent(new window.Event("focus"));
  };
  back();
  assert.equal(count, 1);
  now += 10_000;
  back();
  assert.equal(count, 2);
  stop();
  now += 10_000;
  back();
  assert.equal(count, 2);
});

test("when focus scrolls the read view, the camera moves instead", async () => {
  const b = board();
  const unmount = await mount(readView(), b.value);
  await settle();
  const camera = () =>
    $('[data-slot="whiteboard-camera"]')
      .getAttribute("transform")
      .match(/-?[\d.]+/g)
      .map(Number);
  const [x, y, k] = camera();
  await act(async () => {
    host().scrollLeft = 40;
    host().scrollTop = 25;
    host().dispatchEvent(new window.Event("scroll"));
  });
  assert.deepEqual([host().scrollLeft, host().scrollTop], [0, 0]);
  assert.deepEqual(camera(), [x - 40, y - 25, k]);
  await unmount();
});

test("a resized chart is laid out anew once, after the pointer is let go", async () => {
  const shapes = [];
  const loader = createTileLoader({
    read: async (asset) => ({
      asset,
      revisionId: "r1",
      title: "Orders",
      kind: "chart",
      publicationId: null,
    }),
    refused: () => false,
    content: async (_source, _part, tools) => {
      shapes.push(tools.shape);
      return { body: { kind: "picture", picture: await tools.hold({}) } };
    },
    createUrl: () => "blob:c",
    revokeUrl: () => undefined,
    measure: async () => ({ width: 4, height: 3 }),
    later: (task) => task(),
    now: () => 0,
  });
  const at = (w) =>
    h(WhiteboardView, {
      state: {
        status: "ready",
        text: `whiteboard: 1\ntitle: C\nobjects:\n  - id: p1\n    type: placement\n    asset: c\n    resolution: live\n    box: { x: 0, y: 0, w: ${w}, h: 320 }\n`,
      },
    });
  const element = document.createElement("div");
  document.body.append(element);
  const view = createRoot(element);
  const value = { loader, open: () => undefined };
  const draw = (w) =>
    act(async () =>
      view.render(h(BoardTilesContext.Provider, { value }, at(w))),
    );
  const wait = (ms) =>
    act(async () => new Promise((done) => setTimeout(done, ms)));
  await draw(480);
  await settle();
  assert.equal(shapes.length, 1);
  await pointer(document.body, "pointerdown");
  for (const w of [560, 640, 720, 800]) await draw(w);
  await wait(400);
  assert.equal(shapes.length, 1, "nothing is drawn while the pointer is down");
  await pointer(document.body, "pointerup");
  await wait(400);
  assert.equal(shapes.length, 2);
  assert.ok(shapes[1] > shapes[0]);
  await act(async () => view.unmount());
  element.remove();
});

test("a press whose end got lost holds up no chart: each sign that it is over counts", async (t) => {
  const camera = document.createElementNS("http://www.w3.org/2000/svg", "g");
  t.after(watchCamera(camera, {}));
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const fire = (type, more = {}) =>
    document.body.dispatchEvent(
      Object.assign(new window.Event(type, { bubbles: true }), more),
    );
  const pen = { pointerId: 7, pointerType: "pen" };
  const over = {
    "a drag's end": () => fire("dragend"),
    "a drop": () => fire("drop"),
    "a move with nothing pressed": () =>
      fire("pointermove", { pointerId: 1, buttons: 0 }),
    "a new first finger, up again": () => {
      const finger = { pointerId: 9, pointerType: "touch", isPrimary: true };
      fire("pointerdown", finger);
      fire("pointerup", finger);
    },
  };
  for (const [name, end] of Object.entries(over)) {
    let ran = 0;
    fire("pointerdown", pen);
    t.after(whenStill(camera, () => (ran += 1)));
    fire("pointermove", { ...pen, buttons: 1 });
    await wait(350);
    assert.equal(ran, 0, `pressed, before ${name}`);
    end();
    await wait(350);
    assert.equal(ran, 1, name);
  }
});

test("a palm beside a pen that goes on drawing lets no chart be drawn before the pen is up", async (t) => {
  const camera = document.createElementNS("http://www.w3.org/2000/svg", "g");
  t.after(watchCamera(camera, {}));
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const fire = (type, more) =>
    document.body.dispatchEvent(
      Object.assign(new window.Event(type, { bubbles: true }), more),
    );
  const pen = { pointerId: 7, pointerType: "pen", isPrimary: true };
  const palm = { pointerId: 9, pointerType: "touch", isPrimary: true };
  let ran = 0;
  fire("pointerdown", pen);
  t.after(whenStill(camera, () => (ran += 1)));
  fire("pointerdown", palm);
  fire("pointerup", palm);
  fire("pointermove", { ...pen, buttons: 1 });
  await wait(350);
  assert.equal(ran, 0);
  fire("pointerup", pen);
  await wait(350);
  assert.equal(ran, 1);
});

/**
 * The hosted read of a source (the author read, then the published one) with a client whose answers
 * the test gives by hand, and a story placed whole and as one scene.
 */
function hosted() {
  const asked = [];
  const contents = [];
  const urls = new Set();
  let made = 0;
  const ask = (name) =>
    new Promise((resolve, reject) => asked.push({ name, resolve, reject }));
  configureManaged({
    client: {
      getDocument: () => ask("author"),
      getPublishedDocument: () => ask("published"),
    },
  });
  const whole = {
    type: "placement",
    asset: "src-story",
    part: null,
    resolution: "live",
  };
  const loader = createTileLoader({
    ...hostedTileDeps("board", null),
    content: async (source, part, tools) => {
      const call = { signal: tools.signal, answer: null };
      contents.push(call);
      if (rig.slow) await new Promise((done) => (call.answer = done));
      const picture = await tools.hold({});
      return {
        body: { kind: "picture", picture },
        scene: part && `${source.title}, scene`,
      };
    },
    states: async () => [],
    createUrl: () => {
      const url = `blob:${(made += 1)}`;
      urls.add(url);
      return url;
    },
    revokeUrl: (url) => urls.delete(url),
    measure: async () => ({ width: 4, height: 3 }),
    later: (task) => task(),
    now: () => rig.clock,
  });
  const rig = {
    loader,
    contents,
    urls,
    whole,
    scene: { ...whole, part: "s1" },
    clock: 0,
    slow: false,
    made: () => made,
    waiting: () => asked.map(({ name }) => name),
    /** The request that waits longest is answered last. */
    skip: () => asked.push(asked.shift()),
    /** Answers the request that waits longest: a value, or a status (0: no connection). */
    async answer(name, value) {
      const call = asked.shift();
      assert.equal(call?.name, name);
      if (typeof value !== "number") call.resolve(value);
      else if (value === 0) call.reject(new TypeError("Failed to fetch"));
      else call.reject(new ManagedApiError(value, "x", "no"));
      await settle();
    },
    async refresh() {
      await act(async () => loader.refresh());
      await settle();
    },
  };
  return rig;
}
const DRAFT = {
  value: { title: "Draft plan", kind: "story", headRevisionId: "r2" },
  etag: "1",
};
const PUBLISHED = {
  document: { title: "Public plan", kind: "story" },
  publication: { id: "pub" },
  snapshot: { root: { revisionId: "r1" } },
};
const STORY_BOARD = `whiteboard: 1
title: Placed
objects:
  - id: p-whole
    type: placement
    asset: src-story
    resolution: live
    box: { x: 0, y: 0, w: 480, h: 320 }
  - id: p-scene
    type: placement
    asset: src-story
    part: s1
    resolution: live
    box: { x: 520, y: 0, w: 480, h: 320 }
`;

test("the author read refused: the draft is off the page and out of the outline before the published read answers, and stays away when it fails", async () => {
  const r = hosted();
  await mount(
    h(WhiteboardView, { state: { status: "ready", text: STORY_BOARD } }),
    { loader: r.loader, open: () => undefined },
  );
  await act(async () => outlineOpen.set(true));
  await r.answer("author", DRAFT);
  const states = () =>
    ["p-whole", "p-scene"].map((id) => tile(id).dataset.tileState);
  const page = () => document.body.innerHTML;
  const outline = () =>
    $$('[data-slot="whiteboard-outline-entry"]')
      .map((entry) => entry.textContent)
      .join();
  assert.deepEqual(states(), ["ready", "ready"]);
  assert.match(outline(), /Draft plan.*Draft plan, scene/);
  assert.equal(r.urls.size, 2);

  await r.refresh();
  await r.answer("author", 404);
  assert.deepEqual(r.waiting(), ["published"]);
  assert.deepEqual(states(), ["loading", "loading"]);
  assert.doesNotMatch(page(), /Draft|blob:/);
  assert.equal(r.urls.size, 0);

  await r.answer("published", 503);
  for (const status of [429, 0]) {
    assert.deepEqual(states(), ["error", "error"]);
    assert.doesNotMatch(page(), /Draft|blob:/);
    await r.refresh();
    await r.answer("author", 404);
    await r.answer("published", status);
  }
  assert.deepEqual(states(), ["error", "error"]);

  await act(async () => r.loader.retry(r.whole));
  await settle();
  assert.deepEqual(states(), ["loading", "loading"]);
  await r.answer("author", 404);
  await r.answer("published", PUBLISHED);
  assert.deepEqual(states(), ["ready", "ready"]);
  assert.match(outline(), /Public plan.*Public plan, scene/);
  assert.equal(r.urls.size, 2);
  await act(async () => outlineOpen.set(false));
});

test("a draft's preview on its way when the author read is refused is stopped and does not come back", async () => {
  const r = hosted();
  r.slow = true;
  r.loader.near("p1", r.whole, "near");
  await r.answer("author", DRAFT);
  const [draft] = r.contents;
  await r.refresh();
  await r.answer("author", 403);
  assert.ok(draft.signal.aborted);
  draft.answer();
  await settle();
  const { status, title } = r.loader.view(r.whole);
  assert.deepEqual([status, title], ["loading", null]);
  assert.equal(r.made(), 0);
  await r.answer("published", 404);
  assert.deepEqual(r.loader.view(r.whole), { status: "restricted" });
});

test("a draft lost while its tile leaves after an outage: the return asks at once", async () => {
  const r = hosted();
  r.loader.near("p1", r.whole, "near");
  await r.answer("author", DRAFT);
  await r.refresh();
  await r.answer("author", 503);
  assert.equal(
    r.loader.view(r.whole).status,
    "ready",
    "an outage drops nothing",
  );
  await r.refresh();
  await r.answer("author", 404);
  r.loader.near("p1", r.whole, "far");
  r.loader.near("p1", r.whole, "near");
  await settle();
  assert.deepEqual(r.waiting(), ["published", "author"]);
});

test("a draft lost and its published read failed: a return asks after the rest, not when the draft grows old", async () => {
  const r = hosted();
  const back = async (at) => {
    r.clock = at;
    r.loader.near("p1", r.whole, "far");
    r.loader.near("p1", r.whole, "near");
    await settle();
  };
  r.clock = 1_000_000;
  r.loader.near("p1", r.whole, "near");
  await r.answer("author", DRAFT);
  await r.refresh();
  await r.answer("author", 404);
  await r.answer("published", 503);
  await back(1_010_000);
  assert.deepEqual(r.waiting(), [], "a failed source rests first");
  await back(1_016_000);
  assert.deepEqual(r.waiting(), ["author"]);
});

test("a published version held stays when its own read fails; a read given up drops nothing", async () => {
  const r = hosted();
  r.loader.near("p1", r.whole, "near");
  await r.answer("author", 404);
  await r.answer("published", PUBLISHED);
  const before = r.loader.view(r.whole);
  assert.deepEqual([before.status, before.title], ["ready", "Public plan"]);
  await r.refresh();
  await r.answer("author", 404);
  assert.ok(r.loader.view(r.whole) === before);
  await r.answer("published", 503);
  assert.ok(r.loader.view(r.whole) === before);
  assert.equal(r.urls.size, 1);

  // The tile left and came back: the first read's refusal arrives after the second one's answer.
  const late = hosted();
  late.loader.near("p1", late.whole, "near");
  await settle();
  late.loader.near("p1", late.whole, "far");
  late.loader.near("p1", late.whole, "near");
  await settle();
  assert.deepEqual(late.waiting(), ["author", "author"]);
  late.skip();
  await late.answer("author", DRAFT);
  await late.answer("author", 404);
  assert.equal(late.loader.view(late.whole).status, "ready");
});
